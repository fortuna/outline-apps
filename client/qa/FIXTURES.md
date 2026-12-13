# Release test inputs

| Input | Used for |
| --- | --- |
| `OUTLINE_QA_VERSION` | Expected About version. |
| `OUTLINE_QA_SIGNER` | Expected Windows certificate publisher. Use the identity in the [release checklist](CHECKLIST.md). |
| `--previous FILE` | Previous installer for an upgrade run. |
| `OUTLINE_QA_LIVE` | JSON fixture in the local environment or a CI repository secret. Use disposable credentials. |
| `OUTLINE_QA_FEEDBACK=1` | Debug builds compiled with `SENTRY_DSN=http://preflight@127.0.0.1:18973/1`. Leave unset for production packages. |

### Live fixture fields

| JSON field | Value |
| --- | --- |
| `probe` | HTTPS URL returning the caller's plain IPv4 address. Direct and tunneled egress must differ. |
| `ip`, `hostname`, `prefix` | Each object has a static ss access `key` and the expected IPv4 `egress`. Use the indicated address or prefix variant. |
| `online`, `json`, `websocket` | Each object has an ssconf `key` and `egress`. Serve an ss URI, JSON configuration and WebSocket YAML configuration respectively over HTTPS. |
| `echo` | Optional object with `host` and numeric `port` for a TCP and UDP echo service. |
| `web` | Optional object with page `url`, HTTPS `dnsProbe` containing `{nonce}` in its hostname, and expected `resolver` string returned by that probe. |

**CI:** select `require_live_qa` on manual dispatch to require the live fixture. Check the report for skipped probes. The Ubuntu VM installs Chromium for browser checks. Set `OUTLINE_QA_BROWSER` on a prepared Linux runner to select an existing Chromium executable.
