// TSL entry point (globes_shade) wrapping globes_trace with MSAA gathering and desktop alpha.

import { TLAS_PARAM } from '../../rt/rt';
import { FOAM_PARAMS } from './foam';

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

