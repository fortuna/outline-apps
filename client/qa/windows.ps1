# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$Previous
)
$ErrorActionPreference = 'Stop'
function Get-NumericFileVersion($File) {
    $info = (Get-Item -LiteralPath $File).VersionInfo
    return [version]::new($info.FileMajorPart, $info.FileMinorPart, $info.FileBuildPart, $info.FilePrivatePart)
}
function Install-PackageUnderTest($File) {
    $p = Start-Process -FilePath $File -ArgumentList '/S' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Installer failed with code $($p.ExitCode)" }
    (Get-Service OutlineService).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
    $tap = Get-NetAdapter -Name outline-tap0
    if ($tap.InterfaceDescription -notmatch 'TAP') { throw 'Expected Outline TAP adapter' }
    $svc = Get-CimInstance Win32_Service -Filter "Name='OutlineService'"
    $dir = Split-Path -Parent $svc.PathName.Trim('"')
    if (!(Test-Path (Join-Path $dir 'Outline.exe'))) { throw 'Missing client' }
    return $dir
}
if ((Get-Service OutlineService -ErrorAction SilentlyContinue) -or
    (Get-NetAdapter -Name outline-tap0 -ErrorAction SilentlyContinue)) {
    throw 'Expected a clean Windows guest'
}
if ($env:OUTLINE_QA_SIGNER) {
    Write-Output 'Checking App.Certificate.Windows.Installer'
    $cert = Get-AuthenticodeSignature -LiteralPath $Installer
    $name = $cert.SignerCertificate.GetNameInfo('SimpleName', $false)
    $now = Get-Date
    if ($cert.Status -ne 'Valid' -or $name -cne $env:OUTLINE_QA_SIGNER -or
        $now -lt $cert.SignerCertificate.NotBefore -or $now -gt $cert.SignerCertificate.NotAfter) {
        throw 'Unexpected Authenticode signature, publisher or validity dates'
    }
    $details = & signtool.exe verify /pa /all /v $Installer
    if ($LASTEXITCODE -ne 0 -or @($details -match 'Signature Index:').Count -ne 1) {
        throw 'Expected exactly one verified installer signature (English Windows SDK signtool)'
    }
}
if ($Previous) {
    Write-Output 'Checking App.Install.Upgrade'
    if ((Get-NumericFileVersion $Previous) -ge (Get-NumericFileVersion $Installer)) {
        throw 'Previous installer must be older'
    }
    $null = Install-PackageUnderTest $Previous
}
Write-Output 'Checking App.Install.Clean / App.Install.Reinstall'
$dir = Install-PackageUnderTest $Installer
$dir = Install-PackageUnderTest $Installer
$app = Join-Path $dir 'Outline.exe'
if ((Get-NumericFileVersion $app) -ne (Get-NumericFileVersion $Installer)) {
    throw 'Installed client version differs from installer version'
}
& node (Join-Path $PSScriptRoot 'desktop.mjs') $app
if ($LASTEXITCODE -ne 0) { throw 'Desktop preflight failed' }
Write-Output 'Checking App.Uninstall'
$p = Start-Process -FilePath (Join-Path $dir 'Uninstall Outline.exe') -ArgumentList '/S' -Wait -PassThru
if ($p.ExitCode -ne 0 -or (Test-Path $app) -or (Get-Service OutlineService -ErrorAction SilentlyContinue)) {
    throw 'Client uninstall failed'
}
# The production uninstaller currently retains the TAP driver (customUnInstall).
if (Get-NetAdapter -Name outline-tap0 -ErrorAction SilentlyContinue) {
    Write-Output 'KNOWN GAP App.Uninstall: Outline TAP device remains'
}
