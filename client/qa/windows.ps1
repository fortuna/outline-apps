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
$env:OUTLINE_QA_INSTALLER_SHA256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $Installer).Hash.ToLowerInvariant()
Write-Output "Installer SHA-256 $env:OUTLINE_QA_INSTALLER_SHA256"
if (!$env:OUTLINE_QA_RESULTS) {
    $env:OUTLINE_QA_RESULTS = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
}
[IO.Directory]::CreateDirectory($env:OUTLINE_QA_RESULTS) | Out-Null
$report = Join-Path $PSScriptRoot 'report.mjs'
function Record($Status, $Case, $Reason) {
    [IO.File]::AppendAllText((Join-Path $env:OUTLINE_QA_RESULTS 'installer.tsv'), "$Status`t$Case`t$Reason`n")
}
& node $report start
if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the QA report' }
$code = 1
try {
    if ((Get-Service OutlineService -ErrorAction SilentlyContinue) -or
        (Get-NetAdapter -Name outline-tap0 -ErrorAction SilentlyContinue)) {
        throw 'Expected a clean Windows guest'
    }
    if ($env:OUTLINE_QA_SIGNER) {
        Record running App.Certificate.Windows.Installer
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
        Record passed App.Certificate.Windows.Installer
    } else {
        Record skipped App.Certificate.Windows.Installer 'No expected publisher'
    }
    if ($Previous) {
        Record running App.Install.Upgrade
        Write-Output 'Checking App.Install.Upgrade'
        if ((Get-NumericFileVersion $Previous) -ge (Get-NumericFileVersion $Installer)) {
            throw 'Previous installer must be older'
        }
        $null = Install-PackageUnderTest $Previous
        Record skipped App.Install.Clean 'Testing an upgrade from the previous version'
    } else {
        Record skipped App.Install.Upgrade 'No previous installer'
        Record running App.Install.Clean
    }
    Write-Output 'Checking App.Install.Clean / App.Install.Reinstall'
    $dir = Install-PackageUnderTest $Installer
    if ($Previous) { Record passed App.Install.Upgrade } else { Record passed App.Install.Clean }
    Record running App.Install.Reinstall
    $dir = Install-PackageUnderTest $Installer
    $app = Join-Path $dir 'Outline.exe'
    if ((Get-NumericFileVersion $app) -ne (Get-NumericFileVersion $Installer)) {
        throw 'Installed client version differs from installer version'
    }
    Record passed App.Install.Reinstall
    & node (Join-Path $PSScriptRoot 'desktop.mjs') $app
    if ($LASTEXITCODE -ne 0) { throw 'Desktop preflight failed' }
    Record running App.Uninstall
    Write-Output 'Checking App.Uninstall'
    $p = Start-Process -FilePath (Join-Path $dir 'Uninstall Outline.exe') -ArgumentList '/S' -Wait -PassThru
    if ($p.ExitCode -ne 0 -or (Test-Path $app) -or (Get-Service OutlineService -ErrorAction SilentlyContinue)) {
        throw 'Client uninstall failed'
    }
    # The production uninstaller currently retains the TAP driver (customUnInstall).
    if (Get-NetAdapter -Name outline-tap0 -ErrorAction SilentlyContinue) {
        Record gap App.Uninstall 'Outline TAP adapter remains after uninstall'
        Write-Output 'KNOWN GAP App.Uninstall: Outline TAP device remains'
    } else { Record passed App.Uninstall }
    $code = 0
} finally {
    & node $report finish "$code"
    if ($LASTEXITCODE -ne 0) { throw 'Could not write the QA report' }
}
