// What lies behind a globe on the desktop: the wallpaper (GNOME on Linux, with macOS/Windows
// fallbacks) and where the globe's window sits on its monitor, so the glass can bend the right
// part of it.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { screen } from 'electron';
import {
  computeWindowRect,
  parseGsettingValue,
  parseWindowsWallpaper,
  resolveWallpaperPath,
} from './desktopHelpers.mjs';

function execTrim(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function gsetting(schema, key) {
  return parseGsettingValue(execTrim('gsettings', ['get', schema, key]));
}

function readBytes(filePath) {
  if (!filePath) return null;
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

function readWallpaperPath(raw) {
  return readBytes(resolveWallpaperPath(raw));
}

/** The current wallpaper: its file's bytes, how it is fitted to the screen, and the fill colour. */
function wallpaper() {
  if (process.platform === 'darwin') {
    const filePath = execTrim('osascript', ['-e', 'tell application "System Events" to get picture of current desktop']);
    return { bytes: readWallpaperPath(filePath), fit: 'zoom', color: '#000000' };
  }
  if (process.platform === 'win32') {
    const reg = execTrim('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper']);
    return { bytes: readWallpaperPath(parseWindowsWallpaper(reg)), fit: 'zoom', color: '#000000' };
  }
  const dark = gsetting('org.gnome.desktop.interface', 'color-scheme') === 'prefer-dark';
  const uri =
    (dark && gsetting('org.gnome.desktop.background', 'picture-uri-dark')) || gsetting('org.gnome.desktop.background', 'picture-uri');
  return {
    bytes: readWallpaperPath(uri),
    fit: gsetting('org.gnome.desktop.background', 'picture-options') ?? 'zoom',
    color: gsetting('org.gnome.desktop.background', 'primary-color') ?? '#000000',
  };
}

/** Everything the desktop globe's page needs to draw what is behind it. */
export function desktopScene(win) {
  const b = win.getContentBounds();
  const display = screen.getDisplayMatching(b);
  const r = computeWindowRect(b, display);
  const m = r.display.bounds;
  return {
    wallpaper: wallpaper(),
    monitor: { width: m.width, height: m.height, scale: r.display.scaleFactor },
    window: { x: r.x - m.x, y: r.y - m.y, width: b.width, height: b.height, known: r.known },
  };
}
