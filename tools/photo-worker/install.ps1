# Автозапуск обработчика при входе в Windows и запуск прямо сейчас.
# Убрать: удалить ярлык «Floria photo bot» из папки, которую открывает shell:startup.
$ErrorActionPreference = 'Stop'
$python = (Get-Command pythonw.exe).Source
$folder = [Environment]::GetFolderPath('Startup')
$path = Join-Path $folder 'Floria photo bot.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
$link.TargetPath = $python
$link.Arguments = '"' + (Join-Path $PSScriptRoot 'worker.py') + '"'
$link.WorkingDirectory = $PSScriptRoot
$link.Save()
Start-Process -FilePath $path
Start-Sleep -Seconds 4
Write-Output "LINK $(Test-Path $path) $path"
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object { $_.CommandLine -like '*worker.py*' } | ForEach-Object { Write-Output "WORKER $($_.ProcessId)" }
