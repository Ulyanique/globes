// What lies behind a globe on the desktop: the wallpaper (GNOME on Linux, with macOS/Windows
// fallbacks) and where the globe's window sits on its monitor, so the glass can bend the right
// part of it.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { screen } from 'electron';

/** Fallback height of GNOME's top bar (logical pixels) when Wayland reports full bounds as workArea. */
const GNOME_TOP_BAR = 32;

function execTrim(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function gsetting(schema, key) {
  const out = execTrim('gsettings', ['get', schema, key]);
  return out === null ? null : out.replace(/^'|'$/g, '');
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
  if (!raw) return null;
  if (raw.startsWith('file://')) {
    try {
      return readBytes(fileURLToPath(raw));
    } catch {
      return null;
    }
  }
  return readBytes(raw);
}

function isGnomeDesktop() {
  const desktop = `${process.env.XDG_CURRENT_DESKTOP ?? ''} ${process.env.DESKTOP_SESSION ?? ''}`;
  return /gnome/i.test(desktop);
}

/** The current wallpaper: its file's bytes, how it is fitted to the screen, and the fill colour. */
function wallpaper() {
  if (process.platform === 'darwin') {
    const filePath = execTrim('osascript', ['-e', 'tell application "System Events" to get picture of current desktop']);
    return { bytes: readWallpaperPath(filePath), fit: 'zoom', color: '#000000' };
  }
  if (process.platform === 'win32') {
    const reg = execTrim('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper']);
    const match = reg?.match(/REG_SZ\s+(.+)$/m);
    return { bytes: readWallpaperPath(match?.[1]?.trim() ?? null), fit: 'zoom', color: '#000000' };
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

/**
 * The window's place on its monitor. Under X11 (and macOS/Windows) the window knows it. Under
 * Linux Wayland nobody tells a window where it is; centre it in display.workArea (falling back
 * to GNOME's top bar height only when workArea equals full bounds on a GNOME session).
 */
function windowRect(win) {
  const b = win.getContentBounds();
  const display = screen.getDisplayMatching(b);
  const m = display.bounds;
  if (process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland' && !app_isX11()) {
    const wa = display.workArea ?? m;
    const sameAsBounds = wa.x === m.x && wa.y === m.y && wa.width === m.width && wa.height === m.height;
    const area =
      sameAsBounds && isGnomeDesktop()
        ? { x: m.x, y: m.y + GNOME_TOP_BAR, width: m.width, height: m.height - GNOME_TOP_BAR }
        : wa;
    return {
      display,
      x: area.x + Math.round((area.width - b.width) / 2),
      y: area.y + Math.round((area.height - b.height) / 2),
      known: false,
    };
  }
  return { display, x: b.x, y: b.y, known: true };
}

function app_isX11() {
  return process.argv.some((a) => a === '--ozone-platform=x11');
}

/** Everything the desktop globe's page needs to draw what is behind it. */
export function desktopScene(win) {
  const r = windowRect(win);
  const m = r.display.bounds;
  const b = win.getContentBounds();
  return {
    wallpaper: wallpaper(),
    monitor: { width: m.width, height: m.height, scale: r.display.scaleFactor },
    window: { x: r.x - m.x, y: r.y - m.y, width: b.width, height: b.height, known: r.known },
  };
}
