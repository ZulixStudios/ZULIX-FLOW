# ZULIX FLOW

Everything Flows. Development Simplified.

A Windows 10/11 developer workspace: API tester, collections, environments, history, local mock server,
JSON/XML studio, response comparison, code generator and developer utilities.
Electron (bundled Chromium) · React · TypeScript · SQLite (`node:sqlite`) · NSIS. MIT licensed.

## Build

Requires Node.js 22 or newer. Run on Windows:

    cd desktop
    npm ci
    npm run dist        # type check, tests, bundle, installer

Output: `release/ZULIX-FLOW-Setup-x64.exe`. Run from source with `npm start`.
Linux builds also work when Wine (32 and 64 bit) is installed.

`.github/workflows/build-windows.yml` builds on a real Windows runner and attaches the installer to a
GitHub Release when you push a `v*` tag.

## Layout

| Path | Contents |
| --- | --- |
| `src/main` | Startup and splash, IPC, SQLite store and migrations, HTTP engine, mock server |
| `src/preload` | The only bridge between UI and main process |
| `src/renderer` | React UI and splash screen |
| `src/shared` | Variables, redaction, code generation, JSON/XML and tool logic |
| `build/installer.nsh` | Branded installer pages |
| `assets`, `build` | Icon and installer artwork |

## Data

Stored in `%APPDATA%\ZULIX FLOW` (database in `data\`, daily backups in `backups\`, last 5 kept).
Uninstalling keeps this folder; delete it by hand to remove all data.

## Security notes

- Context isolation and sandbox on, Node integration off, strict CSP, navigation blocked.
- Request auth fields and secret variables are encrypted with Electron `safeStorage` (Windows DPAPI).
  Secrets typed as plain literals into URLs, headers or bodies of *saved requests* are stored as typed:
  use secret variables for them.
- Link-local and cloud-metadata addresses are always blocked. Private networks are off until enabled in
  Settings. Localhost is allowed.
- The mock server listens on 127.0.0.1 unless you choose the network option and confirm it.

## Known limitations

- The executable is **not code signed**, so Windows SmartScreen shows "Unknown publisher".
- No automatic updates.
- Folders are one level deep; items are reordered with arrow buttons, not drag and drop.
- Collection and environment import accept ZULIX FLOW files only (no Postman/OpenAPI).
- History does not keep response bodies. To compare responses, use the A and B buttons.
- Requests ignore the system proxy. Response limit 20 MB, upload limit 50 MB per file.
- Performance on 4 GB machines has not been measured.
