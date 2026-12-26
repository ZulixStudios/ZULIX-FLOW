# Test record: 1.0.0

## Automated

- `npm test` (8 tests): migrations, persistence, encryption at rest, secret masking, history redaction,
  import/export, backup, corrupt file, all HTTP methods, auth, multipart, redirects, gzip, cancel, timeout,
  SSRF rules, mock server, port conflict, code generation in 6 languages, JSON/XML/diff/tools.
- `tests/e2e.mjs` (Electron on Linux, virtual display): splash, onboarding, mock request with variable,
  save to collection, history, JSON Studio, code generator, tools, restart persistence, no renderer errors.
  Run: `npm run build && xvfb-run -a node tests/e2e.mjs`

## Windows installer, tested under Wine (not on real Windows)

| Check | Result |
| --- | --- |
| Welcome, licence (Next disabled until accepted), location, options, progress, finish pages | Pass |
| Desktop and Start Menu shortcuts, uninstall registry entry | Pass |
| All three options unticked: no shortcuts, launch unchecked | Pass |
| Silent install `/S` | Pass |
| Installed app starts (Wine 11, `--no-sandbox --disable-gpu`) | Pass |
| Mock server + request, secret encryption, restart persistence (`tests/installed.mjs`) | Pass |
| Uninstall removes program, shortcuts and registry entry; user data kept | Pass |
| Corrupt database shows recovery dialog; new database keeps old file (Linux) | Pass |

Wine notes: Wine 8 cannot run Electron 45 at all (the official binary crashes too). Wine's stub
`powershell.exe` and `findstr.exe` make the installer believe the app is running, so they were renamed
in the test prefix. Real Windows ships working versions.

## Still to check on a real Windows 10/11 PC

SmartScreen prompt, launch from both shortcuts with the Chromium sandbox on, taskbar behaviour during the
splash, second-launch focusing the open window, display scaling, file dialogs, multipart upload from the UI,
restore from backup, and Settings > Apps uninstall.
