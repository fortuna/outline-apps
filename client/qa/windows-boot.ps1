# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
# Register this file as an elevated interactive logon task in the base image.
$ErrorActionPreference = 'Stop'
$deadline = (Get-Date).AddMinutes(2)
do {
    $inputVolume = Get-Volume -FileSystemLabel cidata -ErrorAction SilentlyContinue
    $outputVolume = Get-Volume -FileSystemLabel QA_RESULT -ErrorAction SilentlyContinue
    if ($inputVolume.DriveLetter -and $outputVolume.DriveLetter) { break }
    Start-Sleep 1
} while ((Get-Date) -lt $deadline)
if (!$inputVolume.DriveLetter -or !$outputVolume.DriveLetter) { return }
$media = "$($inputVolume.DriveLetter):\"
$result = "$($outputVolume.DriveLetter):\"
$status = 1
try {
    foreach ($item in @(@('live.json','OUTLINE_QA_LIVE'), @('version.txt','OUTLINE_QA_VERSION'), @('signer.txt','OUTLINE_QA_SIGNER'))) {
        $file = Join-Path $media $item[0]
        if (Test-Path $file) {
            [Environment]::SetEnvironmentVariable($item[1], (Get-Content -Raw -Encoding utf8 $file).Trim(), 'Process')
        }
    }
    if (Test-Path (Join-Path $media 'slow')) { $env:OUTLINE_QA_SLOW = '1' }
    if (Test-Path (Join-Path $media 'feedback')) { $env:OUTLINE_QA_FEEDBACK = '1' }
    $env:OUTLINE_QA_RESULTS = $result
    $env:OUTLINE_QA_VM = '1'
    $argsForTest = @{ Installer = (Join-Path $media 'installer.exe') }
    if (Test-Path (Join-Path $media 'previous.exe')) { $argsForTest.Previous = Join-Path $media 'previous.exe' }
    & (Join-Path $media 'windows.ps1') @argsForTest *>&1 | Out-File -Encoding utf8 (Join-Path $result 'qa.log')
    $status = 0
} catch {
    $_.Exception.Message | Out-File -Encoding utf8 -Append (Join-Path $result 'qa.log')
} finally {
    Set-Content -Encoding ascii -Path (Join-Path $result 'status.txt') -Value $status
    Stop-Computer -Force
}
