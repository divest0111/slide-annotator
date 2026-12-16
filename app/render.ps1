# Export slides to PNG and record where every shape and paragraph sits.
# Keep this file ASCII-only (Windows PowerShell 5.1 encoding).
param(
    [Parameter(Mandatory = $true)][string]$Deck,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [string]$Slides = '',
    [int]$Width = 1600
)
$ErrorActionPreference = 'Stop'
# Errors are read by the caller as UTF-8 (PowerPoint's messages are in the system's language).
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Get-ParagraphBoxes($textRange) {
    $list = @()
    $count = $textRange.Paragraphs().Count
    for ($k = 1; $k -le $count; $k++) {
        $r = $textRange.Paragraphs($k)
        $text = $r.Text.TrimEnd([char]13, [char]10)
        if ($text.Trim()) {
            $list += @{ para = $k; text = $text; box = @($r.BoundLeft, $r.BoundTop, $r.BoundWidth, $r.BoundHeight) }
        }
    }
    return , $list
}

function Add-ShapeInfo($shape, $out) {
    if ($shape.Type -eq 6) {
        foreach ($child in $shape.GroupItems) { Add-ShapeInfo $child $out }
        return
    }
    $kind = 'shape'
    if ($shape.Type -eq 13) { $kind = 'picture' }
    $paras = @()
    if ($shape.HasTable) {
        $kind = 'table'
        $table = $shape.Table
        for ($row = 1; $row -le $table.Rows.Count; $row++) {
            for ($col = 1; $col -le $table.Columns.Count; $col++) {
                $frame = $table.Cell($row, $col).Shape.TextFrame
                if ($frame.HasText) {
                    foreach ($p in (Get-ParagraphBoxes $frame.TextRange)) {
                        $p.cell = @($row, $col)
                        $paras += $p
                    }
                }
            }
        }
    }
    elseif ($shape.HasTextFrame -and $shape.TextFrame.HasText) {
        $kind = 'text'
        $paras = Get-ParagraphBoxes $shape.TextFrame.TextRange
    }
    [void]$out.Add(@{
            id    = $shape.Id
            name  = $shape.Name
            kind  = $kind
            box   = @($shape.Left, $shape.Top, $shape.Width, $shape.Height)
            paras = @($paras)
        })
}

try { $app = New-Object -ComObject PowerPoint.Application }
catch { throw "Microsoft PowerPoint was not found on this computer. ($($_.Exception.Message))" }
$openBefore = $app.Presentations.Count
$pres = $app.Presentations.Open($Deck, -1, 0, 0)   # read-only, no window
try {
    $w = $pres.PageSetup.SlideWidth
    $h = $pres.PageSetup.SlideHeight
    $height = [int][Math]::Round($Width * $h / $w)
    if ($Slides) { $wanted = $Slides.Split(',') | ForEach-Object { [int]$_ } }
    else { $wanted = 1..$pres.Slides.Count }
    $result = @()
    foreach ($n in $wanted) {
        if ($n -lt 1 -or $n -gt $pres.Slides.Count) { continue }
        $slide = $pres.Slides.Item($n)
        $slide.Export((Join-Path $OutDir ('slide_{0:d3}.png' -f $n)), 'PNG', $Width, $height)
        $shapes = New-Object System.Collections.ArrayList
        foreach ($shape in $slide.Shapes) {
            if ($shape.Visible) { Add-ShapeInfo $shape $shapes }
        }
        $result += @{ n = $n; shapes = @($shapes.ToArray()) }
    }
    $json = @{ width = $w; height = $h; count = $pres.Slides.Count; slides = @($result) } |
        ConvertTo-Json -Depth 8 -Compress
    [IO.File]::WriteAllText((Join-Path $OutDir 'geometry_part.json'), $json, (New-Object Text.UTF8Encoding $false))
}
finally {
    $pres.Close()
    # Only quit PowerPoint if this script is the one that started it.
    if ($openBefore -eq 0 -and $app.Presentations.Count -eq 0 -and -not $app.Visible) { $app.Quit() }
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
