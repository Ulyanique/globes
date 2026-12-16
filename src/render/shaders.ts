// WGSL for the studio environment and the globe (glass + water) shading.
// These are injected into three.js materials through TSL's wgsl()/wgslFn().

import type { GlobeConfig, LightConfig } from '../config';
import { koiWGSL } from '../fish/koiWGSL';
import { clownShadeWGSL, clownWGSL } from '../fish/clownWGSL';
import { foodWGSL } from '../fish/FishFood';
import { kelpRenderWGSL } from '../kelp/kelpWGSL';
import { reefRenderWGSL } from '../reef/reefWGSL';
import { rtTraceWGSL } from '../rt/rtWGSL';
import { TLAS_PARAM } from '../rt/rt';
import { envWGSL, f, normalised, sunInWater, v3 } from './wgsl/env';
import { OCEAN_SUN, oceanWGSL } from './wgsl/ocean';
import { FOAM_PARAMS, foamWGSL, type FoamLook } from './wgsl/foam';
import { splashWGSL } from './wgsl/splash';
import { opticsWGSL } from './wgsl/optics';
import { sandWGSL } from './wgsl/sand';
import { waterLightWGSL } from './wgsl/water';
import { fishLookWGSL, fishNearWGSL, fishTraceWGSL } from './wgsl/fish';

export { envWGSL, sunInWater, OCEAN_SUN, oceanWGSL, type FoamLook };

// The water march on the ray tracing hardware (src/rt/rtWGSL.ts: rt_march), in place of
// globes_trace's loop through every step of the way.
const RT_MARCH = /* wgsl */ `    // (The same march, its samples taken only where the hardware finds there may be anything:
    // src/rt.)
    let marched = rt_march(tlas, p, dir, tStop, inWater, iso, stepLen, probe, vol, densTex, densSamp, sandTex, sandSamp, 3.0 * lit.z * pathLen, 3.0 * lit.z);
    event = marched.event;
    t = marched.t;
    tPrev = marched.tPrev;
    if (GLOBES_EDGES) {
      if (marched.edge) { globesEdge |= 4u; }
      nearBed = marched.nearBed;
    }`;

/** Constants and helpers for the globe shader. */
/** withKoi: the koi pass's variant (traces the fish); the main pass leaves it out entirely, so
 *  the fish's (large) code costs nothing where it is not on screen. */
/** desktop: the globe on the desktop, which bends what is behind it (the wallpaper) instead of
 *  standing in the studio. */
/** withKelp: the kelp globe's variant (traces the kelp forest). */
/** withReef: the reef globe's variant (traces the anemone; shades the rock and coral sand). The
 *  kelp's and the reef's variants trace one ray a pixel and mark the pixels near an edge
 *  (GLOBES_EDGES) for a second pass that redraws them with a ray per sample. */
/** clarity: the water's absorption times this (the reef's water is clearer). */
/** withClown: the reef's second pass, which traces its clownfish too (its first pass only notes
 *  the pixels near them, as the plain pass does the koi's). */
/** rt: the device has hardware ray tracing (src/rt): the water march finds with it where along
 *  the way it may meet the water's surface or the bed, and takes its steps only there (else
 *  every step). */
/** foam: the sea foam globe's variant (its water froths, and it holds bubbles and foam): its
 *  water's colour (catalog.ts waterColour). */
