import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

const hash16 = (wgsl) => createHash('sha256').update(wgsl).digest('hex').slice(0, 16);

const EXPECTED_WGSL_HASHES = {
  env: 'f064c4513e773cff',
  ocean: '889a082b2895e03c',
  main_d0_rt0: 'd2250201b25b4282',
  koi_d0_rt0: 'a6a1b5912655eec1',
  kelp_d0_rt0: 'deeae29811e7884f',
  reef_d0_rt0: 'aeb53f4f5f8233cf',
  reefAA_d0_rt0: 'c6100f2eb076359d',
  foam_d0_rt0: 'ef385ea382e60575',
  main_d0_rt1: '39074d8239b529e3',
  koi_d0_rt1: '3d8fe68f47bec9be',
  kelp_d0_rt1: '9752273e1dac0f02',
  reef_d0_rt1: '6be5f97665a123f2',
  reefAA_d0_rt1: 'a405587f4f9e072f',
  foam_d0_rt1: '150b69b28b5fe234',
  main_d1_rt0: '836d5a6ad7e07124',
  koi_d1_rt0: 'f4fcc501404b22e5',
  kelp_d1_rt0: 'c1954560d3555d56',
  reef_d1_rt0: '00828f2d2d5966fa',
  reefAA_d1_rt0: '773f618cae0d056e',
  foam_d1_rt0: '2c411809c91d659f',
  main_d1_rt1: '97f322e034b5a545',
  koi_d1_rt1: 'f2beceb8859ca0c9',
  kelp_d1_rt1: 'cf9053619dcbe5a0',
  reef_d1_rt1: '1ab6592f951f0623',
  reefAA_d1_rt1: 'a2022abe0b635dd4',
  foam_d1_rt1: 'b5209e78c5c06533',
  shade_rt0_f0_g0: 'f85d0be15ce05024',
  shade_rt0_f0_g1: '4b4d4839d6eb2701',
  shade_rt0_f1_g0: '88d5f295fc576d71',
  shade_rt0_f1_g1: '18ab364839ceff5c',
  shade_rt1_f0_g0: 'b849f95913eb04ab',
  shade_rt1_f0_g1: 'd54a232df4266127',
  shade_rt1_f1_g0: '00c8d07634f159ff',
  shade_rt1_f1_g1: '7e77014df61109ac',
  food: 'eac3d04e2edbe5d6',
  specks: '843210ca6bb88eac',
  clown: 'cd240e74f255daef',
  clownShade: 'fb9efc4d6a76ae1a',
  koi: '70a3f1fe2b391180',
  reef: '0f096b887f379a93',
  kelp: 'd2381a4f198d83be',
};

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
      assert.equal(hash16(env), EXPECTED_WGSL_HASHES.env, 'env WGSL hash mismatch');
      assert.equal(hash16(ocean), EXPECTED_WGSL_HASHES.ocean, 'ocean WGSL hash mismatch');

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
            assert.equal(hash16(wgsl), EXPECTED_WGSL_HASHES[label], `${label} WGSL hash mismatch`);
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
            assert.equal(hash16(wgsl), EXPECTED_WGSL_HASHES[label], `${label} WGSL hash mismatch`);
          }
        }
      }

      const { foodWGSL } = await load('/src/fish/foodWGSL.ts');
      const food = foodWGSL();
      assertBalancedBraces(food, 'food');
      assert.ok(!/\bundefined\b|\bNaN\b/.test(food), 'food must not contain undefined or NaN');
      assert.ok(food.includes('fn food_trace(') && food.includes('fn food_shade('));
      assert.equal(hash16(food), EXPECTED_WGSL_HASHES.food, 'food WGSL hash mismatch');

      const { SPECK_WGSL } = await load('/src/ocean/specksWGSL.ts');
      assertBalancedBraces(SPECK_WGSL, 'specks');
      assert.ok(!/\bundefined\b|\bNaN\b/.test(SPECK_WGSL), 'specks must not contain undefined or NaN');
      assert.ok(SPECK_WGSL.includes('fn speck_light(') && SPECK_WGSL.includes('fn speck_splat('));
      assert.equal(hash16(SPECK_WGSL), EXPECTED_WGSL_HASHES.specks, 'specks WGSL hash mismatch');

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
        assert.equal(hash16(code), EXPECTED_WGSL_HASHES[label], `${label} WGSL hash mismatch`);
      }

      const { kelpSharedWGSL } = await load('/src/kelp/kelpShared.ts');
      const { reefSharedWGSL } = await load('/src/reef/reefShared.ts');
      const { MENISCUS_WGSL, meniscusConstsWGSL } = await load('/src/render/meniscus.ts');
      const meniscusConsts = meniscusConstsWGSL(cfg.globeConfig);
      for (const [label, code, marker] of [
        ['kelpShared', kelpSharedWGSL(), 'struct KelpParams'],
        ['reefShared', reefSharedWGSL(), 'struct ReefParams'],
        ['meniscus', `${meniscusConsts}\n${MENISCUS_WGSL}`, 'fn globes_meniscus('],
      ]) {
        assertBalancedBraces(code, label);
        assert.ok(!/\bundefined\b|\bNaN\b/.test(code), `${label} must not contain undefined or NaN`);
        assert.ok(code.includes(marker), `${label} missing ${marker}`);
      }
      assert.ok(meniscusConsts.includes(`GLOBES_R_IN: f32 = ${cfg.globeConfig.innerRadius.toFixed(6)}`));
    });
  });
});
