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

  it('createSimBuffers sizes affine buffers and staging slots correctly', async () => {
    const prevUsage = globalThis.GPUBufferUsage;
    globalThis.GPUBufferUsage = { STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, MAP_READ: 1 };
    try {
      await withVite(async (load) => {
        const { createSimBuffers, READBACK_SIZE } = await load('/src/sim/fluid/buffers.ts');
        const makeDevice = () => {
          const created = new Map();
          const uploads = [];
          return {
            created,
            uploads,
            createBuffer: (desc) => {
              created.set(desc.label, desc);
              return desc;
            },
            queue: { writeBuffer: (buf, _off, data) => uploads.push([buf.label, data.byteLength]) },
          };
        };
        const plan = { columns: new Uint32Array(4), count: 2, sand: new Float32Array(16), motes: new Float32Array(12) };
        const baseLayout = {
          capacity: 100,
          n: 16,
          faceCount: 17 ** 3,
          cellCount: 16 ** 3,
          renderN: 32,
          sandN: 4,
          causticN: 8,
          lightN: 4,
          moteN: 4,
          moteCount: 3,
          affineStrength: 0,
          particlesPerCell: 8,
          pressureTiles: 8,
        };

        const d0 = makeDevice();
        const r0 = createSimBuffers(d0, baseLayout, plan);
        assert.equal(r0.buffers.affine.size, 16);
        assert.equal(r0.buffers.affine2.size, 16);
        assert.equal(r0.staging.length, 3);
        assert.equal(r0.staging[0].buffer.size, READBACK_SIZE);
        assert.deepEqual(d0.uploads, [['motes', 48], ['sand thickness', 64]]);

        const d1 = makeDevice();
        const r1 = createSimBuffers(d1, { ...baseLayout, affineStrength: 0.5 }, plan);
        assert.equal(r1.buffers.affine.size, 100 * 48);
        assert.equal(r1.buffers.affine2.size, 100 * 48);
      });
    } finally {
      globalThis.GPUBufferUsage = prevUsage;
    }
  });

  it('readFluidDebugStats computes divergence, cell classes, and wall-band fraction', async () => {
    const prevUsage = globalThis.GPUBufferUsage;
    const prevMap = globalThis.GPUMapMode;
    globalThis.GPUBufferUsage = { MAP_READ: 1, COPY_DST: 8 };
    globalThis.GPUMapMode = { READ: 1 };
    try {
      await withVite(async (load) => {
        const { readFluidDebugStats } = await load('/src/sim/fluid/debug.ts');
        const n = 2, s = 3, F = s ** 3, C = n ** 3;
        const counts = new Uint32Array(C);
        const types = new Uint32Array(C);
        const vel = new Float32Array(3 * F);
        const fw = new Float32Array(3 * F);
        const pos = new Float32Array([0.1, 0.2, 0.0, 0.99, 0.0, 0.0]);
        counts[0] = 4; types[0] = 1; // interior cell (all weights = 1)
        counts[1] = 2; types[1] = 1; // cut cell (one face weight = 0.5)
        fw.fill(1);
        const fi = (i, j, k) => i + s * (j + s * k);
        fw[fi(2, 0, 0)] = 0.5;
        vel[fi(1, 0, 0)] = 2; // div(cell 0) = +2, div(cell 1) = -2

        const buffers = {
          cellCount: { data: counts.buffer },
          cellType: { data: types.buffer },
          velNew: { data: vel.buffer },
          faceW: { data: fw.buffer },
          pos: { data: pos.buffer },
        };
        const device = {
          createBuffer: () => {
            let copied = null;
            return {
              setCopied: (buf) => { copied = buf; },
              mapAsync: async () => {},
              getMappedRange: () => copied.data,
              unmap() {},
              destroy() {},
            };
          },
          createCommandEncoder: () => ({
            copyBufferToBuffer: (src, _so, dst) => dst.setCopied(src),
            finish: () => ({}),
          }),
          queue: { submit() {} },
        };

        const stats = await readFluidDebugStats({
          device, buffers, cur: 0, n, s, faceCount: F, cellCount: C,
          particleCount: 2, radius: 1, h: 0.1, lastSubsteps: 3, maxSpeed: 4.5,
        });
        assert.equal(stats.particles, 2);
        assert.equal(stats.fluidCells, 2);
        assert.equal(stats.interiorCells, 1);
        assert.equal(stats.interiorMeanCount, 4);
        assert.equal(stats.cutCells, 1);
        assert.equal(stats.cutMeanCount, 2);
        assert.equal(stats.maxCount, 4);
        assert.equal(stats.divRms, 2);
        assert.equal(stats.divMax, 2);
        assert.equal(stats.wallBandFraction, 0.5);
        assert.equal(stats.substeps, 3);
        assert.equal(stats.maxSpeed, 4.5);
      });
    } finally {
      globalThis.GPUBufferUsage = prevUsage;
      globalThis.GPUMapMode = prevMap;
    }
  });

  it('dispatch helpers compute grid dimensions, substeps, and relative rotations', async () => {
    await withVite(async (load) => {
      const {
        redBlackGroups,
        particleGroups,
        faceGroups,
        cellGroups,
        sandGroups,
        computeSubsteps,
        computeBackRotation,
      } = await load('/src/sim/fluid/dispatch.ts');

      assert.deepEqual(redBlackGroups(64), [4, 8, 16]);
      assert.deepEqual(particleGroups(0), [1, 0, 1]);
      assert.deepEqual(particleGroups(256 * 70000), [65535, 2, 1]);
      assert.deepEqual(faceGroups(65), [9, 9, 49]);
      assert.deepEqual(cellGroups(64), [8, 8, 16]);
      assert.deepEqual(sandGroups(64), [4, 4, 1]);

      const stepRes = computeSubsteps(0.016, 2, [0, 9.8, 0], {
        minSubsteps: 1,
        maxSubsteps: 4,
        stepReach: 0.01,
        maxSubstepDt: 0.02,
        minSubstepDt: 0.004,
      });
      assert.equal(stepRes.steps, 4);
      assert.equal(stepRes.sdt, 0.004);

      const id = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      const rot90 = [0, 1, 0, -1, 0, 0, 0, 0, 1];
      const out = new Float32Array(9);
      computeBackRotation(id, rot90, out);
      assert.deepEqual(Array.from(out), [0, -1, 0, 1, 0, 0, 0, 0, 1]);
    });
  });

  it('parseFluidReadback extracts maxSpeed, KoiSense probes/sand/centroid, and rtCount', async () => {
    await withVite(async (load) => {
      const { READBACK_RT, READBACK_SIZE } = await load('/src/sim/fluid/buffers.ts');
      const { PROBES } = await load('/src/sim/fluid/params.ts');
      const { parseFluidReadback } = await load('/src/sim/fluid/readback.ts');

      const buf = new ArrayBuffer(READBACK_SIZE);
      new Float32Array(buf, 0, 1)[0] = 9;
      const pr = new Float32Array(buf, 16, PROBES * 8);
      pr[0] = 1; pr[1] = 2; pr[2] = 3; pr[3] = 4; pr[4] = -0.5;
      const ca = new Int32Array(buf, 16 + PROBES * 32, 4);
      ca[0] = 256; ca[1] = -512; ca[2] = 128; ca[3] = 2;
      new Uint32Array(buf, READBACK_RT, 4)[2] = 42;

      const parsed = parseFluidReadback(buf, 1.25);
      assert.equal(parsed.maxSpeed, 3);
      assert.deepEqual(Array.from(parsed.sense.probes.slice(0, 4)), [1, 2, 3, 4]);
      assert.equal(parsed.sense.sand[0], -0.5);
      assert.deepEqual(parsed.sense.centroid, [0.5, -1, 0.25]);
      assert.equal(parsed.sense.time, 1.25);
      assert.equal(parsed.rtCount, 42);
    });
  });
});

