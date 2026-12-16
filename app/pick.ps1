# Show the Windows "open file" dialog and print the chosen .pptx path (UTF-8). Prints nothing if cancelled.
# Keep this file ASCII-only (Windows PowerShell 5.1 encoding): the title, in the user's language,
# comes in as an argument. Run with -STA.
param([string]$Title = 'Choose a PowerPoint deck')
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
# A PowerShell started without a console window shows the dialog's own words (Open, Cancel,
# File name) in English: give this thread the user's display language back.
Add-Type -Namespace SlidePolish -Name Language -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern ushort GetUserDefaultUILanguage();
[DllImport("kernel32.dll")] public static extern ushort SetThreadUILanguage(ushort language);
'@
[void][SlidePolish.Language]::SetThreadUILanguage([SlidePolish.Language]::GetUserDefaultUILanguage())
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Show()
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = $Title
$dialog.Filter = 'PowerPoint (*.pptx)|*.pptx'
if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }
$owner.Close()
