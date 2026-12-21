const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

let mainWindow = null;
let serverProcess = null;

function resolveDefaultDataDir() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
    return path.join(localAppData, 'ArthaReport');
  }
  return path.join(app.getPath('userData'), 'ArthaReport');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : 3000;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(1000, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error('Local ArthaReport server timed out while starting.'));
        return;
      }
      setTimeout(poll, 200);
    };

    poll();
  });
}

async function startLocalBackend() {
  const port = await getFreePort();
  const dataDir = resolveDefaultDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const appRoot = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..');
  const serverEntry = path.join(appRoot, 'server.js');

  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd: appRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      ARTHAREPORT_DATA_DIR: dataDir,
    },
    stdio: 'pipe',
  });

  serverProcess.stderr.on('data', (chunk) => {
    console.error('[ArthaReport Backend]', chunk.toString());
  });

  await waitForServer(`http://127.0.0.1:${port}/api/health`);
  return `http://127.0.0.1:${port}`;
}

function registerIpcHandlers() {
  ipcMain.handle('dialog:selectFolder', async (_event, defaultPath) => {
    const opts = {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select ArthaReport Local Data Folder',
    };
    if (typeof defaultPath === 'string' && path.isAbsolute(defaultPath)) {
      opts.defaultPath = defaultPath;
    }
    const result = await dialog.showOpenDialog(mainWindow, opts);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('shell:openPath', async (_event, targetPath) => {
    if (typeof targetPath !== 'string' || !path.isAbsolute(targetPath)) return false;
    const err = await shell.openPath(targetPath);
    return !err;
  });

  ipcMain.handle('shell:showItemInFolder', async (_event, targetPath) => {
    if (typeof targetPath !== 'string' || !path.isAbsolute(targetPath)) return false;
    shell.showItemInFolder(targetPath);
    return true;
  });
}

async function createWindow(url) {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.resolve(__dirname, '..', 'build', 'icon.ico');

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'ArthaReport Desktop',
    backgroundColor: '#F2F5F3',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  await mainWindow.loadURL(url);

  mainWindow.webContents.setWindowOpenHandler(({ url: externalUrl }) => {
    if (externalUrl.startsWith('mailto:') || externalUrl.startsWith('tel:')) {
      void shell.openExternal(externalUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    registerIpcHandlers();
    const url = await startLocalBackend();
    await createWindow(url);
  } catch (err) {
    dialog.showErrorBox(
      'ArthaReport Startup Error',
      err instanceof Error ? err.message : 'Unable to start local offline engine.'
    );
    app.quit();
  }
});

app.on('before-quit', () => {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill();
    serverProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
