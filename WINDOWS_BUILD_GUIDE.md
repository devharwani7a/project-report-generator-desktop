# ArthaReport Desktop — Windows Setup & `.msi` Installer Guide

ArthaReport Desktop is a **100% offline, local-first** application that stores all projects, customized report templates, supporting documents, backups, and generated report history in a local SQLite database inside the user's Windows local app data directory:

```text
%LOCALAPPDATA%\ArthaReport\
├── arthareport.sqlite     # Local SQLite database (WAL mode)
├── uploads\               # Supporting documents & firm logo
├── exports\               # Archived PDF, Excel, Word, HTML & Markdown reports
├── backups\               # Timestamped local SQLite snapshots
└── storage-config.json    # Optional custom storage folder pointer
```

You can inspect, copy, switch to another folder (e.g., `D:\ArthaReportData`), or create SQLite snapshot backups at any time from **Settings → Local Storage & SQLite Database Location**.

---

## Prerequisites (Windows 10 / 11 x64)

1. **Node.js 22 LTS or newer** (includes built-in `node:sqlite` — no native SQLite compiler required):
   - Download from `https://nodejs.org` or install via `winget`:
     ```powershell
     winget install OpenJS.NodeJS.LTS
     ```
2. Verify versions in PowerShell / Windows Terminal:
   ```powershell
   node -v   # Should be v22.x or newer
   npm -v
   ```

---

## 1. Run Locally in Development Mode

```powershell
# Navigate into the project folder
cd path\to\ArthaReport

# Install dependencies
npm install

# Run unit tests (financial engine, Indian formatting, storage paths, text exports)
npm test

# Start the local app (opens at http://localhost:3000)
npm run dev
```

---

## 2. Build the Production Bundle (Web + Local SQLite Server)

```powershell
npm run build
```

This creates:
- `dist/` — compiled React frontend
- `server.js` — bundled Express + local `node:sqlite` backend

---

## 3. Build the Windows `.msi` Installer

Electron uses a local loopback (`127.0.0.1`) port automatically and points SQLite storage directly at `%LOCALAPPDATA%\ArthaReport`. No cloud database or external web server is required.

### Option A — Automated PowerShell Script
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-msi.ps1
```

### Option B — Step-by-Step Terminal Commands
```powershell
# 1. Install Electron and electron-builder (dev dependencies only)
npm install --save-dev electron electron-builder

# 2. Build frontend + server bundle
npm run build

# 3. Generate Windows x64 .msi installer (uses electron-builder.yml)
npm run build:msi
```

### Output Location
The generated installer appears in:
```text
release\ArthaReport-Setup-<version>-x64.msi
```

Double-click the `.msi` file to install **ArthaReport Desktop** with Start Menu and Desktop shortcuts.

---

## Notes
- **Windows Icon (`build/icon.ico`)**: The installer configuration references `build/icon.ico` (multi-resolution 16×16, 32×32, 48×48, and 256×256 `.ico`) for the executable, Desktop/Start Menu shortcuts, taskbar, and WiX `.msi` script. Keep this file present to prevent WiX `LGHT0094` missing-icon errors.
- **Rebuilding After a Failed `.msi` Run**: Clear any stale staging output before retrying:
  ```powershell
  Remove-Item -Recurse -Force .\release -ErrorAction SilentlyContinue
  npm run build:msi
  ```
- **Note on Node / Electron version**: Make sure the installed `electron` version includes Node.js 22+ (`electron@35` or newer) so `node:sqlite` is natively available inside the bundled desktop runtime.
- **Customizing storage location**: After installing, open **Settings → Local Storage & SQLite Database Location** to browse for any custom folder using the native Windows folder dialog and optionally migrate your existing SQLite database, uploads, exports, and backups.
- **Code signing (optional)**: For production distribution without Windows SmartScreen prompts, set `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` before running `npm run build:msi`.
