// Primary camera ray tracer (globes_trace) for the globe glass, cavity march, and surface hits.

import { FOAM_PARAMS, type FoamLook } from './foam';
import { TRACE_ENTRY_WGSL } from './traceEntry';
import { traceMarchWGSL } from './traceMarch';

// The water march on the ray tracing hardware (src/rt/rtWGSL.ts: rt_march), in place of
// globes_trace's loop through every step of the way.
/** Returns WGSL globals and globes_trace() specialized for hardware RT and sea-foam flags. */
export function traceWGSL(rt: boolean, foam: FoamLook | null): string {
  return /* wgsl */ `// Traces one camera ray through the glass and the water, in the globe's translating frame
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
  let probe = prm.w;${TRACE_ENTRY_WGSL}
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
${traceMarchWGSL(rt)}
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
