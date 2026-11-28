param([switch]$Install, [string]$ArduinoCli)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $project
if (-not (Test-Path -LiteralPath 'ZhipTechSecrets.h') -or
    (Select-String -LiteralPath 'ZhipTechSecrets.h' -SimpleMatch 'SET_YOUR_OWN_AP_PASSWORD' -Quiet)) {
    throw 'Copy ZhipTechSecrets.example.h to ZhipTechSecrets.h and set your own AP password.'
}
if (-not $ArduinoCli) {
    $command = Get-Command arduino-cli.exe -ErrorAction SilentlyContinue
    if ($command) { $ArduinoCli = $command.Source }
    else { $ArduinoCli = Join-Path $env:LOCALAPPDATA 'Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe' }
}
if (-not (Test-Path -LiteralPath $ArduinoCli)) { throw 'Set -ArduinoCli to the installed arduino-cli.exe.' }
foreach ($name in @('tmp','arduino-data','arduino-downloads','arduino-user','workspace-build')) {
    New-Item -ItemType Directory -Path (Join-Path $project "work\$name") -Force | Out-Null
}
$env:TEMP = Join-Path $project 'work\tmp'
$env:TMP = $env:TEMP
$env:ARDUINO_DIRECTORIES_DATA = Join-Path $project 'work\arduino-data'
$env:ARDUINO_DIRECTORIES_DOWNLOADS = Join-Path $project 'work\arduino-downloads'
$env:ARDUINO_DIRECTORIES_USER = Join-Path $project 'work\arduino-user'
$env:ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS = 'https://espressif.github.io/arduino-esp32/package_esp32_index.json'
function Invoke-Cli {
    & $ArduinoCli @args
    if ($LASTEXITCODE -ne 0) { throw "Arduino CLI exited with code $LASTEXITCODE." }
}
if ($Install) {
    Invoke-Cli core update-index
    Invoke-Cli core install 'esp32:esp32@3.3.4'
    Invoke-Cli lib install 'ArduinoJson@7.4.2' 'MFRC522@1.4.12' 'Keypad@3.1.1' 'ESP32Servo@3.0.9'
}
node scripts/assets.mjs
if ($LASTEXITCODE -ne 0) { throw 'Web asset generation failed.' }
node scripts/ota.mjs prepare
if ($LASTEXITCODE -ne 0) { throw 'OTA key preparation failed.' }
$build = Join-Path $project 'work\workspace-build'
$sketchName = 'Esp32_SmartDoorLock'
$sketch = "$sketchName.ino"
# Arduino CLI copies the sketch directory into its build directory. Stage only
# the compiler inputs so it never copies the toolchain or release archives.
$sketchPath = Join-Path $env:TEMP "arduino-sketch\$sketchName"
if (Test-Path -LiteralPath $sketchPath) {
    $previous = Get-Item -LiteralPath $sketchPath -Force
    if ($previous.FullName -ne $sketchPath -or
        ($previous.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $sketchPath -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1)) {
        throw 'Unexpected link in the generated Arduino sketch directory.'
    }
    Remove-Item -LiteralPath $previous.FullName -Recurse -Force
}
New-Item -ItemType Directory -Path $sketchPath -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $project $sketch),(Join-Path $project 'partitions.csv'),(Join-Path $project 'ZhipTechSecrets.h') -Destination $sketchPath
Copy-Item -LiteralPath (Join-Path $project 'src') -Destination $sketchPath -Recurse
$output = Join-Path $project 'outputs'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$buildLog = Join-Path $output 'build.log'
& $ArduinoCli compile --fqbn 'esp32:esp32:esp32:FlashSize=4M' --build-path $build --build-property 'upload.maximum_size=1900544' --jobs 6 $sketchPath 2>&1 | Tee-Object -FilePath $buildLog
$buildExit = $LASTEXITCODE
$lines = Get-Content -LiteralPath $buildLog
$lines | Set-Content -Encoding UTF8 -LiteralPath $buildLog
if ($buildExit -ne 0) { throw "Compilation failed. See $buildLog." }
$application = Join-Path $output 'zhiptech-door-lock.app.bin'
$factory = Join-Path $output 'zhiptech-door-lock.factory.bin'
$ota = Join-Path $output 'zhiptech-door-lock.ota.bin'
Copy-Item -LiteralPath (Join-Path $build "$sketch.bin") -Destination $application -ErrorAction Stop
Copy-Item -LiteralPath (Join-Path $build "$sketch.merged.bin") -Destination $factory -ErrorAction Stop
if ((Test-Path -LiteralPath 'work\ota-signing\private.pem')) {
    node scripts/ota.mjs sign $application $ota
    if ($LASTEXITCODE -ne 0) { throw 'OTA package signing failed.' }
} else {
    Write-Output 'OTA package requires the private signing key matching keys/ota-public.pem.'
}
Get-ChildItem -File -Path $output -Filter '*.bin' | Sort-Object Name | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.Name
} | Set-Content -Encoding ASCII -LiteralPath (Join-Path $output 'SHA256SUMS.txt')
