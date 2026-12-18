const { app, BrowserWindow, ipcMain, Menu, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const parser = require(path.join(__dirname, '..', 'shared', 'parser.cjs'));

const CACHE_VERSION = 3;
const CACHE_FILE_NAME = `bond-data-cn-v${CACHE_VERSION}.json`;
const API_INFO = 'https://api.atlasacademy.io/info';
const EQUIP_URL = 'https://api.atlasacademy.io/export/CN/nice_equip.json';
const SERVANT_URL = 'https://api.atlasacademy.io/export/CN/nice_servant.json';

let mainWindow = null;

function cachePath() {
  return path.join(app.getPath('userData'), CACHE_FILE_NAME);
}

function sendProgress(msg) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('data:progress', msg);
  }
}

async function fetchJson(url, label) {
  sendProgress(label);
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`下载失败 (HTTP ${res.status}): ${url}`);
  const buf = await res.arrayBuffer();
  const text = new TextDecoder('utf-8').decode(new Uint8Array(buf));
  return JSON.parse(text);
}

async function downloadAndParse() {
  let hash = '';
  try {
    const info = await fetchJson(API_INFO, '正在获取数据版本信息...');
    hash = (info && info.CN && info.CN.hash) || '';
  } catch (_e) {
    hash = '';
  }
  const equipsRaw = await fetchJson(EQUIP_URL, '正在下载礼装数据 (nice_equip.json)...');
  const servantsRaw = await fetchJson(SERVANT_URL, '正在下载从者数据 (nice_servant.json)...');
  sendProgress('正在解析数据...');
  const parsed = parser.parseAll(servantsRaw, equipsRaw, {
    hash,
    fetchedAt: new Date().toISOString(),
  });
  try {
    fs.writeFileSync(cachePath(), JSON.stringify(parsed), 'utf8');
  } catch (e) {
    console.error('写入缓存失败', e);
  }
  return parsed;
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.max(900, Math.min(1320, workArea.width - 16));
  const height = Math.max(620, Math.min(880, workArea.height - 16));
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(900, width),
    minHeight: Math.min(620, height),
    title: 'FGO 羁绊最大化计算器',
    backgroundColor: '#14161c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  Menu.setApplicationMenu(null);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('data:load', async () => {
  try {
    const p = cachePath();
    if (!fs.existsSync(p)) return { ok: true, data: null };
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle('data:refresh', async () => {
  try {
    const data = await downloadAndParse();
    return { ok: true, data };
  } catch (e) {
    console.error('[data:refresh]', e);
    return { ok: false, error: String((e && e.message) || e) };
  }
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
