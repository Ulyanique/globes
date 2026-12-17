// Pure wallpaper parsing and Wayland/workArea window-placement helpers for electron/desktop.mjs.

import { fileURLToPath } from 'node:url';

/** Fallback height of GNOME's top bar (logical pixels) when Wayland reports full bounds as workArea. */
export const GNOME_TOP_BAR = 32;

export function parseGsettingValue(raw) {
  return raw === null || raw === undefined ? null : raw.replace(/^'|'$/g, '');
}

export function parseWindowsWallpaper(regOutput) {
  const match = regOutput?.match(/REG_SZ\s+(.+)$/m);
  return match?.[1]?.trim() ?? null;
}

export function resolveWallpaperPath(raw) {
  if (!raw) return null;
  if (raw.startsWith('file://')) {
    try {
      return fileURLToPath(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

export function isGnomeDesktop(env = process.env) {
  const desktop = `${env.XDG_CURRENT_DESKTOP ?? ''} ${env.DESKTOP_SESSION ?? ''}`;
  return /gnome/i.test(desktop);
}

export function isX11Override(argv = process.argv) {
  return argv.some((a) => a === '--ozone-platform=x11');
}

/**
 * Computes the window's place on its monitor. Under X11 (and macOS/Windows) the window knows it.
 * Under Linux Wayland nobody tells a window where it is; centre it in display.workArea (falling
 * back to GNOME's top bar height only when workArea equals full bounds on a GNOME session).
 */
export function computeWindowRect(
  bounds,
  display,
  { platform = process.platform, env = process.env, argv = process.argv } = {},
) {
  const m = display.bounds;
  if (platform === 'linux' && env.XDG_SESSION_TYPE === 'wayland' && !isX11Override(argv)) {
    const wa = display.workArea ?? m;
    const sameAsBounds = wa.x === m.x && wa.y === m.y && wa.width === m.width && wa.height === m.height;
    const area =
      sameAsBounds && isGnomeDesktop(env)
        ? { x: m.x, y: m.y + GNOME_TOP_BAR, width: m.width, height: m.height - GNOME_TOP_BAR }
        : wa;
    return {
      display,
      x: area.x + Math.round((area.width - bounds.width) / 2),
      y: area.y + Math.round((area.height - bounds.height) / 2),
      known: false,
    };
  }
  return { display, x: bounds.x, y: bounds.y, known: true };
}
