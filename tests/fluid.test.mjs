import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

function assertBalancedBraces(wgsl, label) {
  let depth = 0;
  for (const ch of wgsl) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert.ok(depth >= 0, `${label}: unmatched closing brace`);
  }
  assert.equal(depth, 0, `${label}: unmatched opening brace`);
}

describe('FluidSim extracted helpers', () => {
  it('blurWGSL generates valid WGSL with optional 3D storage texture binding', async () => {
    await withVite(async (load) => {
      const { blurWGSL, BLUR_RUN } = await load('/src/sim/fluid/blur.ts');
      assert.ok(BLUR_RUN > 0);
      for (const fmt of [null, 'r16float', 'rgba16float']) {
        const wgsl = blurWGSL(fmt);
        const label = `blur_${fmt ?? 'fieldOnly'}`;
        assertBalancedBraces(wgsl, label);
        assert.ok(!/\bundefined\b|\bNaN\b/.test(wgsl), `${label} must not contain undefined or NaN`);
        assert.equal(wgsl.includes('textureStore(dst,'), fmt !== null, `${label} textureStore flag mismatch`);
        if (fmt !== null) {
          assert.ok(wgsl.includes(`texture_storage_3d<${fmt}, write>`), `${label} missing storage format`);
        }
      }
    });
  });

  it('computeSeedPlan produces deterministic columns, bounded sand, and interior motes', async () => {
    await withVite(async (load) => {
      const { simConfig, globeConfig } = await load('/src/config.ts');
      const { computeSeedPlan, fillHeight, seedSubdivisions } = await load('/src/sim/fluid/seed.ts');

      const cfg = { ...simConfig, gridRes: 20, sandResolution: 24, motes: 48, particlesPerCell: 8 };
      const radius = globeConfig.innerRadius;
      const n = cfg.gridRes;
      const halfSize = (radius * n) / (n - 4);
      const h = (2 * halfSize) / n;
      const domain = { cfg, n, h, radius, halfSize, sandN: cfg.sandResolution, moteCount: cfg.motes };

      const flatA = computeSeedPlan(domain, 0.58, false);
      const flatB = computeSeedPlan(domain, 0.58, false);
      assert.equal(flatA.count, flatB.count);
      assert.deepEqual(flatA.columns, flatB.columns);
      assert.deepEqual(flatA.sand, flatB.sand);
      assert.deepEqual(flatA.motes, flatB.motes);

      const sub = seedSubdivisions(cfg.particlesPerCell);
      assert.equal(flatA.columns.length, 2 * (n * sub) ** 2);
      let running = 0;
      for (let i = 0; i < flatA.columns.length; i += 2) {
        assert.equal(flatA.columns[i], running);
        const runCount = flatA.columns[i + 1] >>> 16;
        running += runCount;
      }
      assert.equal(running, flatA.count);
      assert.ok(flatA.count > 0);

      for (const t of flatA.sand) {
        assert.ok(t >= 0 && t <= cfg.sandMaxThickness, `sand thickness out of range: ${t}`);
      }
      const level = -radius + fillHeight(radius, 0.58);
      for (let i = 0; i < cfg.motes; i++) {
        const x = flatA.motes[4 * i];
        const y = flatA.motes[4 * i + 1];
        const z = flatA.motes[4 * i + 2];
        const size = flatA.motes[4 * i + 3];
        assert.ok(Math.hypot(x, y, z) <= radius - 0.02 + 1e-5);
        assert.ok(y >= cfg.sandLevel + 0.02 - 1e-5 && y <= level - 0.02 + 1e-5);
        assert.ok(size >= 0.35 && size <= 1.75);
      }

      const rockPlan = computeSeedPlan(domain, 0.58, true);
      assert.notEqual(rockPlan.count, flatA.count);
      assert.ok(rockPlan.sand.every((t) => t >= 0 && t <= cfg.sandMaxThickness));
    });
  });

  it('writeSimParams packs normalized sun, feature gates, and layout offsets', async () => {
    await withVite(async (load) => {
      const { simConfig, lightConfig, globeConfig } = await load('/src/config.ts');
      const { PARAMS_SIZE, MAX_SPEED, SURFACE_ISO, writeSimParams } = await load('/src/sim/fluid/params.ts');

      const buf = new ArrayBuffer(PARAMS_SIZE);
      const pf = new Float32Array(buf);
      const pu = new Uint32Array(buf);
      const base = {
        cfg: simConfig,
        light: { ...lightConfig, sunDirection: [3, 4, 0] },
        n: 64,
        s: 65,
        faceCount: 65 ** 3,
        particleCount: 999,
        origin: [-1, -1, -1],
        h: 1 / 32,
        radius: globeConfig.innerRadius,
        outerRadius: globeConfig.outerRadius,
        renderN: 128,
        renderVoxel: 1 / 64,
        sandN: 128,
        causticN: 256,
        lightN: 64,
        moteN: 16,
        frameIndex: 7,
        time: 3.5,
        restLevel: 0.1,
        currents: null,
        creaturesActive: false,
        rock: false,
        clarity: 1.5,
        waterColour: [0.8, 1.0, 1.2],
        globeRotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        foaming: false,
        foamRate: 1.1,
        bubbleRate: 2.2,
        foamM: 32,
        splashing: true,
        splashBubbleRate: 0.6,
        splashSprayRate: 0.9,
      };

      writeSimParams(pf, pu, base, 1 / 60, [0, -24, 0], [0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1], 1, 0, 1 / 60, 0.002);
      assert.equal(pu[0], 64);
      assert.equal(pu[1], 65);
      assert.equal(pu[3], 999);
      assert.equal(pf[23], MAX_SPEED);
      assert.equal(pf[30], SURFACE_ISO);
      assert.ok(Math.abs(pf[56] - 0.6) < 1e-6 && Math.abs(pf[57] - 0.8) < 1e-6);
      assert.equal(pf[67], Math.fround(0.002));
      assert.equal(pf[68], 0);
      assert.equal(pf[76], 0);
      assert.equal(pf[78], 0);
      assert.ok(Math.abs(pf[92] - 1.2) < 1e-6 && Math.abs(pf[94] - 1.8) < 1e-6);
      assert.equal(pf[96], 0);
      assert.equal(pf[97], 0);
      assert.ok(Math.abs(pf[100] - 0.6) < 1e-6 && Math.abs(pf[101] - 0.9) < 1e-6);

      writeSimParams(pf, pu, { ...base, foaming: true, splashing: false, rock: true, currents: [0.1, 0.2, 0.3, 0.4] }, 1 / 60, [0, -24, 0], [0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1], 1);
      assert.equal(pf[68], 1);
      assert.equal(pf[76], 1);
      assert.equal(pf[78], 1);
      assert.ok(Math.abs(pf[96] - 1.1) < 1e-6 && Math.abs(pf[97] - 2.2) < 1e-6);
      assert.equal(pf[100], 0);
      assert.equal(pf[101], 0);
    });
  });

  it('GpuProfiler handles missing timestamp-query and destroys resources cleanly', async () => {
    const prevUsage = globalThis.GPUBufferUsage;
    globalThis.GPUBufferUsage = { QUERY_RESOLVE: 512, COPY_SRC: 4, MAP_READ: 1, COPY_DST: 8 };
    try {
      await withVite(async (load) => {
        const { GpuProfiler } = await load('/src/sim/fluid/profiler.ts');
        let destroyed = 0;
        const makeDestroyable = () => ({ destroy: () => { destroyed++; } });

        // Device without timestamp-query: no-op
        const noTs = new GpuProfiler({ features: new Set() });
        noTs.setProfiling(true);
        assert.equal(noTs.fine, false);

        // Device with timestamp-query: allocates, toggles fine, destroys on off
        const device = {
          features: new Set(['timestamp-query']),
          createQuerySet: () => makeDestroyable(),
          createBuffer: () => makeDestroyable(),
        };
        const profiler = new GpuProfiler(device);
        profiler.setProfiling(true);
        assert.equal(profiler.fine, false);
        profiler.setProfiling('fine');
        assert.equal(profiler.fine, true);

        const passes = [];
        const enc = {
          beginComputePass: (desc) => {
            passes.push(desc);
            return {};
          },
        };
        profiler.beginPass(enc, 'p2g');
        assert.equal(passes[0].timestampWrites.beginningOfPassWriteIndex, 0);
        assert.equal(passes[0].timestampWrites.endOfPassWriteIndex, 1);

        profiler.setProfiling(false);
        assert.equal(destroyed, 3);
        assert.equal(profiler.fine, false);
      });
    } finally {
      globalThis.GPUBufferUsage = prevUsage;
    }
  });
});
