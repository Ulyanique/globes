// Electron shell for Globes: the app window (any shape or size; the page fills it) and globes
// put on the desktop (transparent, frameless windows), with WebGPU on the discrete GPU (Vulkan).
// Development: runs the Vite dev server in-process (HMR works). Built: loads dist/.

import { app, BrowserWindow, ipcMain, Menu, screen } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopScene } from './desktop.mjs';
import { buildPageUrl, computeViewerBounds, isAllowedDesktopGlobe, isAllowedNavigation } from './mainHelpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const useDist = app.isPackaged || process.env.GLOBES_DIST === '1';
const preload = path.join(root, 'electron', 'preload.cjs');

/** Globes that can go on the desktop (the page asks by id). */
const DESKTOP_GLOBES = new Set(['water', 'koi', 'kelp', 'reef', 'foam']);
/** Size of a globe on the desktop (its window), in pixels. */
const DESKTOP_SIZE = { width: 460, height: 460 };

// WebGPU runs on Dawn's Vulkan backend. Chromium's own compositor stays on GL: its Vulkan
// path is not supported under Wayland and leaves the window black.
app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('force_high_performance_gpu');
if (process.env.GLOBES_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.GLOBES_DEBUG_PORT);
}

// GLOBES_HIDDEN=1 runs an extra, invisible instance (automated testing) next to a normal one.
const hidden = process.env.GLOBES_HIDDEN === '1';
if (hidden) app.setPath('userData', path.join(app.getPath('temp'), 'globes-hidden'));

let devServer = null;
let devUrl = null;

/** The page's URL with these query parameters (plus any from GLOBES_QUERY, for development). */
async function pageUrl(query = {}) {
  if (!useDist && !devUrl) {
    const { createServer } = await import('vite');
    devServer = await createServer({ root, server: { port: 5173, strictPort: false } });
    await devServer.listen();
    devUrl = devServer.resolvedUrls.local[0];
  }
  return buildPageUrl({ useDist, root, devUrl: devUrl ?? '', envQuery: process.env.GLOBES_QUERY ?? '', query });
}

const webPreferences = {
  preload,
  contextIsolation: true,
  sandbox: true,
  // Keep simulating at full rate when the window is not focused.
  backgroundThrottling: false,
};

function guardNavigation(win, expectedUrl) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, expectedUrl)) event.preventDefault();
  });
}

/** The app: the collection, one globe at a time. It opens at 16:9, and takes any shape after. */
async function createAppWindow(globe) {
  const { width, height } = computeViewerBounds(screen.getPrimaryDisplay().workArea);
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    minWidth: 480,
    minHeight: 320,
    title: 'Globes',
    backgroundColor: '#01060d',
    autoHideMenuBar: true,
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences,
  });
  if (!hidden) win.once('ready-to-show', () => win.show());
  try {
    const url = await pageUrl(globe ? { globe } : {});
    guardNavigation(win, url);
    await win.loadURL(url);
  } catch (err) {
    if (!win.isDestroyed()) win.destroy();
    throw err;
  }
  return win;
}

/** A globe on the desktop: a transparent, frameless window showing only the globe. */
async function createDesktopWindow(globe) {
  const win = new BrowserWindow({
    ...DESKTOP_SIZE,
    useContentSize: true,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'Globes — on the desktop',
    backgroundColor: '#00000000',
    show: false,
    webPreferences,
  });
  win.once('ready-to-show', () => win.show());
  try {
    const url = await pageUrl({ mode: 'desktop', globe });
    guardNavigation(win, url);
    await win.loadURL(url);
  } catch (err) {
    if (!win.isDestroyed()) win.destroy();
    throw err;
  }
  return win;
}

// "Add to desktop": open the desktop globe, then close the viewer (in that order, so the app
// never runs out of windows and quits in between). Only one globe is ever simulated: the new
// window's page is still starting up when the viewer goes.
ipcMain.handle('globes:add-to-desktop', async (event, globe) => {
  if (!isAllowedDesktopGlobe(globe, DESKTOP_GLOBES)) throw new Error(`Unknown globe: ${globe}`);
  const viewer = BrowserWindow.fromWebContents(event.sender);
  const done = createDesktopWindow(globe);
  viewer?.close();
  try {
    await done;
  } catch (err) {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createAppWindow(globe).catch((e) => console.error('[globes] failed to restore viewer:', e));
    }
    throw err;
  }
});

// The desktop globe's page asks for what lies behind it (the wallpaper) and where it is.
ipcMain.handle('globes:desktop-scene', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? desktopScene(win) : null;
});

// Right-click on a desktop globe.
ipcMain.handle('globes:desktop-menu', (event, globe) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  Menu.buildFromTemplate([
    {
      label: 'Open Globes',
      click: async () => {
        try {
          await createAppWindow(isAllowedDesktopGlobe(globe, DESKTOP_GLOBES) ? globe : undefined);
          win.close();
        } catch (err) {
          console.error('[globes] failed to open viewer:', err);
        }
      },
    },
    { type: 'separator' },
    { label: 'Remove from desktop', click: () => win.close() },
  ]).popup({ window: win });
});

app.whenReady().then(() =>
  createAppWindow().catch((err) => {
    console.error('[globes] failed to start viewer:', err);
    app.quit();
  }),
);

app.on('window-all-closed', async () => {
  try {
    await devServer?.close();
  } catch (err) {
    console.error('[globes] failed to close dev server:', err);
  }
  app.quit();
});
