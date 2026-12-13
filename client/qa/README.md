# Outline Client desktop preflight

## Design and implementation plan

The client QA checklist (`go/outlinevpn-client-qa`) defines the sign-off IDs. Exercise an installed Electron package from an empty user profile. The Linux and Windows packages use the same renderer and different native VPN backends.

1. Reuse the existing package build matrix. Run desktop QA on pushes to master and on manual dispatch to bound PR cost. Use nested KVM on GitHub's x64 Ubuntu runner to exercise the local image, media and result path. The ARM64 Linux and both Windows jobs run the same guest commands directly on disposable hosted runners. This avoids distributing a Windows image in CI.
2. Install the package, launch the actual executable and drive the renderer with Playwright over the loopback DevTools endpoint. Exercise first launch, key validation, card controls and persistence. Use real, operator-supplied test endpoints for tunnel checks. Compare an independent guest process's egress before, during and after each connection.
3. Boot local clean images using QEMU with temporary disk writes. Select x86_64 or aarch64 from the host. On Linux request KVM and on macOS request HVF. Use the x64 Linux and ia32 Windows packages on x86_64, and arm64 packages on ARM64. A MacBook can exercise both guests without x86 emulation. [QEMU accelerator support](https://www.qemu.org/docs/master/system/introduction.html)
4. Deliver the run payload on removable media. Run the guest suite in a desktop session and return its result over a separate disk. This keeps the control channel available across route changes. Time-bound each run, preserve the base disk and propagate failures to the caller.
5. Record coverage by checklist ID. Distinguish package, live-network and release-only checks. Keep mobile and Mac Catalyst sign-off visible as separate release work.

The existing Windows installer smoke test checks installed helper hashes, binary architecture and the service pipe. It stays available on PRs. The preflight adds a separate clean guest for UI lifecycle and routing so these assertions can be diagnosed independently. Existing web tests use a fake VPN and are appropriate for fast renderer checks. Containers lack the Windows driver lifecycle. A single QEMU frontend also allows developers to prepare their own licensed Windows image and use the same runner on either host OS.

## Run locally

Use Python 3.9+, Node 18+ and npm, QEMU, xorriso and mtools on the host. On Apple silicon the runner also detects Python running under Rosetta and selects native ARM64 QEMU. On Linux the user running QEMU needs read/write access to /dev/kvm. On macOS the Homebrew packages are `qemu xorriso mtools`. Ubuntu hosts use `qemu-system-x86` or `qemu-system-arm`, plus `qemu-utils xorriso mtools`.

From the repository root, install the pinned QA driver once. Pass either an installer file or a directory containing packages for multiple architectures; the runner selects the native one. Download the appropriate package artifact from the client build, use a release candidate, or [build the client](../electron/README.md).

```sh
npm ci --prefix client/qa --ignore-scripts
python3 client/qa/vm.py linux --image ~/VMs/noble-server-cloudimg-amd64.img \
  --installer ~/Downloads/Outline-Client-amd64.deb
python3 client/qa/vm.py windows --image ~/VMs/windows-qa-x64.qcow2 \
  --installer ~/Downloads/Outline-Client-ia32.exe
```

If you were just added to the Linux `kvm` group, start a fresh login session or run the command in the current shell with `sg kvm -c 'python3 client/qa/vm.py …'`.

For Linux use a pristine Ubuntu 24.04 **server cloud image** (qcow2) from [Ubuntu Cloud Images](https://cloud-images.ubuntu.com/noble/current/). Verify its digest against the signed SHA256SUMS. The NoCloud seed installs Xvfb, Node and runtime libraries, runs Outline as the unprivileged ubuntu user and shuts down. Provisioning requires Internet access. For ARM64 use the arm64 cloud image, `Outline-Client-arm64.deb` or `Outline-Client-arm64.exe`, and the matching UEFI firmware. The runner looks in the installed QEMU and AAVMF share directories. To supply a particular firmware or the EFI variables from your Windows installation, add these flags (Homebrew example):

```sh
--firmware "$(brew --prefix qemu)/share/qemu/edk2-aarch64-code.fd" \
--efi-vars "$(brew --prefix qemu)/share/qemu/edk2-arm-vars.fd"
```

For Windows, prepare a shut-down, clean qcow2 system disk once per OS version and architecture. Use your licensed Windows installation or evaluation media. Set up the image with the same QEMU hardware as the runner (NVMe system disk, virtio-net PCI NIC with signed guest drivers, xHCI USB, Q35 on x86 or virt on ARM). Use ramfb for Windows on ARM64 so the firmware exposes a linear framebuffer. Install Node 22+ on the system PATH. [QEMU Windows guest display guidance](https://www.qemu.org/docs/master/system/whpx.html#quick-start) Use an English desktop with a disposable local admin account set to log on automatically. Copy `windows-boot.ps1` to `C:\OutlineQA\windows-boot.ps1`. In an elevated PowerShell in that account, register its logon task:

```powershell
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\OutlineQA\windows-boot.ps1'
Register-ScheduledTask -TaskName OutlineDesktopQA -Action $action -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) -User $user -RunLevel Highest
```

Shut down before taking the base image. Supply its matching firmware and EFI variables for UEFI installations, including x64 Windows 11. Keep BitLocker/device encryption disabled on this disposable image. The guest task waits for the input and result volumes, executes the suite, records the exit status and powers off. Each run gets a fresh disk overlay and private firmware variables. The host prints the guest log and returns nonzero for a failed assertion, missing result, failed boot or timeout. Use `--timeout SECONDS` for slow first boots. `--software` explicitly selects diagnostic software emulation.

## CI and release inputs

**Build and Test / Client** runs the package preflight on pushes to master or a `qa/desktop-*` branch and on manual dispatch. The existing PR jobs keep their build and installer smoke coverage. The manual run checks both guest platforms and both architecture families. The Windows runs consume the exact installer artifact from the workflow. Linux installs the deb from the current build.

The default suite creates random disposable access keys for documentation-only addresses and checks UI, validation and persistence. To exercise real connections, pass a JSON object in `OUTLINE_QA_LIVE` (repository secret in CI, environment variable locally). The object has a `probe` HTTPS URL returning the requester's plain IPv4 address and six objects named `ip`, `hostname`, `prefix`, `online`, `json`, and `websocket`. Each contains its test access `key` and expected IPv4 `egress`. Use working, distinct configurations for the corresponding checklist variants. The dynamic keys point to HTTPS-hosted ss, JSON and WebSocket YAML configurations respectively. Direct egress must differ from every VPN egress. The suite exercises every supplied variant and fails on a route mismatch. Select **require_live_qa** on manual dispatch to fail a run missing this secret.

Pass `--previous /path/to/older/Outline-Client-ARCH.EXT` to test an upgrade. Set `OUTLINE_QA_VERSION` for release About text. For the signed Windows release lane, set `OUTLINE_QA_SIGNER` to the expected publisher from the release sign-off and install the English Windows SDK signtool on the guest PATH. Debug artifacts are unsigned.

## Checklist coverage

| Checklist IDs | Evidence and prerequisites |
| --- | --- |
| App.Install.Clean, App.Install.Reinstall, App.Uninstall | Windows installs twice, verifies the running service, executable and named TAP adapter, then uninstalls and checks the executable and service are gone. The uninstaller retains TAP; the runner reports this known gap. |
| App.Install.Upgrade, App.Certificate.Windows.Installer | An older package enables the upgrade check. A signed Windows candidate, expected publisher and signtool enable verification of the signature count, chain and validity dates. |
| App.Start, App.Terminate, Vpn.Default.Clean | A new profile shows the first-launch privacy dialog and empty server list. The Quit menu must exit cleanly. A second launch reuses the same profile. |
| Vpn.AddKey, Vpn.AddKey.InvalidKey, Vpn.AddKey.WithPrefix, Vpn.OnlineConfig.AddKey, Ui.ServerRename | The default suite checks invalid-key rejection, IP, hostname, prefix and dynamic key entry, rename confirmation and persistence after restart. Live mode also adds the JSON and WebSocket variants. |
| Vpn.Connect, Vpn.Connect.WithPrefix, Vpn.Disconnect, Vpn.OnlineConfig.Connect, Vpn.OnlineConfig.Disconnect | Live mode checks connected/disconnected state, the dynamic address label, tunneled egress and restoration of direct egress for all six variants. |
| Vpn.AutoReconnect | In a local VM with a live fixture, disable the guest uplink, observe Reconnecting, restore it and verify the connected state and tunneled egress. The x64 KVM CI lane also exercises reconnect when configured. The direct hosted lanes keep their runner management connection available. |
| Net.Web, Net.Raw.Tcp, Net.Raw.Udp | Live mode checks HTTPS egress. Add a `web` object to test a page, egress and resolver identity in Chromium or Edge, and an `echo` object for TCP and UDP nonce round trips. |
| Ui.I18n, Ui.I18n.FarsiAlt, Ui.About | Switch to Farsi, verify RTL and the alternate empty-state link, capture the home and add dialogs and switch back to English. Compare the screenshots with the release references for visual sign-off. About checks the supplied release version. |
| Report.UserFeedback | In the CI QA build, submit the general feedback form and match its unique message in a Sentry envelope received on guest loopback. Release sign-off also checks ingestion and triage in the team's Sentry project. |

For `web`, provide `url` (defaults to Google), `dnsProbe` (an HTTPS URL containing `{nonce}` in its hostname), and `resolver` (the exact identifier the authoritative DNS/web fixture returns for the observed resolver). For `echo`, provide `host` and numeric `port` for a test server that echoes the payload on both protocols. The Ubuntu cloud guest installs Chromium for browser probes. A prepared runner can specify its installed Chromium via `OUTLINE_QA_BROWSER`.

To repeat the CI feedback check locally, build the candidate with `SENTRY_DSN=http://preflight@127.0.0.1:18973/1` and set `OUTLINE_QA_FEEDBACK=1` when running QA. The test verifies the packaged DSN before submitting. Use a signed release build separately for certificate and About sign-off.

CI uploads a per-platform JSON report and Farsi screenshots. Locally, pass `--results ~/outline-qa-results` to retain these plus the guest and serial logs in a new run directory. The result JSON covers the renderer and live-network assertions; installer and provisioning failures are reported by the guest command's exit status and log.

Use release-specific base images to exercise the supported minimum and latest OS versions. The supplied cloud-init setup targets Ubuntu 24.04. Windows 11 ARM64 and x64 use separate native images. Android, iOS and Mac Catalyst use different shells and native VPN services and still require their platform sign-off. macOS is a host in this suite.