describe('fluid frame and creatureKernels helpers', () => {
  it('computes consistent grid dimensions and returns empty kernel sets without optional subsystems', async () => {
    await withVite(async (load) => {
      const { computeFluidGridDims, runFluidSubsteps } = await load('/src/sim/fluid/frame.ts');
      const { kelpKernels, reefKernels, rtKernels } = await load('/src/sim/fluid/creatureKernels.ts');

      const dims = computeFluidGridDims(48, 2, 0.99);
      assert.equal(dims.n, 48);
      assert.equal(dims.s, 49);
      assert.equal(dims.cellCount, 48 ** 3);
      assert.equal(dims.faceCount, 49 ** 3);
      assert.equal(dims.renderN, 96);
      assert.ok(Math.abs(dims.renderVoxel * 2 - dims.h) < 1e-12);

      const emptyCtx = { kelp: null, reef: null, rt: null };
      assert.deepEqual(kelpKernels(emptyCtx), []);
      assert.deepEqual(reefKernels(emptyCtx), []);
      assert.deepEqual(rtKernels(emptyCtx, {}), []);

      let submitted = 0;
      let writes = 0;
      const noop = () => {};
      const enc = {
        clearBuffer: noop,
        copyBufferToBuffer: noop,
        beginComputePass: () => ({ setPipeline: noop, setBindGroup: noop, dispatchWorkgroups: noop, end: noop }),
        finish: () => ({}),
      };
      const pass = () => ({ end: noop });
      const buf = (size = 16) => ({ size });
      const out = runFluidSubsteps({
        device: { createCommandEncoder: () => enc, queue: { submit: () => { submitted++; } } },
        buffers: { accum: buf(), cellCount: buf(), stats: buf() },
        back: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
        steps: 2,
        sdt: 0.004,
        dt: 0.008,
        speed: 0,
        prevDt: 0,
        cur: 0,
        sorted: false,
        drift: 0,
        sandSubsteps: 1,
        pressureIterations: 1,
        particleShift: 0,
        time: 0,
        frameIndex: 1,
        koiVisible: false,
        hasClownPose: false,
        foaming: false,
        splashing: false,
        devSkip: [],
        whitewater: { encode: noop, encodeTail: noop, record: noop },
        splash: { encode: noop, encodeTail: noop, record: noop },
        kelp: null,
        reef: null,
        rt: null,
        writeParams: () => { writes++; },
        context: () => ({
          profiler: { fine: false, beginPass: () => pass(), encode: noop },
          run: noop,
          cur: 0,
          sorted: false,
          n: 4,
          s: 5,
          sandN: 4,
          moteN: 4,
          moteCount: 16,
          particleCount: 16,
          h: 0.5,
          buffers: {
            sandSum: buf(),
            rockTop: buf(64),
            rockPrev: buf(64),
            pressureTiles: buf(),
            centroidAcc: buf(),
            moteCount: buf(),
          },
          sandTexture: { width: 4, height: 4 },
        }),
        encodeReadback: noop,
      });
      assert.equal(writes, 2);
      assert.equal(submitted, 2);
      assert.equal(out.prevDt, 0.004);
    });
  });

  it('encodes container build/restart passes and packs RT acceleration instances', async () => {
    await withVite(async (load) => {
      const { encodeContainerBuild, encodeRestartBuffers } = await load('/src/sim/fluid/container.ts');
      const { INSTANCE_BYTES, RT_FEATURE, hasRayTracing, packInstance } = await load('/src/rt/rt.ts');

      const events = [];
      const buf = (name, size = 16) => ({ name, size });
      const buffers = {
        rockTop: buf('rockTop', 128),
        rockPrev: buf('rockPrev', 128),
        vel: buf('vel'),
        affine: buf('affine'),
        psi: buf('psi'),
        causticPrev: buf('causticPrev'),
        lightPrev: buf('lightPrev'),
      };
      const enc = {
        clearBuffer: (b) => events.push(`clear:${b.name}`),
        copyBufferToBuffer: (src, _so, dst, _do, sz) => events.push(`copy:${src.name}->${dst.name}:${sz}`),
        beginComputePass: () => ({ end: () => events.push('end') }),
      };
      const run = (_p, name) => events.push(`run:${name}`);

      encodeContainerBuild(enc, buffers, 8, 9, 8, run);
      assert.deepEqual(events, [
        'run:rockBed',
        'end',
        'copy:rockTop->rockPrev:128',
        'run:sandSurface',
        'run:sandExtend',
        'run:solidFaces',
        'run:initCells',
        'end',
      ]);

      events.length = 0;
      encodeRestartBuffers(enc, buffers, 8, 9, 8, () => events.push('clearEffects'), () => events.push('density'), run);
      assert.deepEqual(events.slice(0, 6), [
        'clear:vel',
        'clear:affine',
        'clear:psi',
        'clear:causticPrev',
        'clear:lightPrev',
        'clearEffects',
      ]);
      assert.equal(events[events.length - 1], 'density');

      assert.equal(hasRayTracing({ features: new Set([RT_FEATURE]) }), true);
      assert.equal(hasRayTracing({ features: new Set() }), false);
      const out = new ArrayBuffer(INSTANCE_BYTES * 2);
      packInstance(out, 1, 7, 0x123456, 0xab);
      const f = new Float32Array(out, INSTANCE_BYTES, 12);
      const u = new Uint32Array(out, INSTANCE_BYTES + 48, 4);
      assert.deepEqual(Array.from(f), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
      assert.equal(u[0], 7);
      assert.equal(u[1], ((0xab << 24) | 0x123456) >>> 0);
      assert.equal(u[2], 0);
      assert.equal(u[3], 0);
    });
  });

  it('caps kelp_build/reef_build per-entry storage bindings and skips kelp below 11 storage buffers', async () => {
    await withVite(async (load) => {
      const { kelpKernels, reefKernels } = await load('/src/sim/fluid/creatureKernels.ts');
      const view = () => ({});
      const baseCtx = (limit) => ({
        device: { limits: { maxStorageBuffersPerShaderStage: limit } },
        buffers: { velTmp: {}, field: {} },
        sandTexture: { createView: view },
        sandSampler: {},
        kelp: {
          paramsBuffer: {},
          buffers: { pos: {}, vel: {}, side: {}, pred: {}, info: {}, link: {}, chain: {}, aux: {}, aux2: {}, prim: {}, box: {}, cellCount: {}, cellFill: {}, cellRange: {}, refTotal: {}, shadeAcc: {} },
          primTexture: { createView: view },
          cellTexture: { createView: view },
          refTexture: { createView: view },
          shadeTexture: { createView: view },
        },
        reef: {
          paramsBuffer: {},
          buffers: { pos: {}, vel: {}, pred: {}, info: {}, rest: {}, tent: {}, look: {}, prim: {}, vert: {}, box: {}, cellCount: {}, cellFill: {}, cellRange: {}, refTotal: {}, shadeAcc: {}, fish: {}, flow: {}, coral: {}, coralInfo: {} },
          primTexture: { createView: view },
          cellTexture: { createView: view },
          refTexture: { createView: view },
          shadeTexture: { createView: view },
        },
      });

      const warnings = [];
      const origWarn = console.warn;
      console.warn = (msg) => warnings.push(String(msg));
      try {
        assert.deepEqual(kelpKernels(baseCtx(10)), []);
      } finally {
        console.warn = origWarn;
      }
      assert.ok(warnings.some((w) => w.includes('kelp simulation disabled')));

      const kelpDefs = kelpKernels(baseCtx(11));
      assert.equal(kelpDefs.length, 7);
      const kelpBuild = kelpDefs.filter(([name]) => !['kelpPredict', 'kelpStipes', 'kelpBlades'].includes(name));
      assert.equal(kelpBuild.length, 4);
      for (const [, , , , , bindings] of kelpBuild) {
        assert.ok(Array.isArray(bindings));
        assert.ok(bindings.filter((n) => n >= 1 && n <= 13).length <= 10);
      }

      const reefDefs = reefKernels(baseCtx(10));
      assert.equal(reefDefs.length, 7);
      const reefBuild = reefDefs.filter(([name]) => !['reefPredict', 'reefTentacles'].includes(name));
      assert.equal(reefBuild.length, 5);
      for (const [, , , , , bindings] of reefBuild) {
        assert.ok(Array.isArray(bindings));
        assert.ok(bindings.filter((n) => (n >= 1 && n <= 11) || n === 13 || n === 18 || n === 19).length <= 10);
      }
    });
  });
});
