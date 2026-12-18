import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

const saved = {
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  location: globalThis.location,
  sessionStorage: globalThis.sessionStorage,
  window: globalThis.window,
  setTimeout: globalThis.setTimeout,
};

afterEach(() => {
  if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator);
  if (saved.location === undefined) delete globalThis.location;
  else globalThis.location = saved.location;
  if (saved.sessionStorage === undefined) delete globalThis.sessionStorage;
  else globalThis.sessionStorage = saved.sessionStorage;
  if (saved.window === undefined) delete globalThis.window;
  else globalThis.window = saved.window;
  globalThis.setTimeout = saved.setTimeout;
});

function setNavigator(value) {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true });
}

describe('createDevice', () => {
  it('throws clear errors when WebGPU or adapter is unavailable', async () => {
    setNavigator({});
    globalThis.location = { search: '', reload() {} };
    await withVite(async (load) => {
      const { createDevice } = await load('/src/gpu/device.ts');
      await assert.rejects(() => createDevice(), /WebGPU is not available/);

      setNavigator({ gpu: undefined });
      await assert.rejects(() => createDevice(), /WebGPU is not available/);

      setNavigator({ gpu: { requestAdapter: async () => null } });
      await assert.rejects(() => createDevice(), /No WebGPU adapter/);
    });
  });

  it('recovers safely from corrupted sessionStorage and stops after 3 failures/min', async () => {
    const dispatched = [];
    let reloaded = 0;
    let stored = '{"not":"an-array"}';
    let triggerLost = null;

    globalThis.location = {
      search: '?rt=0',
      reload() {
        reloaded++;
      },
    };
    globalThis.sessionStorage = {
      getItem: () => stored,
      setItem: (_k, v) => {
        stored = v;
      },
    };
    globalThis.window = {
      dispatchEvent(ev) {
        dispatched.push(ev);
      },
    };
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms === 500) {
        fn(...args);
        return 0;
      }
      return saved.setTimeout(fn, ms, ...args);
    };

    const adapter = {
      features: new Set(),
      limits: {
        maxTextureDimension2D: 8192,
        maxBufferSize: 256,
        maxStorageBufferBindingSize: 256,
        maxStorageBuffersPerShaderStage: 8,
        maxSampledTexturesPerShaderStage: 16,
        maxComputeWorkgroupsPerDimension: 65535,
        maxComputeInvocationsPerWorkgroup: 256,
        maxComputeWorkgroupStorageSize: 16384,
      },
      async requestDevice() {
        return {
          features: new Set(),
          lost: new Promise((resolve) => {
            triggerLost = resolve;
          }),
        };
      },
    };
    setNavigator({ gpu: { requestAdapter: async () => adapter } });

    await withVite(async (load) => {
      const { createDevice } = await load('/src/gpu/device.ts');
      await createDevice();
      triggerLost({ reason: 'unknown', message: 'driver reset' });
      await new Promise((r) => setImmediate(r));

      assert.equal(dispatched.length, 1);
      assert.equal(dispatched[0].type, 'globes-device-lost');
      assert.equal(dispatched[0].detail.retrying, true);
      assert.equal(reloaded, 1);
      const parsed = JSON.parse(stored);
      assert.ok(Array.isArray(parsed) && parsed.length === 1);

      // With 3 recent failures stored, emit retrying: false and do not reload.
      const now = Date.now();
      stored = JSON.stringify([now - 1000, now - 2000, now - 3000]);
      await createDevice();
      triggerLost({ reason: 'unknown', message: 'persistent fault' });
      await new Promise((r) => setImmediate(r));

      assert.equal(dispatched.length, 2);
      assert.equal(dispatched[1].detail.retrying, false);
      assert.equal(reloaded, 1);
    });
  });

  it('expires stale recovery attempts and ignores intentionally destroyed devices', async () => {
    const dispatched = [];
    let reloads = 0;
    let stored = JSON.stringify([Date.now() - 120_000]);
    let resolveLost;
    globalThis.location = { search: '?rt=0', reload: () => reloads++ };
    globalThis.sessionStorage = { getItem: () => stored, setItem: (_key, value) => (stored = value) };
    globalThis.window = { dispatchEvent: (event) => dispatched.push(event) };
    globalThis.setTimeout = (fn, ms, ...args) => ms === 500 ? (fn(...args), 0) : saved.setTimeout(fn, ms, ...args);
    const adapter = {
      features: new Set(),
      limits: {
        maxTextureDimension2D: 8192, maxBufferSize: 256, maxStorageBufferBindingSize: 256,
        maxStorageBuffersPerShaderStage: 8, maxSampledTexturesPerShaderStage: 16,
        maxComputeWorkgroupsPerDimension: 65535, maxComputeInvocationsPerWorkgroup: 256,
        maxComputeWorkgroupStorageSize: 16384,
      },
      requestDevice: async () => ({ features: new Set(), lost: new Promise((resolve) => (resolveLost = resolve)) }),
    };
    setNavigator({ gpu: { requestAdapter: async () => adapter } });

    await withVite(async (load) => {
      const { createDevice } = await load('/src/gpu/device.ts');
      await createDevice();
      resolveLost({ reason: 'unknown', message: 'reset' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(dispatched.length, 1);
      assert.equal(dispatched[0].detail.retrying, true);
      assert.equal(JSON.parse(stored).length, 1);
      assert.equal(reloads, 1);

      await createDevice();
      resolveLost({ reason: 'destroyed', message: 'normal shutdown' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(dispatched.length, 1);
      assert.equal(reloads, 1);
    });
  });
});
