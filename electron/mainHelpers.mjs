// Pure URL, window sizing, and allowlist helpers for electron/main.mjs.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Computes the initial 16:9 viewer window size fitted to 80% of the primary workArea (max 1080p). */
export function computeViewerBounds(area) {
  const height = Math.round(Math.min(1080, area.height * 0.8, (area.width * 0.8 * 9) / 16));
  return { width: Math.round((height * 16) / 9), height };
}

/** Builds the app or desktop page URL with GLOBES_QUERY merged beneath explicit query parameters. */
export function buildPageUrl({ useDist, root, devUrl = '', envQuery = '', query = {} }) {
  const params = new URLSearchParams(envQuery);
  for (const [k, v] of Object.entries(query)) params.set(k, v);
  const search = params.size ? `?${params}` : '';
  const base = useDist ? pathToFileURL(path.join(root, 'dist', 'index.html')).href : devUrl;
  return base + search;
}

/** Returns true only when globe is a string present in the allowlist Set. */
export function isAllowedDesktopGlobe(globe, allowlist) {
  return typeof globe === 'string' && allowlist.has(globe);
}

/** Returns true only when targetUrl stays on the same file path (dist) or origin (dev server). */
export function isAllowedNavigation(targetUrl, expectedUrl) {
  try {
    const target = new URL(targetUrl);
    const expected = new URL(expectedUrl);
    if (expected.protocol === 'file:') {
      return target.protocol === 'file:' && target.pathname === expected.pathname;
    }
    return target.origin === expected.origin;
  } catch {
    return false;
  }
}
