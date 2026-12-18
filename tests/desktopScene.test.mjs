import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

const saved = {
  OffscreenCanvas: globalThis.OffscreenCanvas,
  createObjectURL: URL.createObjectURL,
  revokeObjectURL: URL.revokeObjectURL,
};

afterEach(() => {
  if (saved.OffscreenCanvas === undefined) delete globalThis.OffscreenCanvas;
  else globalThis.OffscreenCanvas = saved.OffscreenCanvas;
  URL.createObjectURL = saved.createObjectURL;
  URL.revokeObjectURL = saved.revokeObjectURL;
});

describe('desktopScene', () => {
  it('clamps crop to monitor bounds, manages blob URLs, and maps clip space to wallpaper', async () => {
    const created = [];
    const revoked = [];
    let urlCounter = 0;

    globalThis.OffscreenCanvas = class {
      constructor(width, height) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return {
          fillStyle: '',
          imageSmoothingQuality: '',
          fillRect() {},
          drawImage() {},
        };
      }
      transferToImageBitmap() {
        return { width: this.width, height: this.height, close() {} };
      }
      async convertToBlob() {
        return {};
      }
    };
    URL.createObjectURL = () => {
      const url = `blob:test/${++urlCounter}`;
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      revoked.push(url);
    };

    await withVite(async (load) => {
      const { loadDesk, DeskMapping, DESK_DEPTH } = await load('/src/desktop/desktopScene.ts');
      const THREE = await load('three/webgpu');

      const info = {
        wallpaper: { bytes: null, fit: 'zoom', color: '#112233' },
        monitor: { width: 1000, height: 800, scale: 1 },
        window: { x: 100, y: 50, width: 200, height: 200, known: true },
      };

      const desk = await loadDesk(info);
      // Margin is 1.6 * 200 = 320 on each side, clamped to [0, monitor].
      assert.deepEqual(desk.crop, { x: 0, y: 0, width: 620, height: 570 });

      // Calling url() twice revokes the first URL; revokeUrl() revokes the latest.
      const u1 = await desk.url();
      const u2 = await desk.url();
      assert.deepEqual(created, [u1, u2]);
      assert.deepEqual(revoked, [u1]);
      desk.revokeUrl();
      desk.revokeUrl();
      assert.deepEqual(revoked, [u1, u2]);

      const mapping = new DeskMapping(desk, DESK_DEPTH);
      const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
      camera.position.set(0, 0, 5);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();

      const center = new THREE.Vector3(0, 0, 0);
      mapping.update(camera, center);
      // Camera looks along -Z, so plane normal is (0, 0, -1) and d = -DESK_DEPTH.
      assert.ok(Math.abs(mapping.plane.x) < 1e-6);
      assert.ok(Math.abs(mapping.plane.y) < 1e-6);
      assert.ok(Math.abs(mapping.plane.z + 1) < 1e-6);
      assert.ok(Math.abs(mapping.plane.w + DESK_DEPTH) < 1e-6);

      // The globe center projects to the center of the window: (100+100)/620, (50+100)/570.
      const p = new THREE.Vector4(0, 0, 0, 1).applyMatrix4(mapping.toTexture);
      const u = p.x / p.w;
      const v = p.y / p.w;
      assert.ok(Math.abs(u - 200 / 620) < 1e-5, `expected u=${200 / 620}, got ${u}`);
      assert.ok(Math.abs(v - 150 / 570) < 1e-5, `expected v=${150 / 570}, got ${v}`);
    });
  });
});
