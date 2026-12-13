# Client release checklist

**Release record** — record the candidate version, installer SHA-256, OS version, architecture and result for each applicable ID. Test the **minimum supported** and **latest stable major** OS on Android, iOS, macOS, Ubuntu and Windows. Record failures and skipped checks separately.

**Reading the tables** — P0 is highest priority. Rows apply to all five platforms unless scoped. **Desktop** means the Linux and Windows runner checks the outcome. **Live** needs working QA servers. **Review** requires a tester for the indicated evidence. Android, iOS and macOS require native sign-off.

## Install and launch

| ID | Priority | Action → expected outcome | Evidence |
| --- | --- | --- | --- |
| `App.Certificate.Windows.Installer` | P0 | **Windows:** inspect the signed installer. Exactly one valid signature, issued to **Jigsaw Operations LLC**, with valid certificate dates. | Signed candidate |
| `App.Install.Clean` | P0 | **Windows:** start from a clean snapshot and install. Setup finishes, the service runs and the Outline TAP adapter exists. | Windows installer |
| `App.Install.Reinstall` | P1 | **Windows:** install the same version twice. The app, service and adapter still work. | Windows installer |
| `App.Install.Upgrade` | P2 | **Windows, Linux:** install the previous version, then the candidate. Launch and verify the new version. | Previous package |
| `App.Uninstall` | P1 | **Windows:** uninstall. The app, service and TAP adapter should all be gone. | Installer log. **Known gap:** TAP remains. |
| `App.Start` | P0 | Launch from a clean profile. Check first-launch splash and onboarding, then reach the home screen without an error. | Desktop + review splash |
| `App.Terminate` | P0 | Quit normally and relaunch. The old process exits cleanly. | Desktop |

## Servers and connections

| ID | Priority | Action → expected outcome | Evidence |
| --- | --- | --- | --- |
| `Vpn.Default.Clean` | P0 | Open a fresh profile. The server list is empty. | Desktop |
| `Vpn.AddKey` | P0 | Add IP and hostname keys. Both cards survive a restart. | Desktop |
| `Vpn.AddKey.InvalidKey` | P1 | Enter a malformed key. An error appears and Add is disabled. | Desktop |
| `Vpn.AddKey.WithPrefix` | P1 | Add a key containing a prefix. Its card appears. | Desktop |
| `Vpn.Connect` | P0 | Connect to each of the IP and hostname servers. Check connected state and expected exit IP. | Live |
| `Vpn.Connect.WithPrefix` | P1 | Connect with the prefixed key. Check connected state and exit IP. | Live |
| `Vpn.Disconnect` | P0 | Disconnect. The card returns to disconnected and direct egress is restored. | Live |
| `Vpn.AutoReconnect` | P1 | Disable the **guest** uplink while connected. Observe Reconnecting. Restore the link and verify the same tunnel egress. | Live, local VM |
| `Vpn.OnlineConfig.AddKey` | P0 | Add hosted ss, JSON and WebSocket configuration keys. Each card initially hides the endpoint. | Desktop + live variants |
| `Vpn.OnlineConfig.Connect` | P0 | Connect each dynamic key. The card shows host and port, and traffic uses the expected exit. | Live |
| `Vpn.OnlineConfig.Disconnect` | P0 | Disconnect each dynamic key. The endpoint disappears and traffic uses direct egress. | Live |

## Traffic, interface and feedback

| ID | Priority | Action → expected outcome | Evidence |
| --- | --- | --- | --- |
| `Net.Web` | P0 | Browse through the tunnel. A public page loads, a peer-IP probe sees the server and a fresh DNS lookup uses the expected resolver. | Live + browser/DNS probe |
| `Net.Raw.Tcp` | P1 | Send fresh bytes over TCP and match the full echoed response through the tunnel. | Desktop live echo |
| `Net.Raw.Udp` | P1 | Send a fresh UDP datagram and match the echoed payload through the tunnel. | Desktop live echo |
| `Ui.ServerRename` | P1 | Rename a card. Check the confirmation, immediate new name and persistence after restart. | Desktop |
| `Ui.I18n` | P1 | Switch language, then switch back to English. Check layout direction and labels. | Desktop + review labels |
| `Ui.I18n.FarsiAlt` | P1 | From an empty Farsi profile, inspect the home and add-key footnotes. Android, Linux and Windows show the alternate help text. iOS, macOS and other languages omit it. An invalid key replaces the hint with an error. A valid key enables Add. | Desktop screenshots + visual review |
| `Ui.About` | P3 | Open About. The version matches the candidate and has no `-dev` suffix. Review the text for clarity. | Expected version + review |
| `Report.UserFeedback` | P0 | Open Contact Us, choose general feedback (no open ticket), enter a unique test message and submit. Check the confirmation and find the same message in Sentry. Resolve or ignore the test issue. | QA builds use a local receiver. **Release:** review actual delivery. |

Use disposable test keys. For a proxyless basic-access fixture, expect **InvalidServiceConfiguration** when the client rejects the unsupported configuration.
