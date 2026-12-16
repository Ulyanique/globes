import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('shared math and fish helpers', () => {
  it('mulberry32 is deterministic and stays in [0, 1)', async () => {
    await withVite(async (load) => {
      const { mulberry32 } = await load('/src/math/random.ts');
      const a = mulberry32(42);
      const b = mulberry32(42);
      const seqA = Array.from({ length: 16 }, () => a());
      const seqB = Array.from({ length: 16 }, () => b());
      assert.deepEqual(seqA, seqB);
      assert.ok(seqA.every((v) => v >= 0 && v < 1));
      const c = mulberry32(43);
      assert.notEqual(c(), seqA[0]);
    });
  });

  it('vec3 helpers preserve orthogonality, fallbacks, wrapping, and smoothstep', async () => {
    await withVite(async (load) => {
      const v = await load('/src/math/vec3.ts');
      const r = v.rotate([1, 0, 0], [0, 0, 1], Math.PI / 2);
      assert.ok(Math.abs(r[0]) < 1e-12 && Math.abs(r[1] - 1) < 1e-12 && Math.abs(r[2]) < 1e-12);
      assert.deepEqual(v.norm([0, 0, 0], [1, 0, 0]), [1, 0, 0]);
      assert.deepEqual(v.unit([0, 0, 0]), [0, 0, 0]);
      assert.ok(Math.abs(v.len(v.norm([3, 4, 0])) - 1) < 1e-12);
      assert.ok(Math.abs(v.wrap(3 * Math.PI) - Math.PI) < 1e-12 || Math.abs(v.wrap(3 * Math.PI) + Math.PI) < 1e-12);
      assert.equal(v.smooth01(-1), 0);
      assert.equal(v.smooth01(0.5), 0.5);
      assert.equal(v.smooth01(2), 1);
      assert.ok(Math.abs(v.approach(0, 10, 1, 1) - 10 * (1 - Math.exp(-1))) < 1e-12);
    });
  });

  it('clownShape evaluates finite profiles and interpolates Crown height bins', async () => {
    await withVite(async (load) => {
      const { clownProf, clownSection, Crown } = await load('/src/fish/clownShape.ts');
      assert.equal(clownProf(0, 0.2, 0.4, 0.1, 0.4), 0);
      assert.equal(clownProf(1, 0.2, 0.4, 0.1, 0.4), 0.1);
      const [hw, hh, zc] = clownSection(0.4);
      assert.ok(hw > 0 && hh > 0 && Number.isFinite(zc));

      const anemone = {
        foot: [0, -0.5, 0],
        tentacleCount: 2,
        nodeCount: 4,
        // 2 tentacles * 2 nodes * 4 floats; tip indices are k=1 and k=3.
        pos: new Float32Array([
          0, -0.5, 0, 1,
          0.01, -0.2, 0, 1,
          0, -0.5, 0, 1,
          0.45, -0.35, 0, 1,
        ]),
      };
      const crown = new Crown(anemone);
      assert.deepEqual(crown.foot, [0, -0.5, 0]);
      assert.ok(Math.abs(crown.height(0) - 0.3) < 1e-6);
      assert.ok(Math.abs(crown.height(0.48) - 0.15) < 1e-6);
    });
  });

  it('pose helpers build orthonormal frames and pack spine, fins, and bake box', async () => {
    await withVite(async (load) => {
      const { KOI_SPINE, KOI_TEXEL, KOI_TEX_WIDTH } = await load('/src/fish/koiWGSL.ts');
      const { dot, len } = await load('/src/math/vec3.ts');
      const { fishBoxAxes, spineFrameAt, writeBoxFromAxes, writePairedFins, writeSpineCore } = await load('/src/fish/pose.ts');

      const TL = 0.3;
      const LB = 0.24;
      const seg = TL / (KOI_SPINE - 1);
      const spine = Array.from({ length: KOI_SPINE }, (_, i) => [i * seg, 0, 0]);
      const lateral = Array.from({ length: KOI_SPINE }, (_, i) => i * 0.01);
      const frame = spineFrameAt(spine, [0, 1, 0], seg, seg * 3.5, [0, 1, 0]);
      assert.ok(Math.abs(frame.p[0] - seg * 3.5) < 1e-12);
      assert.ok(Math.abs(dot(frame.t, frame.u)) < 1e-12);
      assert.ok(Math.abs(len(frame.r) - 1) < 1e-12);

      const d = new Float32Array(KOI_TEX_WIDTH * 4);
      const root = writeSpineCore(d, 0, spine, lateral, [0, 1, 0], TL, LB, 0.5);
      assert.deepEqual(root, spine[6]);
      assert.equal(d[4 * KOI_TEXEL.root + 3], Math.fround(TL));
      assert.equal(d[4 * KOI_TEXEL.up + 3], Math.fround(LB));
      assert.ok(d[4 * KOI_TEXEL.bound + 3] > 0.5 * LB);

      writePairedFins(d, 0, root, LB, [
        { origin: [0.1, 0.02, 0.03], length: 0.2, span: [1, 0, 0], flex: 0.1, chord: [0, 1, 0], phase: 1.5 },
      ]);
      assert.equal(d[4 * KOI_TEXEL.fins + 3], Math.fround(0.2 * LB));
      assert.equal(d[4 * (KOI_TEXEL.fins + 1) + 3], Math.fround(0.1));
      assert.equal(d[4 * (KOI_TEXEL.fins + 2) + 3], Math.fround(1.5));

      // Collinear up triggers fallback orthogonalization cleanly.
      const axes = fishBoxAxes(spine, [1, 0, 0], [0, 1, 0]);
      assert.ok(Math.abs(dot(axes[0], axes[1])) < 1e-12);
      assert.ok(Math.abs(dot(axes[1], axes[2])) < 1e-12);
      writeBoxFromAxes(d, 0, axes, [-1, -2, -3], [1, 2, 3], [32, 16, 16]);
      assert.equal(d[4 * KOI_TEXEL.box + 3], Math.fround(6 / 16));
      assert.equal(d[4 * (KOI_TEXEL.box + 1) + 3], 1);
      assert.equal(d[4 * (KOI_TEXEL.box + 2) + 3], 2);
      assert.equal(d[4 * (KOI_TEXEL.box + 3) + 3], 3);
    });
  });
});
