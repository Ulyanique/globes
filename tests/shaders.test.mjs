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

describe('WGSL shader generation', () => {
  it('generates balanced, clean WGSL for every globe variant', async () => {
    await withVite(async (load) => {
      const cfg = await load('/src/config.ts');
      const sh = await load('/src/render/shaders.ts');
      const foamLook = { colour: [1.6, 1.7, 4.8], bin: 0.0245, binN: 81, radius: 0.0196 };

      const env = sh.envWGSL(cfg.lightConfig);
      const ocean = sh.oceanWGSL();
      assertBalancedBraces(env, 'env');
      assertBalancedBraces(ocean, 'ocean');
      assert.ok(!/\bundefined\b|\bNaN\b/.test(env), 'env must not contain undefined or NaN');
      assert.ok(!/\bundefined\b|\bNaN\b/.test(ocean), 'ocean must not contain undefined or NaN');

      for (const desktop of [false, true]) {
        for (const rt of [false, true]) {
          for (const [name, args, expectFoam] of [
            ['main', [false, desktop, false, false, 1, false, rt, null], false],
            ['koi', [true, desktop, false, false, 1, false, rt, null], false],
            ['kelp', [false, desktop, true, false, 1, false, rt, null], false],
            ['reef', [false, desktop, false, true, 0.35, false, rt, null], false],
            ['reefAA', [false, desktop, false, true, 0.35, true, rt, null], false],
            ['foam', [false, desktop, false, false, 1, false, rt, foamLook], true],
          ]) {
            const label = `${name}_d${+desktop}_rt${+rt}`;
            const wgsl = sh.globeHelpersWGSL(cfg.globeConfig, cfg.lightConfig, ...args);
            assertBalancedBraces(wgsl, label);
            assert.ok(!/\bundefined\b|\bNaN\b/.test(wgsl), `${label} must not contain undefined or NaN`);
            assert.equal(wgsl.includes('fn globes_foamAt('), expectFoam, `${label} foam inclusion mismatch`);
            assert.equal(wgsl.includes('const GLOBES_DESKTOP: bool = true;'), desktop, `${label} desktop flag mismatch`);
            assert.ok(wgsl.includes('fn globes_splashAlong('), `${label} must include splash helpers`);
          }
        }
      }

      for (const rt of [false, true]) {
        for (const foam of [false, true]) {
          for (const oneGather of [false, true]) {
            const label = `shade_rt${+rt}_f${+foam}_g${+oneGather}`;
            const wgsl = sh.globeShadeWGSL(rt, foam, oneGather);
            assertBalancedBraces(wgsl, label);
            assert.ok(!/\bundefined\b|\bNaN\b/.test(wgsl), `${label} must not contain undefined or NaN`);
          }
        }
      }

      const { foodWGSL } = await load('/src/fish/foodWGSL.ts');
      const food = foodWGSL();
      assertBalancedBraces(food, 'food');
      assert.ok(!/\bundefined\b|\bNaN\b/.test(food), 'food must not contain undefined or NaN');
      assert.ok(food.includes('fn food_trace(') && food.includes('fn food_shade('));

      const { SPECK_WGSL } = await load('/src/ocean/specksWGSL.ts');
      assertBalancedBraces(SPECK_WGSL, 'specks');
      assert.ok(!/\bundefined\b|\bNaN\b/.test(SPECK_WGSL), 'specks must not contain undefined or NaN');
      assert.ok(SPECK_WGSL.includes('fn speck_light(') && SPECK_WGSL.includes('fn speck_splat('));

      const { clownWGSL, clownShadeWGSL } = await load('/src/fish/clownWGSL.ts');
      const { koiWGSL } = await load('/src/fish/koiWGSL.ts');
      const { reefRenderWGSL } = await load('/src/reef/reefWGSL.ts');
      const { kelpRenderWGSL } = await load('/src/kelp/kelpWGSL.ts');
      for (const [label, code, marker] of [
        ['clown', clownWGSL(), 'CLOWN_NOSE_SEC'],
        ['clownShade', clownShadeWGSL(), 'fn clown_scales('],
        ['koi', koiWGSL(), 'fn koi_prof('],
        ['reef', reefRenderWGSL(), 'fn reef_tissue('],
        ['kelp', kelpRenderWGSL(), 'KELP_GRID'],
      ]) {
        assertBalancedBraces(code, label);
        assert.ok(!/\bundefined\b|\bNaN\b/.test(code), `${label} must not contain undefined or NaN`);
        assert.ok(code.includes(marker), `${label} missing ${marker}`);
      }
    });
  });
});
