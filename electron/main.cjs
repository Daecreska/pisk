const { app, BrowserWindow, dialog, shell, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mainWindow = null;
let serverHandle = null;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  app.exit(0);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

async function bootApp() {
  const userDataDir = app.getPath('userData');
  const dataDir = path.join(userDataDir, 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const appRoot = path.resolve(__dirname, '..');
  const resourcesDir = process.resourcesPath || appRoot;

  process.env.NODE_ENV = 'production';
  process.env.LEADHUNTER_EMBEDDED = '1';
  process.env.LEADHUNTER_APP_ROOT = appRoot;
  process.env.LEADHUNTER_RESOURCES_DIR = resourcesDir;
  process.env.BUILDLY_DB_PATH = path.join(dataDir, 'buildly.db');
  process.env.BUILDLY_MASTER_KEY_PATH = path.join(dataDir, '.master.key');
  process.env.LEADHUNTER_USER_ENV = path.join(userDataDir, '.env');

  const appMcp = path.join(appRoot, 'dist-server', 'geoleadscraper-mcp.mjs');
  const packagedMcp = fs.existsSync(appMcp)
    ? appMcp
    : path.join(resourcesDir, 'geoleadscraper-mcp.mjs');
  if (!process.env.GEOLEADSCRAPER_MCP_PATH && fs.existsSync(packagedMcp)) {
    process.env.GEOLEADSCRAPER_MCP_PATH = packagedMcp;
  }

  const serverEntry = path.join(appRoot, 'dist-server', 'server.mjs');
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`Missing bundled server entry: ${serverEntry}`);
  }

  const mod = await import(pathToFileURL(serverEntry).href);
  if (typeof mod.startServer !== 'function') {
    throw new Error('Bundled server does not export startServer().');
  }

  serverHandle = await mod.startServer({ port: 0, host: '127.0.0.1' });
  const appUrl = `http://127.0.0.1:${serverHandle.port}`;

  Menu.setApplicationMenu(null);

  const iconPath = path.join(__dirname, 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'LeadHunter',
    backgroundColor: '#111214',
    autoHideMenuBar: true,
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(appUrl)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(appUrl);
}

app.whenReady().then(async () => {
  try {
    await bootApp();
  } catch (err) {
    const message = err instanceof Error ? err.stack || err.message : String(err);
    dialog.showErrorBox('LeadHunter Startup Error', message);
    app.quit();
  }
});

app.on('before-quit', () => {
  if (serverHandle) {
    try {
      serverHandle.shutdown();
    } catch {
      // ignore shutdown errors
    }
    serverHandle = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
