Option Explicit

' Mac counterpart of app/render.ps1, run inside PowerPoint for Mac.
' Keep this file ASCII-only: it is stored in the VBA project as code page 1252.
' app/mac/powerpoint.py builds it into an add-in (or a macro-enabled file) and calls it with
'   run VB macro macro name "SA_Render" list of parameters {deck, outDir, slides, width, mode}
' Output matches render.ps1: outDir/slide_%03d.png and outDir/geometry_part.json
' (ASCII JSON, non-ASCII as \u escapes). Returns 0, or 1 after writing outDir/render_error.txt.
' Every public function traps its errors: an untrapped VBA error opens a dialog that blocks PowerPoint.

Private Const MODULE_VERSION As Long = 4     ' bump when this file changes (checked by powerpoint.py)

Private logText As String
Private t0 As Single

Private Sub Mark(ByVal what As String)
    logText = logText & Format$(Timer - t0, "0.000") & vbTab & what & vbLf
End Sub

Private Function JStr(ByVal s As String) As String
    Dim i As Long, c As Long, out As String
    For i = 1 To Len(s)
        c = AscW(Mid$(s, i, 1))
        If c < 0 Then c = c + 65536
        Select Case c
            Case 34: out = out & "\"""
            Case 92: out = out & "\\"
            Case 32 To 126: out = out & ChrW(c)
            Case Else: out = out & "\u" & Right$("000" & LCase$(Hex$(c)), 4)
        End Select
    Next
    JStr = """" & out & """"
End Function

Private Function JNum(ByVal x As Double) As String
    Dim s As String
    s = Trim$(Str$(x))
    If Left$(s, 1) = "." Then s = "0" & s
    If Left$(s, 2) = "-." Then s = "-0" & Mid$(s, 2)
    JNum = s
End Function

Private Function JBox(ByVal l As Double, ByVal t As Double, ByVal w As Double, ByVal h As Double) As String
    JBox = "[" & JNum(l) & "," & JNum(t) & "," & JNum(w) & "," & JNum(h) & "]"
End Function

' Same test as PowerShell's String.Trim(): nothing but Unicode white space.
Private Function IsBlank(ByVal s As String) As Boolean
    Dim i As Long, c As Long
    For i = 1 To Len(s)
        c = AscW(Mid$(s, i, 1))
        If c < 0 Then c = c + 65536
        Select Case c
            Case 9 To 13, 32, 133, 160, 5760, 8192 To 8202, 8232, 8233, 8239, 8287, 12288
            Case Else
                IsBlank = False
                Exit Function
        End Select
    Next
    IsBlank = True
End Function

' cell: Nothing for an ordinary text frame, else the table cell's shape.
' PowerPoint for Mac reports the bounds of text in a table cell relative to the cell:
' BoundLeft from the cell's left edge, BoundTop from the text anchor point
' (top, middle or bottom of the cell's text area). Both are moved to slide coordinates
' with the cell rectangle, margins and anchor that PowerPoint reports.
Private Function ParagraphsJson(tr As Object, cell As Object, ByVal cellJson As String) As String
    Dim k As Long, n As Long, r As Object, t As String, out As String
    Dim l As Double, tp As Double, ax As Double, ay As Double
    If Not cell Is Nothing Then
        ax = cell.Left
        With cell.TextFrame
            Select Case .VerticalAnchor
                Case 3: ay = cell.Top + .MarginTop + (cell.Height - .MarginTop - .MarginBottom) / 2
                Case 4, 5: ay = cell.Top + cell.Height - .MarginBottom
                Case Else: ay = cell.Top + .MarginTop
            End Select
        End With
    End If
    n = tr.Paragraphs.Count
    For k = 1 To n
        Set r = tr.Paragraphs(k)
        t = r.Text
        Do While Len(t) > 0 And (Right$(t, 1) = vbCr Or Right$(t, 1) = vbLf)
            t = Left$(t, Len(t) - 1)
        Loop
        If Not IsBlank(t) Then
            l = r.BoundLeft
            tp = r.BoundTop
            If Not cell Is Nothing Then
                ' Only when relative: a box in slide coordinates cannot start before its cell.
                If l < cell.Left - 0.5 Or tp < cell.Top - 0.5 Then
                    l = l + ax
                    tp = tp + ay
                End If
            End If
            If Len(out) > 0 Then out = out & ","
            out = out & "{""para"":" & k & ",""text"":" & JStr(t) & ",""box"":" & _
                JBox(l, tp, r.BoundWidth, r.BoundHeight)
            If Len(cellJson) > 0 Then out = out & ",""cell"":" & cellJson
            out = out & "}"
        End If
    Next
    ParagraphsJson = out
End Function

