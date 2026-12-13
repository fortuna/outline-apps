# Outline Client desktop preflight

## Design and implementation plan

The client QA checklist (`go/outlinevpn-client-qa`) defines the sign-off IDs. Exercise an installed Electron package from an empty user profile. The Linux and Windows packages use the same renderer and different native VPN backends.

1. Reuse the existing package build matrix. Run desktop QA on pushes to master and on manual dispatch to bound PR cost. GitHub's disposable Windows and Ubuntu runners can run the guest commands directly. This avoids a second OS boot and the distribution of a Windows image in CI.
2. Install the package, launch the actual executable and drive the renderer with Playwright over the loopback DevTools endpoint. Exercise first launch, key validation, card controls and persistence. Use real, operator-supplied test endpoints for tunnel checks. Compare an independent guest process's egress before, during and after each connection.
3. Boot local clean images using QEMU with temporary disk writes. Select x86_64 or aarch64 from the host. On Linux request KVM and on macOS request HVF. Use the x64 Linux and ia32 Windows packages on x86_64, and arm64 packages on ARM64. A MacBook can exercise both guests without x86 emulation. [QEMU accelerator support](https://www.qemu.org/docs/master/system/introduction.html)
4. Deliver the run payload on removable media. Run the guest suite in a desktop session and return its result over a separate disk. This keeps the control channel available across route changes. Time-bound each run, preserve the base disk and propagate failures to the caller.
5. Record coverage by checklist ID. Distinguish package, live-network and release-only checks. Keep mobile and Mac Catalyst sign-off visible as separate release work.

Existing web tests use a fake VPN and are appropriate for fast renderer checks. Containers lack the Windows driver lifecycle. A single QEMU frontend also allows developers to prepare their own licensed Windows image and use the same runner on either host OS.

## Run locally

Use Python 3.9+, Node 18+ and npm, QEMU, xorriso and mtools on the host. Install a native Python on Apple silicon so its machine type is arm64. On Linux the user running QEMU needs read/write access to /dev/kvm. On macOS the Homebrew packages are `qemu xorriso mtools`. Ubuntu hosts use `qemu-system-x86` or `qemu-system-arm`, plus `qemu-utils xorriso mtools`.

From the repository root, install the pinned QA driver once. Download the appropriate package artifact from the client build, use a release candidate, or [build the client](../electron/README.md).

```sh
npm ci --prefix client/qa --ignore-scripts
python3 client/qa/vm.py linux --image ~/VMs/noble-server-cloudimg-amd64.img \
  --installer ~/Downloads/Outline-Client-amd64.deb
python3 client/qa/vm.py windows --image ~/VMs/windows-qa-x64.qcow2 \
  --installer ~/Downloads/Outline-Client-ia32.exe
```

For Linux use a pristine Ubuntu 24.04 **server cloud image** (qcow2) from [Ubuntu Cloud Images](https://cloud-images.ubuntu.com/noble/current/). Verify its digest against the signed SHA256SUMS. The NoCloud seed installs Xvfb, Node and runtime libraries, runs Outline as the unprivileged ubuntu user and shuts down. Provisioning requires Internet access. For ARM64 use the arm64 cloud image, `Outline-Client-arm64.deb` or `Outline-Client-arm64.exe`, and add these flags to the same command (Homebrew example):

```sh
--firmware "$(brew --prefix qemu)/share/qemu/edk2-aarch64-code.fd" \
--efi-vars "$(brew --prefix qemu)/share/qemu/edk2-arm-vars.fd"
```

For Windows, prepare a shut-down, clean qcow2 system disk once per OS version and architecture. Use your licensed Windows installation or evaluation media. Set up the image with the same QEMU hardware as the runner (NVMe system disk, virtio-net PCI NIC with signed guest drivers, xHCI USB, Q35 on x86 or virt on ARM). Install Node 22+ on the system PATH. Use an English desktop with a disposable local admin account set to log on automatically. Copy `windows-boot.ps1` to `C:\OutlineQA\windows-boot.ps1`. In an elevated PowerShell in that account, register its logon task:

```powershell
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\OutlineQA\windows-boot.ps1'
Register-ScheduledTask -TaskName OutlineDesktopQA -Action $action -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) -User $user -RunLevel Highest
```

Shut down before taking the base image. Supply its matching firmware and EFI variables for UEFI installations, including x64 Windows 11. Keep BitLocker/device encryption disabled on this disposable image. The guest task waits for the input and result volumes, executes the suite, records the exit status and powers off. Each run gets a fresh disk overlay and private firmware variables. The host prints the guest log and returns nonzero for a failed assertion, missing result, failed boot or timeout. Use `--timeout SECONDS` for slow first boots. `--software` explicitly selects diagnostic software emulation.

## CI and release inputs

**Build and Test / Client** runs the package preflight on pushes to master and manual dispatch. The existing PR jobs keep their build and installer smoke coverage. The manual run checks both guest platforms and both architecture families. The Windows runs consume the exact installer artifact from the workflow. Linux installs the deb from the current build.

The default suite creates random disposable access keys for documentation-only addresses and checks UI, validation and persistence. To exercise real connections, pass a JSON object in `OUTLINE_QA_LIVE` (repository secret in CI, environment variable locally). The object has a `probe` HTTPS URL returning the requester's plain IPv4 address and six objects named `ip`, `hostname`, `prefix`, `online`, `json`, and `websocket`. Each contains its test access `key` and expected IPv4 `egress`. Use working, distinct configurations for the corresponding checklist variants. The dynamic keys point to HTTPS-hosted ss, JSON and WebSocket YAML configurations respectively. Direct egress must differ from every VPN egress. The suite exercises every supplied variant and fails on a route mismatch. Select **require_live_qa** on manual dispatch to fail a run missing this secret.

Pass `--previous /path/to/older/Outline-Client-ARCH.EXT` to test an upgrade. Set `OUTLINE_QA_VERSION` for release About text. For the signed Windows release lane, set `OUTLINE_QA_SIGNER` to the expected publisher from the release sign-off and install the English Windows SDK signtool on the guest PATH. Debug artifacts are unsigned.
