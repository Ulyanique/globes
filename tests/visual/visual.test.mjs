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

  it('exercises real WebGPU via SwiftShader and handles adapter limit gracefully', async () => {
    const context = await browser.newContext({ viewport: { width: 800, height: 450 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${server.url}/?globe=water&res=24&iters=8&aa=1`, { waitUntil: 'domcontentloaded' });
    const adapterStats = await page.evaluate(async () => {
      if (!navigator.gpu) return null;
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;
      return {
        vendor: adapter.info?.vendor ?? '',
        architecture: adapter.info?.architecture ?? '',
        maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
      };
    });

    assert.ok(adapterStats, 'Expected navigator.gpu adapter under @sparticuz/chromium');
    assert.equal(pageErrors.length, 0);

    // Wait for either the live canvas (GPUs with >= 11 storage buffers) or graceful error splash (SwiftShader: 10).
    await page.waitForFunction(
      () => {
        const splash = document.querySelector('.splash');
        return !splash || splash.classList.contains('is-done') || splash.classList.contains('is-error');
      },
      { timeout: 60000 },
    );
    await page.waitForTimeout(400);

    const outcome = await page.evaluate(() => ({
      splashClass: document.querySelector('.splash')?.className ?? 'removed',
      splashText: document.querySelector('.splash')?.textContent?.trim() ?? '',
      canvas: (() => {
        const c = document.querySelector('canvas');
        return c ? { w: c.width, h: c.height } : null;
      })(),
    }));

    if (adapterStats.maxStorageBuffersPerShaderStage < 11) {
      assert.ok(outcome.splashClass.includes('is-error'));
      assert.match(outcome.splashText, /storage buffers/i);
      await page.screenshot({ path: path.join(outDir, 'webgpu-swiftshader-limit.png') });
    } else {
      assert.ok(outcome.splashClass === 'removed' || outcome.splashClass.includes('is-done'));
      assert.ok(outcome.canvas && outcome.canvas.w > 0 && outcome.canvas.h > 0);
      await page.screenshot({ path: path.join(outDir, 'webgpu-live.png') });
    }

    assert.deepEqual(pageErrors, []);
    await context.close();
  });
});
