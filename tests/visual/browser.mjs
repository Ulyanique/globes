// Shared headless Chromium launcher (using @sparticuz/chromium + bundled AL2023 libs)
// and a lightweight static HTTP server for ./dist.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import chromium, { inflate, setupLambdaEnvironment } from '@sparticuz/chromium';
import { chromium as pw } from 'playwright-core';

const require = createRequire(import.meta.url);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
};

let cachedExecPath = null;

/**
 * Ensures the @sparticuz/chromium binary AND its bundled AL2023 shared libraries are extracted.
 * Outside Amazon Linux 2023, executablePath() skips al2023.tar.br, which leaves libnspr4.so etc.
 * missing on slim Debian/Ubuntu containers; inflating it manually makes the binary self-contained.
 */
async function ensureChromiumReady() {
  if (cachedExecPath) return cachedExecPath;
  const execPath = await chromium.executablePath();
  const binDir = path.join(path.dirname(require.resolve('@sparticuz/chromium')), '..', 'bin');
  const al2023Tar = path.join(binDir, 'al2023.tar.br');
  const libDir = path.join(os.tmpdir(), 'al2023', 'lib');
  if (fs.existsSync(al2023Tar) && !fs.existsSync(path.join(libDir, 'libnspr4.so'))) {
    await inflate(al2023Tar);
  }
  if (fs.existsSync(libDir)) {
    setupLambdaEnvironment(libDir);
  }
  cachedExecPath = execPath;
  return execPath;
}

export async function launchChromium({ webgpu = true } = {}) {
  const executablePath = await ensureChromiumReady();
  const baseArgs = chromium.args.filter((a) => !a.startsWith('--headless='));
  const args = webgpu ? [...baseArgs, '--enable-unsafe-webgpu'] : baseArgs;
  const icdPath = path.join(os.tmpdir(), 'vk_swiftshader_icd.json');
  const env = fs.existsSync(icdPath) ? { ...process.env, VK_ICD_FILENAMES: icdPath } : process.env;
  return pw.launch({ executablePath, args, headless: true, env });
}

export function serveDist(distDir = path.resolve('dist')) {
  const root = path.resolve(distDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url ?? '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const target = path.resolve(root, rel);
      if (!target.startsWith(root + path.sep) && target !== root) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(target, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] ?? 'application/octet-stream' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

export function outputDir() {
  const dir = path.resolve(process.env.GLOBES_VISUAL_DIR ?? 'tests/visual/output');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
