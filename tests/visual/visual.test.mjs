// Visual & browser checks against the built ./dist bundle using @sparticuz/chromium.
// Run via: npm run build && npm run test:visual

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { launchChromium, outputDir, serveDist } from './browser.mjs';

const hasDist = fs.existsSync(path.resolve('dist/index.html'));

describe('visual browser checks (@sparticuz/chromium)', { skip: !hasDist && 'dist/ not built' }, () => {
  let server;
  let browser;
  let outDir;

  before(async () => {
    outDir = outputDir();
    server = await serveDist();
    browser = await launchChromium({ webgpu: true });
  });

  after(async () => {
    await browser?.close();
    await server?.close();
  });

  it('renders the initial splash screen, theme metadata, and Inter font without overflow', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      // Hold off WebGPU failure so we inspect the real initial loading splash deterministically.
      Object.defineProperty(navigator, 'gpu', {
        configurable: true,
        value: { requestAdapter: () => new Promise(() => {}) },
      });
    });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${server.url}/?globe=water`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);

    const meta = await page.evaluate(() => ({
      description: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
      colorScheme: document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') ?? '',
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '',
      hasSplash: Boolean(document.querySelector('.splash')),
      hasMark: Boolean(document.querySelector('.splash-mark')),
      hasBar: Boolean(document.querySelector('.splash-bar')),
      loadedFonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      bg: getComputedStyle(document.querySelector('.splash')).backgroundImage,
    }));

    assert.ok(meta.description.length > 10);
    assert.equal(meta.colorScheme, 'dark');
    assert.equal(meta.themeColor, '#01060d');
    assert.equal(meta.hasSplash, true);
    assert.equal(meta.hasMark, true);
    assert.equal(meta.hasBar, true);
    assert.equal(meta.overflowX, false);
    assert.ok(meta.bg.includes('radial-gradient'));
    assert.deepEqual(pageErrors, []);

    await page.screenshot({ path: path.join(outDir, 'splash-initial.png') });
    await context.close();
  });

  it('renders the no-WebGPU fallback cleanly on desktop (1280x720) and mobile (390x844)', async () => {
    for (const [label, viewport] of [
      ['desktop', { width: 1280, height: 720 }],
      ['mobile', { width: 390, height: 844 }],
    ]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
      });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${server.url}/?globe=water`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.splash.is-error', { timeout: 10000 });

      const info = await page.evaluate(() => ({
        text: document.querySelector('.splash')?.textContent?.trim() ?? '',
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        rect: document.querySelector('.splash')?.getBoundingClientRect().toJSON(),
        vw: window.innerWidth,
        vh: window.innerHeight,
      }));

      assert.match(info.text, /WebGPU is not available/i);
      assert.match(info.text, /Chromium/i);
      assert.equal(info.overflowX, false);
      assert.equal(Math.round(info.rect.width), info.vw);
      assert.equal(Math.round(info.rect.height), info.vh);
      assert.deepEqual(pageErrors, []);

      await page.screenshot({ path: path.join(outDir, `no-webgpu-${label}.png`) });
      await context.close();
    }
  });

  it('prevents cursor-ripple accumulation under prefers-reduced-motion and cleans up otherwise', async () => {
    // Verify reduced motion suppresses ripple creation.
    const reducedCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
    });
    const reducedPage = await reducedCtx.newPage();
    await reducedPage.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
    });
    await reducedPage.goto(`${server.url}/?globe=water`, { waitUntil: 'networkidle' });
    await reducedPage.waitForSelector('.cursor', { timeout: 10000 });
    await reducedPage.mouse.move(640, 360);
    await reducedPage.mouse.click(640, 360);
    await reducedPage.mouse.click(660, 360);
    await reducedPage.waitForTimeout(100);
    assert.equal(await reducedPage.locator('.cursor-ripple').count(), 0);
    await reducedCtx.close();

    // Verify normal motion creates a ripple and removes it after animation/fallback timer.
    const normalCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'no-preference',
    });
    const normalPage = await normalCtx.newPage();
    await normalPage.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
    });
    await normalPage.goto(`${server.url}/?globe=water`, { waitUntil: 'networkidle' });
    await normalPage.waitForSelector('.cursor', { timeout: 10000 });
    await normalPage.mouse.move(640, 360);
    await normalPage.mouse.down();
    await normalPage.waitForTimeout(80);
    assert.equal(await normalPage.locator('.cursor-ripple').count(), 1);
    const ringBox = await normalPage.locator('.cursor-ring').evaluate((el) => el.getBoundingClientRect().toJSON());
    assert.ok(Math.abs(ringBox.left - 640) < 2 && Math.abs(ringBox.top - 360) < 2, `ring stuck at (${ringBox.left}, ${ringBox.top})`);
    await normalPage.screenshot({ path: path.join(outDir, 'cursor-ripple.png') });
    await normalPage.mouse.up();
    await normalPage.waitForTimeout(1300);
    assert.equal(await normalPage.locator('.cursor-ripple').count(), 0);
    await normalCtx.close();
  });

  it('renders live WebGPU via SwiftShader offscreen readback (or native swapchain on >= 11 storage buffers)', async () => {
    const context = await browser.newContext({ viewport: { width: 320, height: 180 } });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    const consoleWarnings = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      else if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    });

    // @sparticuz/chromium 158 crashes on WebGPU canvas swapchain presentation ("A valid external Instance
    // reference no longer exists.") even for a blank clear pass, while offscreen GPUTexture rendering works.
    // Redirect only when the device exposes < 11 storage buffers (SwiftShader), leaving hardware GPUs direct.
    await page.addInitScript(() => {
      const state = { shimmed: false, device: null, format: 'rgba8unorm', tex: null, w: 0, h: 0, calls: 0, captured: false };
      const origCfg = GPUCanvasContext.prototype.configure;
      const origUncfg = GPUCanvasContext.prototype.unconfigure;
      GPUCanvasContext.prototype.configure = function (cfg) {
        if (cfg.device.limits.maxStorageBuffersPerShaderStage >= 11) {
          return origCfg.call(this, cfg);
        }
        state.shimmed = true;
        state.device = cfg.device;
        state.format = cfg.format;
        this.getConfiguration = () => cfg;
        this.getCurrentTexture = () => {
          const w = Math.max(1, this.canvas.width);
          const h = Math.max(1, this.canvas.height);
          if (!state.tex || state.w !== w || state.h !== h) {
            state.tex?.destroy();
            state.w = w;
            state.h = h;
            state.tex = state.device.createTexture({
              size: [w, h],
              format: state.format,
              usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING,
            });
          }
          state.calls++;
          if (state.calls === 2 && !state.captured) {
            state.captured = true;
            setTimeout(async () => {
              try {
                const bpr = Math.ceil((w * 4) / 256) * 256;
                const buf = state.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
                const enc = state.device.createCommandEncoder();
                enc.copyTextureToBuffer({ texture: state.tex }, { buffer: buf, bytesPerRow: bpr }, { width: w, height: h });
                state.device.queue.submit([enc.finish()]);
                await buf.mapAsync(GPUMapMode.READ);
                const raw = new Uint8Array(buf.getMappedRange());
                const out = new Uint8ClampedArray(w * h * 4);
                const isBGRA = state.format.startsWith('bgra');
                let minLum = 255;
                let maxLum = 0;
                const palette = new Set();
                let centerMin = 255;
                let centerMax = 0;
                for (let y = 0; y < h; y++) {
                  const srcOff = y * bpr;
                  const dstOff = y * w * 4;
                  for (let x = 0; x < w * 4; x += 4) {
                    const r = raw[srcOff + x + (isBGRA ? 2 : 0)];
                    const g = raw[srcOff + x + 1];
                    const b = raw[srcOff + x + (isBGRA ? 0 : 2)];
                    out[dstOff + x] = r;
                    out[dstOff + x + 1] = g;
                    out[dstOff + x + 2] = b;
                    out[dstOff + x + 3] = 255;
                    palette.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
                    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
                    if (lum < minLum) minLum = lum;
                    if (lum > maxLum) maxLum = lum;
                    if (x / 4 >= w * 0.3 && x / 4 < w * 0.7 && y >= h * 0.15 && y < h * 0.85) {
                      if (lum < centerMin) centerMin = lum;
                      if (lum > centerMax) centerMax = lum;
                    }
                  }
                }
                buf.unmap();
                buf.destroy();
                const c2 = document.createElement('canvas');
                c2.width = w;
                c2.height = h;
                c2.getContext('2d').putImageData(new ImageData(out, w, h), 0, 0);
                const centerSpan = centerMax - centerMin;
                window.__globesCapture = { w, h, minLum, maxLum, uniqueColors: palette.size, centerSpan, dataUrl: c2.toDataURL('image/png') };
              } catch (err) {
                window.__globesCapture = { error: err instanceof Error ? err.message : String(err) };
              }
            }, 0);
          }
          return state.tex;
        };
      };
      GPUCanvasContext.prototype.unconfigure = function () {
        if (!state.shimmed) return origUncfg.call(this);
      };
      const origRAF = window.requestAnimationFrame;
      window.requestAnimationFrame = (cb) => (state.captured ? 0 : origRAF.call(window, cb));
    });

    await page.goto(`${server.url}/?globe=water&res=16&iters=4&aa=1&settle=0.05&caustics=32&manual=1&precompile=visible&center=1`, { waitUntil: 'domcontentloaded' });
    const adapterStats = await page.evaluate(async () => {
      if (!navigator.gpu) return null;
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;
      return {
        maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
        maxSampledTexturesPerShaderStage: adapter.limits.maxSampledTexturesPerShaderStage,
      };
    });

    assert.ok(adapterStats, 'Expected navigator.gpu adapter under @sparticuz/chromium');
    assert.deepEqual(pageErrors, []);

    if (adapterStats.maxStorageBuffersPerShaderStage < 11) {
      // Wait via interval polling because the shim pauses requestAnimationFrame after frame 2.
      await page.waitForFunction(() => Boolean(window.__globesCapture), undefined, { polling: 500, timeout: 120000 });
      const cap = await page.evaluate(() => window.__globesCapture);
      assert.equal(cap.error, undefined, cap.error);
      assert.equal(cap.w, 320);
      assert.equal(cap.h, 180);
      fs.writeFileSync(path.join(outDir, 'webgpu-live.png'), Buffer.from(cap.dataUrl.split(',')[1], 'base64'));
      assert.ok(cap.maxLum - cap.minLum > 15, `expected non-uniform WebGPU output, got lum ${cap.minLum}..${cap.maxLum}`);
      assert.ok(cap.uniqueColors > 24, `expected detailed WebGPU output, got ${cap.uniqueColors} coarse colors`);
      assert.ok(cap.centerSpan > 80, `expected high-detail pixels in the centered globe region, got luma span ${cap.centerSpan.toFixed(1)}`);
      assert.ok(consoleWarnings.some((w) => w.includes('kelp simulation disabled')));
      assert.deepEqual(consoleErrors, []);
    } else {
      await page.waitForFunction(
        () => document.querySelector('.ui')?.dataset?.mode === 'gallery',
        undefined,
        { timeout: 60000 },
      );
      await page.screenshot({ path: path.join(outDir, 'webgpu-live.png') });
      assert.deepEqual(consoleErrors, []);
    }

    assert.deepEqual(pageErrors, []);
    await context.close();
  });
});
