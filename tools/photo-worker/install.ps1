# Автозапуск обработчика при входе в Windows и запуск прямо сейчас. После правки файлов запустить ещё раз.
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
# Обновление: прежний обработчик из этой же папки останавливаем, иначе новый не запустится.
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object { $_.CommandLine -like "*$PSScriptRoot\worker.py*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 1
Start-Process -FilePath $path
Start-Sleep -Seconds 4
Write-Output "LINK $(Test-Path $path) $path"
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object { $_.CommandLine -like '*worker.py*' } | ForEach-Object { Write-Output "WORKER $($_.ProcessId)" }
