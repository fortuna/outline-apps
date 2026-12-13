# Desktop QA

**[Release checklist](CHECKLIST.md)** · **[Prepare a VM](VM.md)** · **[Live test inputs](FIXTURES.md)**

Run from the repository root. Set `IMAGE` to a clean native-architecture guest disk. Linux hosts use **KVM**. Apple silicon uses **HVF** and ARM64 guests.

### Develop

```sh
# Build from the current checkout, install in the VM and run QA.
go tool task client:qa:linux -- --image "$IMAGE"
go tool task client:qa:windows -- --image "$WINDOWS_IMAGE"

# Reuse the last package for this target. Build if it is missing.
go tool task client:qa:linux -- --image "$IMAGE" --reuse
```

Fresh builds need the [desktop build toolchain](../electron/README.md) and `npm ci` at the repository root. The QA task installs its own Playwright driver. **Use a fresh build after editing the client.** Reuse deliberately tests the existing bytes.

### Test a release candidate before publishing

```sh
OUTLINE_QA_VERSION=1.23.0 go tool task client:qa:linux -- \
  --image "$IMAGE" --installer "./dist/My candidate.deb" --results ./qa-results

OUTLINE_QA_VERSION=1.23.0 OUTLINE_QA_SIGNER="Jigsaw Operations LLC" \
  go tool task client:qa:windows -- --image "$WINDOWS_IMAGE" \
  --installer "./dist/My candidate.exe" --results ./qa-results
```

**Use the final signed package.** The task installs the supplied bytes and records their SHA-256 in the report. Add `--previous /path/to/older-package` for upgrade coverage. Pass the firmware flags from the [VM setup](VM.md) for a UEFI Windows image. Compare the recorded digest with the artifact you promote.

**Building the candidate here?** Append `--no-publish` to the normal Electron release build. Supply the real update URL, version and release signing configuration. For example:

```sh
npm run action client/electron/build windows -- --arch arm64 --buildMode=release \
  --versionName="$VERSION" --autoUpdateUrl="$UPDATE_URL" --no-publish
```

**Already installed?** Inside a matching disposable desktop session, run the UI suite directly. This skips the installer, signature, upgrade and uninstall checks.

```sh
go tool task client:qa:installed -- "/path/to/installed/Outline"
```

### What runs

| Where | What it exercises |
| --- | --- |
| **Merge CI** | GitHub's Linux and Windows x64/ARM64 guests install the current build. PRs run the lighter checks. |
| **Release CI** | Run the same package action between signing and publishing. Use a clean Linux or Windows runner matching the candidate architecture. |
| **Live VPN** | Guest processes check real egress, browser DNS and TCP/UDP. A local VM can also drop its uplink. Provide [test endpoints](FIXTURES.md) to run these checks. |
| **Feedback** | Debug CI verifies delivery to a loopback receiver. Confirm production ingestion separately using the feedback case in the checklist. |

**GitHub Actions** — after checkout, Node setup and downloading the trusted candidate to the runner:

```yaml
- uses: ./client/qa
  with:
    installer: dist/My candidate.deb
    artifact-name: qa-linux-candidate
  env:
    OUTLINE_QA_VERSION: ${{ env.RELEASE_VERSION }}
```

### Inspect a run

Open **`report.html`** in the run directory printed by the task (default **`output/client/qa/`**). It shows case IDs, expected outcomes, skips and installer gaps. Click the Farsi screenshots or the release About screenshot to inspect them at full size. **`report.json`** contains the same observations for tools. In GitHub Actions download the matching **desktop-qa** artifact and open the HTML after extracting it.

### How the driver interacts with Outline

Playwright launches the installed executable with a temporary profile and an ephemeral **guest-loopback** DevTools port. It clicks controls, enters text and reads rendered state. Installer and network assertions run outside the renderer.

**Security boundary:** a process with access to the debugging endpoint can inspect and control that QA session, including test keys. Run on a disposable, trusted guest with test credentials. The VM does not forward the port. The runner adds the flag only to its own launch and needs no change to the signed binary, its sandbox or the normal launcher.
