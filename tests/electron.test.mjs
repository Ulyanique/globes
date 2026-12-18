import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  GNOME_TOP_BAR,
  computeWindowRect,
  isGnomeDesktop,
  isX11Override,
  parseGsettingValue,
  parseWindowsWallpaper,
  resolveWallpaperPath,
} from '../electron/desktopHelpers.mjs';
import {
  buildPageUrl,
  computeViewerBounds,
  isAllowedDesktopGlobe,
  isAllowedNavigation,
} from '../electron/mainHelpers.mjs';

describe('electron desktopHelpers', () => {
  it('parses gsettings strings, Windows registry output, and file URIs safely', () => {
    assert.equal(parseGsettingValue("'file:///tmp/wall.png'"), 'file:///tmp/wall.png');
    assert.equal(parseGsettingValue('zoom'), 'zoom');
    assert.equal(parseGsettingValue(null), null);

    assert.equal(
      parseWindowsWallpaper('    WallPaper    REG_SZ    C:\\Users\\Ada\\my wall.jpg\r\n'),
      'C:\\Users\\Ada\\my wall.jpg',
    );
    assert.equal(parseWindowsWallpaper('no match'), null);
    assert.equal(parseWindowsWallpaper(null), null);

    assert.equal(resolveWallpaperPath('file:///tmp/my%20wall.png'), '/tmp/my wall.png');
    assert.equal(resolveWallpaperPath('/tmp/plain.png'), '/tmp/plain.png');
    assert.equal(resolveWallpaperPath('file://not-a-valid-host/x'), null);
    assert.equal(resolveWallpaperPath(''), null);
    assert.equal(resolveWallpaperPath(null), null);
  });

  it('detects GNOME sessions and x11 overrides accurately', () => {
    assert.equal(isGnomeDesktop({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }), true);
    assert.equal(isGnomeDesktop({ DESKTOP_SESSION: 'gnome-wayland' }), true);
    assert.equal(isGnomeDesktop({ XDG_CURRENT_DESKTOP: 'KDE' }), false);
    assert.equal(isGnomeDesktop({}), false);

    assert.equal(isX11Override(['electron', '--ozone-platform=x11']), true);
    assert.equal(isX11Override(['electron', '--ozone-platform=wayland']), false);
  });

  it('centers Wayland windows inside workArea and only subtracts GNOME_TOP_BAR when needed', () => {
    const win = { x: 10, y: 20, width: 460, height: 460 };
    const full = { x: 100, y: 0, width: 1920, height: 1080 };
    const withBar = { x: 100, y: 40, width: 1920, height: 1040 };

    const x11 = computeWindowRect(win, { bounds: full, workArea: withBar }, {
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'x11' },
      argv: [],
    });
    assert.deepEqual({ x: x11.x, y: x11.y, known: x11.known }, { x: 10, y: 20, known: true });

    const ozoneX11 = computeWindowRect(win, { bounds: full, workArea: full }, {
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME' },
      argv: ['--ozone-platform=x11'],
    });
    assert.equal(ozoneX11.known, true);

    const waylandWorkArea = computeWindowRect(win, { bounds: full, workArea: withBar }, {
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME' },
      argv: [],
    });
    assert.deepEqual(
      { x: waylandWorkArea.x, y: waylandWorkArea.y, known: waylandWorkArea.known },
      { x: 100 + (1920 - 460) / 2, y: 40 + (1040 - 460) / 2, known: false },
    );

    const waylandGnomeFallback = computeWindowRect(win, { bounds: full, workArea: full }, {
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME' },
      argv: [],
    });
    assert.deepEqual(
      { x: waylandGnomeFallback.x, y: waylandGnomeFallback.y, known: waylandGnomeFallback.known },
      {
        x: 100 + (1920 - 460) / 2,
        y: GNOME_TOP_BAR + (1080 - GNOME_TOP_BAR - 460) / 2,
        known: false,
      },
    );

    const waylandOther = computeWindowRect(win, { bounds: full, workArea: full }, {
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'sway' },
      argv: [],
    });
    assert.equal(waylandOther.y, (1080 - 460) / 2);
  });
});