export function globeHelpersWGSL(globe: GlobeConfig, light: LightConfig, withKoi: boolean, desktop = false, withKelp = false, withReef = false, clarity = 1, withClown = false, rt = false, foam: FoamLook | null = null): string {
  return /* wgsl */ `
const GLOBES_SUN_DIR_WATER: vec3f = ${v3(sunInWater(normalised(light.sunDirection)))};
const GLOBES_SAND_AMBIENT_WATER: vec3f = ${foam ? 'vec3f(0.07, 0.16, 0.12)' : 'vec3f(0.10, 0.19, 0.22)'};
const GLOBES_SAND_AMBIENT_AIR: vec3f = vec3f(0.32, 0.32, 0.36);
const GLOBES_R_OUT: f32 = ${f(globe.outerRadius)};
const GLOBES_R_IN: f32 = ${f(globe.innerRadius)};
const GLOBES_KOI: bool = ${withKoi};
const GLOBES_KELP: bool = ${withKelp};
const GLOBES_REEF: bool = ${withReef};
const GLOBES_CLOWN: bool = ${withClown};
const GLOBES_EDGES: bool = ${withKelp || withReef};
const GLOBES_FOAM: bool = ${foam !== null};
// Flakes of fish food (the koi's and the reef's globes; none in the kelp's).
const GLOBES_FOOD: bool = ${!withKelp};
const GLOBES_DESKTOP: bool = ${desktop};
const GLOBES_CAP_LEN: f32 = ${f(globe.capillaryLength)};
const GLOBES_CONTACT: f32 = ${f(globe.contactAngle)};
const GLOBES_IOR_GLASS: f32 = 1.5;
const GLOBES_IOR_WATER: f32 = 1.333;
const GLOBES_GLASS_ABS: vec3f = vec3f(0.30, 0.10, 0.12);
const GLOBES_WATER_EXT: vec3f = ${v3(light.waterAbsorption.map((a, i) => a * clarity * (foam?.colour[i] ?? 1)))};
// The light the water sends back of what it scatters (its glow), and the deep it shows in the
// surface from below: blue, or the sea foam globe's green.
const GLOBES_WATER_GLOW: vec3f = ${foam ? 'vec3f(0.006, 0.050, 0.040)' : 'vec3f(0.010, 0.060, 0.150)'};
const GLOBES_WATER_DEEP: vec3f = ${foam ? 'vec3f(0.006, 0.042, 0.036)' : 'vec3f(0.01, 0.05, 0.11)'};

${opticsWGSL()}
${sandWGSL()}
// ---- koi -----------------------------------------------------------------------------
${koiWGSL()}

// ---- clownfish (the reef's) ------------------------------------------------------------
${clownWGSL()}
${clownShadeWGSL()}

// ---- fish food ---------------------------------------------------------------------
${foodWGSL()}

${fishLookWGSL()}
${waterLightWGSL()}
${splashWGSL()}

${fishTraceWGSL()}
// ---- kelp ------------------------------------------------------------------------------
${kelpRenderWGSL()}

// ---- reef ------------------------------------------------------------------------------
${reefRenderWGSL()}${rt ? `\n${rtTraceWGSL()}` : ''}

${fishNearWGSL()}
${foam ? foamWGSL(foam) : ''}
// Traces one camera ray through the glass and the water, in the globe's translating frame
// (origin at the centre). Returns linear HDR radiance.
// Set by a trace: the light it gathered off the water (shafts, motes; added once per pixel),
// and whether it ended squarely on a kelp blade, well inside its outline (or on the reef's
// anemone, well clear of its edges).
var<private> globesGathered: vec3f;
var<private> globesKelpSolid: bool;
// (Kelp globe, one ray per pixel) whether that ray passed close to an edge (the glass's rim, the
// water's surface, the sand, the edge of a blade or a stipe): the pixel's other rays could see
// something else there, so it is drawn again with four (its MSAA samples: kelpAA pass).
var<private> globesEdge: u32;
// (Main pass) whether the ray came near the koi (the koi pass draws its sample again).
var<private> globesKoiNear: bool;

// gather: whether this ray gathers the light scattered off the water (shafts, motes: smooth,
// so one ray of a pixel's four gathers it for all of them).
fn globes_trace(ro: vec3f, rd: vec3f, rot: mat3x3f, vol: vec4f, prm: vec4f, densTex: texture_3d<f32>, densSamp: sampler, sandTex: texture_2d<f32>, sandSamp: sampler, causticTex: texture_2d<f32>, causticSamp: sampler, poseTex: texture_2d<f32>, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, moteTex: texture_3d<f32>, fieldTex: texture_3d<f32>, fieldSamp: sampler, gather: f32, bgTex: texture_2d<f32>, bgSamp: sampler, kelpCellTex: texture_3d<f32>, kelpRefTex: texture_2d<f32>, kelpPrimTex: texture_2d<f32>, splashTex: texture_3d<f32>, dropTex: texture_2d<f32>${rt ? ', tlas: acceleration_structure' : ''}${foam ? FOAM_PARAMS : ''}) -> vec3f {
  let iso = prm.x;
  let stepLen = prm.y;
  let normalEps = prm.z;
  let probe = prm.w;
  let hitO = globes_sphere(ro, rd, GLOBES_R_OUT);
  if (hitO.x <= 0.0) {
    // (Kelp globe: just past the rim, the pixel's other rays may meet the glass.)
    if (GLOBES_EDGES) {
      let b = dot(ro, rd);
      if (sqrt(max(dot(ro, ro) - b * b, 0.0)) - GLOBES_R_OUT < 3.0 * lit.z * abs(b)) { globesEdge |= 1u; }
    }
    return globes_bg(bgTex, bgSamp, ro, rd);
  }

  var col = vec3f(0.0);
  var thr = vec3f(1.0);

  // Outer glass surface.
  var p = ro + rd * hitO.x;
  let nO = normalize(p);
  if (GLOBES_EDGES && -dot(rd, nO) < 0.3) { globesEdge |= 1u; } // (towards the rim)
  let F0 = globes_fresnel(clamp(-dot(rd, nO), 0.0, 1.0), 1.0, GLOBES_IOR_GLASS);
  col += F0 * globes_bg(bgTex, bgSamp, p, reflect(rd, nO));
  thr *= 1.0 - F0;
  var dir = refract(rd, nO, 1.0 / GLOBES_IOR_GLASS);
  if (dot(dir, dir) < 0.5) { dir = rd; }

  // Through the glass wall. Rays near the rim never reach the cavity.
  let hitI = globes_sphere(p, dir, GLOBES_R_IN);
  if (hitI.x <= 0.0) {
    globesEdge |= 1u;
    let tOut = globes_sphere(p, dir, GLOBES_R_OUT).y;
    thr *= exp(-GLOBES_GLASS_ABS * tOut);
    col += thr * globes_exitGlass(p + dir * tOut, dir, bgTex, bgSamp);
    return col;
  }
  thr *= exp(-GLOBES_GLASS_ABS * hitI.x);
  p = p + dir * hitI.x;
  var pathLen = hitO.x + hitI.x; // camera to here, for the motes' pixel footprint

  // Sand pressed against the glass: we see the side of the sand layer.
  let nI = normalize(p);
  if (globes_sandAgainstGlass(sandTex, sandSamp, p)) {
    // (Kelp globe: near the line where the sand leaves the glass, the pixel's other rays may see
    // past it.)
    if (GLOBES_EDGES) {
      let hr = length(p.xz);
      let k = 1.0 - min(0.02, 0.5 * hr) / max(hr, 1e-5);
      if (globes_sandTop(sandTex, sandSamp, vec3f(p.x * k, p.y, p.z * k)) - p.y < 4.0 * lit.z * pathLen) { globesEdge |= 8u; }
    }
    col += thr * globes_sandAtGlass(p, rot);
    return col;
  }

  // Into the cavity: water below the line, air above.
  // (The lift at the glass itself: the water meets the glass at the top of its meniscus.)
  var inWater = globes_densRaw(densTex, densSamp, p - nI * probe - vec3f(0.0, globes_meniscus(p).x, 0.0), vol) > iso;
  var nMed = select(1.0, GLOBES_IOR_WATER, inWater);
  // A drop on the glass here (above the water: the splash's): the ray passes into its water and
  // out through its cap into the air, bent as by a lens.
  var drop = GlobesDrop(vec3f(0.0), vec3f(0.0), 0.0, 1.0, 0.0, 0.0, 1e9);
  if (!inWater) {
    drop = globes_dropAt(dropTex, rot, p);
    if (GLOBES_EDGES && abs(drop.edge) < 2.0 * lit.z * pathLen) { globesEdge |= 128u; }
  }
  if (drop.w > 0.0) {
    let FW = globes_fresnel(clamp(-dot(dir, nI), 0.0, 1.0), GLOBES_IOR_GLASS, GLOBES_IOR_WATER);
    col += thr * FW * globes_bg(bgTex, bgSamp, p, reflect(dir, nI));
    thr *= 1.0 - FW;
    let lens = globes_dropOut(drop, rot, p, refract(dir, nI, GLOBES_IOR_GLASS / GLOBES_IOR_WATER));
    if (lens.F >= 1.0) {
      // (Towards its edge the surface turns the ray back, out through the glass: the room behind
      // us, dimmed.)
      col += thr * 0.8 * globes_bg(bgTex, bgSamp, p, lens.dir);
      return col;
    }
    col += thr * lens.F * globes_bg(bgTex, bgSamp, p, reflect(dir, nI));
    thr *= 1.0 - lens.F;
    p = lens.p;
    dir = lens.dir;
  } else {
    let inDir = refract(dir, nI, GLOBES_IOR_GLASS / nMed);
    if (dot(inDir, inDir) < 0.5) {
      // Total internal reflection inside the wall: the ray skims round the shell.
      globesEdge |= 1u;
      let rdir = reflect(dir, nI);
      let tOut = globes_sphere(p, rdir, GLOBES_R_OUT).y;
      thr *= exp(-GLOBES_GLASS_ABS * tOut);
      col += thr * globes_exitGlass(p + rdir * tOut, rdir, bgTex, bgSamp);
      return col;
    }
    let FI = globes_fresnel(clamp(-dot(dir, nI), 0.0, 1.0), GLOBES_IOR_GLASS, nMed);
    col += thr * FI * globes_bg(bgTex, bgSamp, p, reflect(dir, nI));
    thr *= 1.0 - FI;
    dir = inDir;
  }

  // The koi: the box its shape is baked into (the koi pass traces it; the main pass only
  // notes rays that pass near it).
  let koiMisc = textureLoad(poseTex, vec2i(KOI_MISC, 0), 0);
  // (The reef globe binds its clownfish in the koi's place: there is no koi.)
  let koiVisible = !GLOBES_REEF && koiMisc.y > 0.5;
  let koiOn = GLOBES_KOI && koiVisible;
  let koiTime = koiMisc.z;

  // March the cavity: air/water interfaces, the sand bed, the koi, or out through the glass.
  for (var seg = 0; seg < 6; seg++) {
    let tWall = globes_sphere(p, dir, GLOBES_R_IN).y;

    // The koi along this stretch, traced on its own before the water march.
    var kh = KoiHits(1e9, 0, 1e9, 1e9, 1e9, 1e9);
    if (koiOn) {
      let kc = koi_boxClip(koi_box(poseTex), p, dir);
      let t0 = max(kc.x, 0.0);
      let t1 = min(kc.y, tWall);
      if (t1 > t0) { kh = globes_koiTrace(poseTex, fieldTex, fieldSamp, p, dir, t0, t1, 0.4 * lit.z * pathLen, 0.4 * lit.z); }
    }
    // The kelp along this stretch: its nearest blade, bladder or stipe.
    var kelpHit = KelpHit(1e9, -1, 0.0, 0.0, 0.0);
    if (GLOBES_KELP) { kelpHit = kelp_trace(kelpCellTex, kelpRefTex, kelpPrimTex, p, dir, 1e-4, tWall, lit.z * pathLen, lit.z); }
    // The anemone along this stretch (the reef globe binds its grid in the kelp's place).
    var reefHit = ReefHit(1e9, -1, 0.0, 0.0, 0.0, 1e9, 1e9);
    if (GLOBES_REEF) {
      reefHit = reef_trace(kelpCellTex, kelpRefTex, kelpPrimTex, rot, p, dir, 1e-4, tWall, lit.z * pathLen, lit.z);
      // (Near a tentacle's outline in front of what the ray ends on, or the body's.)
      if (reefHit.rim > 0.5 || reefHit.near < reefHit.t) { globesEdge |= 32u; }
      if (reefHit.nearBody < reefHit.t) { globesEdge |= 64u; }
    }
    // Its clownfish, nearer than whatever else ends the stretch.
    var fishT = 1e9;
    var fishRow = -1;
    if (GLOBES_CLOWN) {
      for (var row = 0; row < CLOWN_FISH; row++) {
        let tf = globes_clownTrace(poseTex, fieldTex, fieldSamp, row, p, dir, 0.0, min(min(tWall, reefHit.t), fishT), 0.4 * lit.z * pathLen, 0.4 * lit.z);
        if (tf < fishT) { fishT = tf; fishRow = row; }
      }
    }
    // A flake of food, nearer than all that.
    var foodHit = FoodHit(1e9, -1, false);
    if (GLOBES_FOOD) {
      foodHit = food_trace(poseTex, p, dir, min(min(min(tWall, kh.body), kelpHit.t), min(reefHit.t, fishT)), lit.z, pathLen);
      // (Its outline: the pixel's other rays may miss it, or meet it.)
      if (foodHit.near) { globesEdge |= 16u; }
    }
    let tStop = min(min(min(tWall, kh.body), kelpHit.t), min(min(reefHit.t, fishT), foodHit.t));

    // The water march: air/water interfaces and the sand bed, up to the koi, the kelp or the glass.
    var t = 0.5 * stepLen;
    var tPrev = 0.0;
    var event = 0; // 1: water surface, 2: sand, 3: koi
    var nearBed = false;
${rt ? RT_MARCH : `    // The next sample is read with this one, where it will be if this one is far enough above
    // the sand for a whole step (it nearly always is), so the two reads wait together rather
    // than in turn; it is used only if so. (The same samples, in the same order: the march waits
    // on its reads, and this took a third off a shaking globe's.)
    var ahead = false;
    var aheadAbove = 0.0;
    var aheadDv = 0.0;
    for (var it = 0; it < 768; it++) {
      // The last sample is taken right at the stop (the glass), so thin wedges against it (the
      // meniscus, the sand's edge) are never stepped over.
      let last = t >= tStop;
      t = min(t, tStop - 1e-4);
      let q = p + dir * t;
      var above: f32;
      var dv: f32;
      if (ahead) {
        above = aheadAbove;
        dv = aheadDv;
        ahead = false;
      } else {
        above = globes_aboveSand(sandTex, sandSamp, q);
        dv = globes_dens(densTex, densSamp, q, vol);
        let qn = p + dir * min(t + stepLen, tStop - 1e-4);
        aheadAbove = globes_aboveSand(sandTex, sandSamp, qn);
        aheadDv = globes_dens(densTex, densSamp, qn, vol);
        ahead = 0.5 * above >= stepLen;
      }
      if (above < 0.0) {
        event = 2;
        break;
      }
      // (Kelp globe: passing close to the water's surface or the sand, the pixel's other rays
      // may meet them.)
      if (GLOBES_EDGES) {
        // (Close to the water's surface out in the open: against the glass and the sand the
        // density dips a little without a surface there.)
        if (abs(dv - iso) < 0.15 && above > 3.0 * probe && length(q) < GLOBES_R_IN - 1.5 * probe) { globesEdge |= 4u; }
        if (above < 3.0 * lit.z * (pathLen + t)) { nearBed = true; }
      }
      if ((dv > iso) != inWater
          && !globes_boundarySliver(densTex, densSamp, sandTex, sandSamp, q, vol, iso, inWater, probe)) {
        event = 1;
        break;
      }
      if (last) { break; }
      tPrev = t;
      // Close to the sand, step by a fraction of the height above it so thin edges of the bed
      // (where it thins out against the glass) are not stepped over.
      t += clamp(0.5 * above, 0.2 * stepLen, stepLen);
    }`}
    // (Passing close by the bed without landing on it: the pixel's other rays may meet it.)
    if (GLOBES_EDGES && nearBed && event != 2) { globesEdge |= 8u; }
    if (event == 1 || event == 2) {
      var a = tPrev;
      var b = t;
      for (var k = 0; k < 6; k++) {
        let m = 0.5 * (a + b);
        let q = p + dir * m;
        var past = false;
        if (event == 2) {
          past = globes_inSand(sandTex, sandSamp, q);
        } else {
          past = (globes_dens(densTex, densSamp, q, vol) > iso) != inWater;
        }
        if (past) { b = m; } else { a = m; }
      }
      t = 0.5 * (a + b);
    } else if (GLOBES_FOOD && foodHit.k >= 0) {
      event = 7;
      t = foodHit.t;
    } else if (GLOBES_KOI && kh.body < tWall) {
      event = 3;
      t = kh.body;
    } else if (GLOBES_KELP && kelpHit.prim >= 0) {
      event = 4;
      t = kelpHit.t;
    } else if (GLOBES_CLOWN && fishRow >= 0) {
      event = 6;
      t = fishT;
    } else if (GLOBES_REEF && reefHit.prim >= 0) {
      event = 5;
      t = reefHit.t;
    } else {
      t = tWall;
    }
    if (!GLOBES_KOI && koiVisible && !globesKoiNear) {
      globesKoiNear = globes_koiNear(poseTex, fieldTex, fieldSamp, p, dir, t);
    }
    // (The reef's first pass: near a clownfish, the second pass must draw the pixel.)
    if (GLOBES_REEF && !GLOBES_CLOWN && !globesKoiNear) {
      globesKoiNear = globes_clownNear(poseTex, fieldTex, fieldSamp, p, dir, t);
    }

    // Along the stretch, in order: the light the water scatters towards us (shafts, motes) and
    // the koi's translucent fins in front of whatever ended it.
    let phase = 0.65 * globes_hg(dot(GLOBES_SUN_DIR_WATER, dir), 0.7) + 0.35 * globes_hg(dot(GLOBES_SUN_DIR_WATER, dir), 0.0);
    let scat = lit.y * phase;
    var tA = 0.0;
    for (var k = 0; k < select(0, kh.n, GLOBES_KOI); k++) {
      let tf = globes_koiFinAt(kh, k);
      if (tf >= t) { break; }
      var Tf = vec3f(1.0);
      if (inWater) {
        if (gather > 0.0) { globesGathered += thr * globes_waterLight(p, dir, tA, tf, pathLen, scat, lit, lightTex, lightSamp, moteTex, koiTime); }
        Tf = exp(-GLOBES_WATER_EXT * tf);
      }
      let qf = p + dir * tf;
      koiHint = -1; // (a new place along the ray: search the whole spine)
      let sh = globes_koiShade(poseTex, qf, koi_normal(poseTex, qf), dir, 2.0, inWater, lit, lightTex, lightSamp, lit.z * (pathLen + tf));
      col += thr * Tf * sh.rgb * sh.a;
      thr *= 1.0 - sh.a;
      tA = tf;
    }
    if (inWater) {
      if (gather > 0.0) { globesGathered += thr * globes_waterLight(p, dir, tA, t, pathLen, scat, lit, lightTex, lightSamp, moteTex, koiTime); }${foam ? `
      // (The sea foam globe: the bubbles churned into it.)
      let bub = globes_bubblesAlong(aerTex, aerSamp, lightTex, lightSamp, lit, p, dir, 0.0, t);
      col += thr * bub.rgb;
      thr *= bub.a;` : ''}
      // (The clear bubbles in it.)
      let sp = globes_splashAlong(splashTex, p, dir, 0.0, t, true, pathLen, lit, lightTex, lightSamp, bgTex, bgSamp);
      col += thr * sp.rgb;
      thr *= sp.a;
      let T = exp(-GLOBES_WATER_EXT * t);
      col += thr * GLOBES_WATER_GLOW * (1.0 - T);
      thr *= T;
    } else {
      // (The spray in the air, and the bubbles' domes over the water.)
      let sp = globes_splashAlong(splashTex, p, dir, 0.0, t, false, pathLen, lit, lightTex, lightSamp, bgTex, bgSamp);
      col += thr * sp.rgb;
      thr *= sp.a;
    }
    pathLen += t;

    if (event == 0) {
      if (GLOBES_EDGES && dot(dir, normalize(p + dir * tWall)) < 0.3) { globesEdge |= 1u; } // (leaving towards the rim)
      let qw = p + dir * tWall;
      if (!inWater) {
        // A drop on the glass where the ray leaves (on the far side, seen through the cavity): into
        // its water where the ray comes down to its surface, through it, and out through the glass
        // under it.
        let far = globes_dropAt(dropTex, rot, qw);
        if (GLOBES_EDGES && abs(far.edge) < 2.0 * lit.z * pathLen) { globesEdge |= 128u; }
        if (far.w > 0.0) {
          let nIn = -normalize(qw);
          let fall = max(-dot(dir, nIn), 0.05);
          let qb = transpose(rot) * qw;
          let db = transpose(rot) * dir;
          var H = globes_dropH(far, qb);
          var h = H.h / fall;
          for (var k = 0; k < 2; k++) {
            H = globes_dropH(far, qb - db * h);
            h = H.h / fall;
          }
          if (H.h > 0.0) {
            let x = qw - dir * h;
            let n = normalize(nIn - rot * H.slope);
            let F = globes_fresnel(clamp(-dot(dir, n), 0.0, 1.0), 1.0, GLOBES_IOR_WATER);
            col += thr * F * globes_bg(bgTex, bgSamp, x, reflect(dir, n));
            thr *= 1.0 - F;
            let dw = refract(dir, n, 1.0 / GLOBES_IOR_WATER);
            col += thr * globes_leaveCavity(x + dw * globes_sphere(x, dw, GLOBES_R_IN).y, dw, GLOBES_IOR_WATER, bgTex, bgSamp);
            return col;
          }
        }
      }
      col += thr * globes_leaveCavity(qw, dir, nMed, bgTex, bgSamp);
      return col;
    }
    if (event == 2) {
      // (Kelp globe: where the bed meets the glass, or is seen edge-on, the pixel's other rays
      // may see past it.)
      let qs = p + dir * t;
      if (GLOBES_EDGES && (length(qs) > GLOBES_R_IN - 0.05 || abs(dot(dir, globes_sandNormal(sandTex, sandSamp, qs))) < 0.15)) { globesEdge |= 8u; }
      col += thr * globes_sandShade(qs, inWater, rot, sandTex, sandSamp, causticTex, causticSamp);
      return col;
    }
    if (GLOBES_KELP && event == 4) {
      // Well inside a blade's outline (by a couple of pixels): the pixel's other rays would land
      // on it too (they are skipped).
      globesKelpSolid = kelpHit.inset > 2.0 * lit.z * pathLen;
      if (!globesKelpSolid) { globesEdge |= 16u; }
      col += thr * kelp_shade(kelpPrimTex, kelpHit, p, dir, inWater, lit, lightTex, lightSamp, lit.z * pathLen); // (pathLen now reaches the hit)
      return col;
    }
    if (GLOBES_FOOD && event == 7) {
      col += thr * food_shade(poseTex, foodHit.k, p + dir * t, dir, inWater, lit, lightTex, lightSamp);
      return col;
    }
    if (GLOBES_CLOWN && event == 6) {
      let qf = p + dir * t;
      clownHint = -1;
      let nf = clown_normal(poseTex, fishRow, qf);
      clownHint = -1;
      let mf = clown_map(poseTex, fishRow, qf).y;
      col += thr * clown_shade(poseTex, fishRow, qf, nf, dir, mf, inWater, lit, lightTex, lightSamp, lit.z * pathLen); // (pathLen now reaches the hit)
      return col;
    }
    if (GLOBES_REEF && event == 5) {
      // Squarely on the anemone's body, no tentacle's edge near: the pixel's other rays would
      // land on it too (they are skipped), and it is no outline.
      globesKelpSolid = reef_squarely(kelpPrimTex, reefHit, dir) && (globesEdge & 32u) == 0u;
      if (globesKelpSolid) { globesEdge &= ~64u; } else { globesEdge |= 16u; }
      col += thr * reef_shade(kelpPrimTex, reefHit, p, dir, inWater, lit, lightTex, lightSamp, lit.z * pathLen); // (pathLen now reaches the hit)
      return col;
    }
    if (GLOBES_KOI && event == 3) {
      let qk = p + dir * t;
      koiHint = -1;
      let nk = koi_normal(poseTex, qk);
      col += thr * globes_koiShade(poseTex, qk, nk, dir, koi_map(poseTex, qk).y, inWater, lit, lightTex, lightSamp, lit.z * pathLen).rgb; // (pathLen now reaches the hit)
      return col;
    }

    // Water surface.
    let pi = p + dir * t;
    let nw = globes_waterNormal(densTex, densSamp, pi, vol, normalEps);
    var nf = select(nw, -nw, inWater);
    if (dot(nf, dir) > 0.0) { nf = -nf; }
    let n1 = select(1.0, GLOBES_IOR_WATER, inWater);
    let n2 = select(GLOBES_IOR_WATER, 1.0, inWater);
    let refl = reflect(dir, nf);
    let refr = refract(dir, nf, n1 / n2);${foam ? `
    // (The sea foam globe: its foam on the water's top hides what lies beyond.)
    let fo = globes_foamSurface(foamTex, foamSamp, foamPart, foamBins, densTex, densSamp, vol, iso, pi, nw, dir, inWater, lit.z * pathLen, t);
    col += thr * fo.rgb;
    thr *= 1.0 - fo.a;` : ''}
    // (Kelp globe: the water line against the glass, grazing views of the surface and the edge
    // of its mirror below are edges; the open surface seen through is smooth.)
    if (GLOBES_EDGES && (length(pi) > GLOBES_R_IN - 0.06 || -dot(dir, nf) < 0.35 || dot(refr, refr) < 0.5)) { globesEdge |= 2u; }
    if (dot(refr, refr) < 0.5) {
      // Total internal reflection: the underside of the surface acts as a mirror.
      p = pi + refl * (0.5 * stepLen);
      dir = refl;
      continue;
    }
    let Fi = globes_fresnel(clamp(-dot(dir, nf), 0.0, 1.0), n1, n2);
    if (inWater) {
      col += thr * Fi * GLOBES_WATER_DEEP;
    } else {
      col += thr * Fi * globes_bg(bgTex, bgSamp, pi, refl);
    }
    thr *= 1.0 - Fi;
    dir = refr;
    inWater = !inWater;
    nMed = select(1.0, GLOBES_IOR_WATER, inWater);
    p = pi;
  }

  col += thr * globes_bg(bgTex, bgSamp, p, dir);
  return col;
}
`;
}

