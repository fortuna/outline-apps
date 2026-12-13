# Prepare a desktop QA VM

| Host | Install | Acceleration |
| --- | --- | --- |
| **macOS** | Python 3.9+, Node/npm, Go Task, `brew install qemu xorriso mtools` | HVF. Apple silicon selects ARM64, including under Rosetta. |
| **Linux** | Python 3.9+, Node/npm, Go Task, `qemu-system-x86` or `qemu-system-arm`, `qemu-utils xorriso mtools` | KVM. The current user needs read/write access to `/dev/kvm`. Use a fresh login or `sg kvm` after joining the group. |

**Architecture:** use ARM64 guests on Apple silicon or ARM Linux. Intel/AMD x64 hosts use amd64 Ubuntu and x64 Windows with the shipped ia32 installer. For a directory passed to `--installer`, use the standard architecture-specific package names. Explicit files can have any name.

### Ubuntu

1. Download the native Ubuntu 24.04 **server cloud image** and check it against the signed SHA256SUMS. [Ubuntu images](https://cloud-images.ubuntu.com/noble/current/)
2. Point `--image` to the clean qcow2 file. Cloud-init installs dependencies over the network and runs Outline as the unprivileged ubuntu user under Xvfb.

### Windows

1. Prepare a licensed **qcow2 desktop** with NVMe storage, signed virtio-net drivers and xHCI USB. Use Q35 on x64 or virt with ramfb on ARM64.
2. Configure an English desktop, Node 22+ on PATH, and automatic logon for a disposable local administrator. Disable device encryption on this test disk. For signature checks, install the English Windows SDK and put `signtool.exe` on PATH.
3. Copy [windows-boot.ps1](windows-boot.ps1) to `C:\OutlineQA\windows-boot.ps1`. Register it from elevated PowerShell in that account:

```powershell
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\OutlineQA\windows-boot.ps1'
Register-ScheduledTask -TaskName OutlineDesktopQA -Action $action -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) -User $user -RunLevel Highest
```

4. Shut down the base guest. For UEFI, supply **matching firmware and variable files** from setup using `--firmware FILE --efi-vars FILE`. The runner can discover the standard ARM64 QEMU/AAVMF pair. On Homebrew these are commonly `share/qemu/edk2-aarch64-code.fd` and `share/qemu/edk2-arm-vars.fd` under the QEMU prefix.

Each run uses a fresh overlay and a private copy of the firmware variables. Inputs travel on a read-only ISO. The guest writes evidence to a separate volume and shuts down. Use `--results DIR` to keep the report, screenshots, installer and boot logs. `--timeout SECONDS` sets the deadline. The runner exits nonzero on a failed check, timeout or missing status.