describe('electron mainHelpers and preload IPC contract', () => {
  it('computes 16:9 viewer bounds capped at 1080p and 80% of workArea', () => {
    assert.deepEqual(computeViewerBounds({ width: 3840, height: 2160 }), { width: 1920, height: 1080 });
    assert.deepEqual(computeViewerBounds({ width: 1920, height: 1080 }), { width: 1536, height: 864 });
    const narrow = computeViewerBounds({ width: 1000, height: 1200 });
    assert.equal(narrow.width, 800);
    assert.equal(narrow.height, 450);
  });

  it('builds dist file:// and dev server URLs with merged query parameters', () => {
    const distUrl = buildPageUrl({
      useDist: true,
      root: '/srv/globes',
      envQuery: 'stats=1&globe=water',
      query: { mode: 'desktop', globe: 'reef' },
    });
    assert.equal(distUrl, 'file:///srv/globes/dist/index.html?stats=1&globe=reef&mode=desktop');

    const devPlain = buildPageUrl({
      useDist: false,
      root: '/srv/globes',
      devUrl: 'http://localhost:5173/',
    });
    assert.equal(devPlain, 'http://localhost:5173/');
  });

  it('validates desktop globe allowlist strictly', () => {
    const allow = new Set(['water', 'koi', 'kelp', 'reef', 'foam']);
    assert.equal(isAllowedDesktopGlobe('reef', allow), true);
    assert.equal(isAllowedDesktopGlobe('unknown', allow), false);
    assert.equal(isAllowedDesktopGlobe('toString', allow), false);
    assert.equal(isAllowedDesktopGlobe(null, allow), false);
    assert.equal(isAllowedDesktopGlobe(['reef'], allow), false);
  });

  it('exposes globesHost in preload.cjs wired to matching ipcMain handlers', () => {
    const preloadSrc = fs.readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
    const mainSrc = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');

    let exposedName = null;
    let exposedApi = null;
    const invoked = [];
    const sandbox = {
      require(spec) {
        assert.equal(spec, 'electron');
        return {
          contextBridge: {
            exposeInMainWorld(name, api) {
              exposedName = name;
              exposedApi = api;
            },
          },
          ipcRenderer: {
            invoke(channel, ...args) {
              invoked.push([channel, ...args]);
              return Promise.resolve({ ok: true });
            },
          },
        };
      },
    };
    vm.runInNewContext(preloadSrc, sandbox, { filename: 'preload.cjs' });

    assert.equal(exposedName, 'globesHost');
    exposedApi.addToDesktop('reef');
    exposedApi.desktopScene();
    exposedApi.showDesktopMenu('koi');
    assert.deepEqual(invoked, [
      ['globes:add-to-desktop', 'reef'],
      ['globes:desktop-scene'],
      ['globes:desktop-menu', 'koi'],
    ]);

    const mainHandlers = [...mainSrc.matchAll(/ipcMain\.handle\('([^']+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(
      invoked.map(([channel]) => channel).sort(),
      mainHandlers,
    );
  });

  it('restricts navigation to expected file path or dev origin and wires guards in main.mjs', () => {
    const distBase = 'file:///srv/globes/dist/index.html?globe=water';
    assert.equal(isAllowedNavigation('file:///srv/globes/dist/index.html?globe=reef', distBase), true);
    assert.equal(isAllowedNavigation('file:///etc/passwd', distBase), false);
    assert.equal(isAllowedNavigation('https://example.com/', distBase), false);
    assert.equal(isAllowedNavigation('not a url', distBase), false);

    const devBase = 'http://localhost:5173/';
    assert.equal(isAllowedNavigation('http://localhost:5173/?mode=desktop&globe=foam', devBase), true);
    assert.equal(isAllowedNavigation('http://localhost:9999/', devBase), false);
    assert.equal(isAllowedNavigation('https://example.com/', devBase), false);

    const mainSrc = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
    assert.ok(mainSrc.includes("setWindowOpenHandler(() => ({ action: 'deny' }))"));
    assert.ok(mainSrc.includes("win.webContents.on('will-navigate'"));
  });
});