/** Entry point called from TSL: traces one ray. The waterline, glass rim and refracted edges
 *  are computed per ray, so MSAA alone cannot smooth them: with MSAA, the passes that trace a
 *  whole pixel run once per sample (GlobeView.ts), its four rays side by side (in turn, one
 *  invocation tracing all four, a shaking globe drew a third slower: the march waits on its
 *  reads). rt: it traces on the ray tracing hardware (globeHelpersWGSL's rt): it takes the top
 *  level too (through its stand-in, src/rt/tlasBinding.ts). oneGather: the pass runs per sample
 *  and its samples share the water's light (one gathers it for the pixel), as the plain, sea foam
 *  and koi passes do. */
export function globeShadeWGSL(rt = false, foam = false, oneGather = false): string {
  return /* wgsl */ `
fn globes_shade(camPos: vec3f, fragPos: vec3f, fragCenter: vec3f, center: vec3f, rot: mat3x3f, vol: vec4f, prm: vec4f, aaRight: vec3f, aaUp: vec3f, densTex: texture_3d<f32>, densSamp: sampler, sandTex: texture_2d<f32>, sandSamp: sampler, causticTex: texture_2d<f32>, causticSamp: sampler, poseTex: texture_2d<f32>, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, moteTex: texture_3d<f32>, fieldTex: texture_3d<f32>, fieldSamp: sampler, bgTex: texture_2d<f32>, bgSamp: sampler, deskM: mat4x4f, deskPlane: vec4f, glow: vec3f, kelpCellTex: texture_3d<f32>, kelpRefTex: texture_2d<f32>, kelpPrimTex: texture_2d<f32>, splashTex: texture_3d<f32>, dropTex: texture_2d<f32>${rt ? `, ${TLAS_PARAM}: texture_3d<u32>` : ''}${foam ? FOAM_PARAMS : ''}) -> vec4f {
  globesGlow = glow;
  let ro = camPos - center;
  let rd = normalize(fragPos - camPos);
  globesGathered = vec3f(0.0);
  globesKelpSolid = false;
  globesKoiNear = false;
  globesEdge = 0u;
  globesDeskM = deskM;
  globesDeskPlane = deskPlane;
  // (A pass run per sample, each invocation one MSAA sample: just one of the four, the one an
  // eighth of a pixel right and three eighths below centre, gathers the water's light for the
  // whole pixel.)
  var gatherW = 1.0;
  if (GLOBES_EDGES || ${oneGather}) {
    let off = rd - normalize(fragCenter - camPos);
    let ox = dot(off, aaRight) / dot(aaRight, aaRight);
    let oy = dot(off, aaUp) / dot(aaUp, aaUp);
    if (abs(ox) + abs(oy) > 0.05) { gatherW = select(0.0, 4.0, ox > 0.0 && abs(oy) > 0.25); }
  }
  var col = vec3f(0.0);
  var cover = 0.0;
  // On the desktop a ray that misses the glass shows the desktop itself: the window is clear there.
  if (GLOBES_DESKTOP && globes_sphere(ro, rd, GLOBES_R_OUT).x <= 0.0) {
    // (Kelp globe, one ray a pixel: just past the rim, the pixel's other rays may meet the
    // glass, so it is drawn again with four.)
    if (GLOBES_EDGES) {
      let b = dot(ro, rd);
      if (sqrt(max(dot(ro, ro) - b * b, 0.0)) - GLOBES_R_OUT < 3.0 * lit.z * abs(b)) { globesEdge |= 1u; }
    }
  } else {
    col = globes_trace(ro, rd, rot, vol, prm, densTex, densSamp, sandTex, sandSamp, causticTex, causticSamp, poseTex, lit, lightTex, lightSamp, moteTex, fieldTex, fieldSamp, select(0.0, 1.0, gatherW > 0.0), bgTex, bgSamp, kelpCellTex, kelpRefTex, kelpPrimTex, splashTex, dropTex${rt ? `, ${TLAS_PARAM}` : ''}${foam ? ', foamTex, foamSamp, aerTex, aerSamp, foamPart, foamBins' : ''});
    cover = 1.0;
  }
  // w: whether the globe covers the ray's sample (on the desktop: the MSAA resolve makes it the
  // pixel's coverage; 1 in the app), plus 2 in the main pass where the koi pass must redraw it.
  let alpha = select(1.0, cover, GLOBES_DESKTOP);
  return vec4f(col + globesGathered * gatherW, alpha + select(0.0, 2.0, globesKoiNear || (GLOBES_EDGES && globesEdge != 0u)));
}
`;
}
