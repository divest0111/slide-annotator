# Show the Windows "open file" dialog and print the chosen .pptx path (UTF-8). Prints nothing if cancelled.
# Keep this file ASCII-only (Windows PowerShell 5.1 encoding). Run with -STA.
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Show()
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = 'Choose a PowerPoint deck'
$dialog.Filter = 'PowerPoint (*.pptx)|*.pptx'
if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }
$owner.Close()