Private Sub AddShape(shp As Object, ByRef out As String)
    Dim child As Object, kind As String, paras As String, part As String
    Dim tbl As Object, row As Long, col As Long, cs As Object
    If shp.Type = 6 Then
        For Each child In shp.GroupItems
            AddShape child, out
        Next
        Exit Sub
    End If
    kind = "shape"
    If shp.Type = 13 Then kind = "picture"
    If shp.HasTable Then
        kind = "table"
        Set tbl = shp.Table
        For row = 1 To tbl.Rows.Count
            For col = 1 To tbl.Columns.Count
                Set cs = tbl.Cell(row, col).Shape
                If cs.TextFrame.HasText Then
                    part = ParagraphsJson(cs.TextFrame.TextRange, cs, "[" & row & "," & col & "]")
                    If Len(part) > 0 Then
                        If Len(paras) > 0 Then paras = paras & ","
                        paras = paras & part
                    End If
                End If
            Next
        Next
    ElseIf shp.HasTextFrame Then
        If shp.TextFrame.HasText Then
            kind = "text"
            paras = ParagraphsJson(shp.TextFrame.TextRange, Nothing, "")
        End If
    End If
    If Len(out) > 0 Then out = out & ","
    out = out & "{""id"":" & shp.Id & ",""name"":" & JStr(shp.Name) & ",""kind"":""" & kind & _
        """,""box"":" & JBox(shp.Left, shp.Top, shp.Width, shp.Height) & ",""paras"":[" & paras & "]}"
End Sub

Private Sub WriteText(ByVal path As String, ByVal text As String)
    Dim f As Integer
    f = FreeFile
    Open path For Output As #f
    Print #f, text;
    Close #f
End Sub

' deckPath, outDir: POSIX paths inside PowerPoint's container (it is sandboxed).
' slideList: "" for all slides, else "3,5". mode: "minimize" to minimize the deck's window.
' expectedVersion: the MODULE_VERSION the caller was built with. Returns 2, doing nothing,
' when this open copy of the module is a different one (the caller then reloads it).
Public Function SA_Render(ByVal deckPath As String, ByVal outDir As String, _
                          ByVal slideList As String, ByVal widthText As String, _
                          ByVal mode As String, ByVal expectedVersion As String) As Long
    Dim pres As Object, sld As Object, shp As Object
    Dim w As Double, h As Double, widthPx As Long, heightPx As Long
    Dim wanted() As String, i As Long, n As Long, total As Long
    Dim slidesJson As String, shapesJson As String, stage As String
    If expectedVersion <> CStr(MODULE_VERSION) Then
        SA_Render = 2
        Exit Function
    End If
    On Error GoTo Fail
    t0 = Timer
    logText = ""
    stage = "open"
    ' PowerPoint for Mac refuses WithWindow:=0 ("does not support opening file in window less mode").
    Set pres = Presentations.Open(FileName:=deckPath, ReadOnly:=-1, Untitled:=0, WithWindow:=-1)
    Mark "opened"
    If InStr(mode, "minimize") > 0 Then
        On Error Resume Next
        pres.Windows(1).WindowState = 2
        Err.Clear
        On Error GoTo Fail
    End If
    stage = "page setup"
    w = pres.PageSetup.SlideWidth
    h = pres.PageSetup.SlideHeight
    widthPx = CLng(widthText)
    heightPx = CLng(Round(widthPx * h / w))
    total = pres.Slides.Count
    If Len(slideList) > 0 Then
        wanted = Split(slideList, ",")
    Else
        ReDim wanted(total - 1)
        For i = 1 To total
            wanted(i - 1) = CStr(i)
        Next
    End If
    For i = LBound(wanted) To UBound(wanted)
        n = CLng(wanted(i))
        If n >= 1 And n <= total Then
            Set sld = pres.Slides(n)
            stage = "export slide " & n
            sld.Export outDir & "/slide_" & Format$(n, "000") & ".png", "PNG", widthPx, heightPx
            stage = "shapes of slide " & n
            shapesJson = ""
            For Each shp In sld.Shapes
                If shp.Visible Then AddShape shp, shapesJson
            Next
            Mark "slide " & n
            If Len(slidesJson) > 0 Then slidesJson = slidesJson & ","
            slidesJson = slidesJson & "{""n"":" & n & ",""shapes"":[" & shapesJson & "]}"
        End If
    Next
    stage = "write json"
    WriteText outDir & "/geometry_part.json", "{""width"":" & JNum(w) & ",""height"":" & JNum(h) & _
        ",""count"":" & total & ",""slides"":[" & slidesJson & "]}"
    ' Close right away: a deck left open makes PowerPoint show itself again.
    stage = "close"
    pres.Close
    Set pres = Nothing
    Mark "done"
    WriteText outDir & "/render_log.txt", logText
    SA_Render = 0
    Exit Function
Fail:
    Dim msg As String
    msg = "stage: " & stage & vbLf & "error " & Err.Number & ": " & Err.Description
    On Error Resume Next
    If Not pres Is Nothing Then pres.Close
    WriteText outDir & "/render_error.txt", msg & vbLf & logText
    SA_Render = 1
End Function

' Lets the caller check that macros are enabled and that this is the current module.
Public Function SA_Version() As Long
    SA_Version = MODULE_VERSION
End Function
