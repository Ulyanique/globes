// WGSL for the sea foam globe: foam map, relief march, micro-bubbles, and aeration march.

import { FOAM_BIN_W, FOAM_MAP_N, FOAM_PART_W } from '../../sim/Foam';
import { f } from './env';
import { FOAM_FIELD_WGSL } from './foamField';
import { FOAM_MICRO_WGSL } from './foamMicro';

/** The sea foam globe's foam and bubbles (Foam.ts): its trace's and entry point's parameters, and
 *  what draws them. */
export const FOAM_PARAMS = ', foamTex: texture_2d<f32>, foamSamp: sampler, aerTex: texture_3d<f32>, aerSamp: sampler, foamPart: texture_2d<f32>, foamBins: texture_2d<f32>';
/** The sea foam globe's look: its water's colour (catalog.ts waterColour), and its foam's layout
 *  (Foam.ts look). */
export interface FoamLook {
  colour: readonly number[];
  bin: number;
  binN: number;
  radius: number;
}
export function foamWGSL(ww: FoamLook): string {
  return /* wgsl */ `
// The sea foam globe (GLOBES_FOAM): its foam on the water and its bubbles in it (Foam.ts). The foam
// map covers the glass's square in x and z, its texels GLOBES_FOAM_N a side; its r is the foam's
// field over GLOBES_FOAM_FIELD (foam.wgsl FIELD_MAX: its edge at 0.5). The aeration grid covers the
// glass's cube: r, the scattering the bubbles add to the water (per world unit).
const GLOBES_FOAM_N: f32 = ${FOAM_MAP_N}.0;
const GLOBES_FOAM_FIELD: f32 = 4.0;
// The light a bubble cloud near the surface sends back of the sky's (it is lit from all round above).
const GLOBES_BUBBLE_SKY: vec3f = vec3f(0.95, 1.0, 1.05);

// Close by, the foam's own particles (Foam.ts, foam.wgsl wwFoamExport: in foamPart, FOAM_PART_W a
// row, in their bins' order; foamBins, each bin's start, FOAM_BIN_W a row): bins of GLOBES_FOAM_BIN
// a side, GLOBES_FOAM_BINN across, from the glass's corner; a particle's radius (foam.wgsl
// ww_radius), its bump's lobes; how many a run of bins gives at most. The bubbles a particle carries,
// scattered over GLOBES_FOAM_SPREAD of its radius; their size (an old foam's, a fresh one's finer: a
// real froth's, half a millimetre to a millimetre or so across in a globe this size - the surf's,
// scaled down with its sea, would be a fifth of that, too fine to see); and how near the pixel must
// be to show them (its footprint: the particles from .x to .y, their bubbles from .z to .w).
const GLOBES_FOAM_PART_W: u32 = ${FOAM_PART_W}u;
const GLOBES_FOAM_BIN_W: u32 = ${FOAM_BIN_W}u;
const GLOBES_FOAM_BIN: f32 = ${f(ww.bin)};
const GLOBES_FOAM_BINN: i32 = ${ww.binN};
const GLOBES_FOAM_RADIUS: f32 = ${f(ww.radius)};
const GLOBES_FOAM_LOBES: f32 = 0.6;
const GLOBES_FOAM_RUN: u32 = 96u;
const GLOBES_FOAM_BUBBLES: u32 = 3u;
const GLOBES_FOAM_SPREAD: f32 = 0.6;
const GLOBES_FOAM_RB: vec2f = vec2f(0.0045, 0.0028);
const GLOBES_FOAM_NEAR: vec4f = vec4f(0.0045, 0.0075, 0.0018, 0.0042);

// The foam on the water at a point, as a pixel sees it (globes_foamAt): how much of the pixel it
// covers, how thick (0..1) and how fresh it is there, its field and the field's slope; and close up,
// its bubbles: how much the look is theirs (0: the map's), the opacity they give the foam, the slope
// of the bubble's cap there (outward), how much of the pixel the bubbles' rims and walls take, how
// much looks through a cap's clear film, and the sun's glints off them (for its irradiance).
struct GlobesFoam {
  cover: f32,
  thick: f32,
  fresh: f32,
  field: f32,
  grad: vec2f,
  micro: f32,
  alpha: f32,
  dome: vec2f,
  wall: f32,
  film: f32,
  glint: f32,
};

// The foam's particles round p (in the 3 x 3 of their bins round it, as the foam map gathers them),
// so its edge lies where they put it rather than where the map's texels have it; and the bubbles
// each carries (GLOBES_FOAM_BUBBLES, its own: their places and sizes by its seed, laid out over its
// middle on a sunflower's spiral; rb the bubbles' size there), which ride and tear with it. Back:
// the field, its slope and its thickness-weighted sum (as the map's); the two bubbles nearest p by
// power (d^2 - r^2: a bigger bubble reaches further), whose cells tile the foam as packed bubbles
// do: the nearest's middle and radius, and both's power and middles; and the sun's glints off
// them, a spot (sigma across) where each one's cap faces the half vector hxz: sum r^2
// exp(-|p - g|^2 / 2 sigma^2), still to be taken over 8 pi sigma^2. (After the surf's: Foam.ts.)
struct GlobesMicro {
  field: f32,
  grad: vec2f,
  thick: f32,
  c1: vec2f,
  r1: f32,
  pw1: f32,
  c2: vec2f,
  pw2: f32,
  glint: f32,
};

${FOAM_MICRO_WGSL}fn globes_max4(v: vec4f) -> f32 {
  return max(max(v.x, v.y), max(v.z, v.w));
}
${FOAM_FIELD_WGSL}
// The sky's and the sun's light on a face of foam turned to n (irradiance).
fn globes_foamLight(n: vec3f) -> vec3f {
  return GLOBES_SUN_IRR * max(dot(n, GLOBES_SUN_DIR), 0.0) + 3.14159 * 0.5 * (globes_sky(n) + globes_sky(vec3f(0.0, 1.0, 0.0)));
}

// The foam where a ray meets the water's top at q (nw the water's normal there, out into the air;
// d the ray; foot the size of a pixel there; back how far the ray has come), as it shows
// (premultiplied) and how much it hides. Only on the water's top: not under a wave's lip, nor on a
// splash's underside, nor down a wave's steep face (the foam rides the top; the map, over x and z,
// would smear it down the face). It stands on the water (from the air, the ray meets it first: its relief),
// a layer of bubbles the light finds its way through, scattered over and over: so much of it
// hides what lies beyond as the ray's way through it is long (aslant, seen side-on through the
// glass, even lace is white); lit from above, the light it takes in spreads through it (a raft's
// faces turned from the sun still glow), and thin lace sends back less of it than a raft. From
// below (inWater) it shows the light come down through it: lace glows, a raft darker.
fn globes_foamSurface(foamTex: texture_2d<f32>, foamSamp: sampler, foamPart: texture_2d<f32>, foamBins: texture_2d<f32>, densTex: texture_3d<f32>, densSamp: sampler, vol: vec4f, iso: f32, q: vec3f, nw: vec3f, d: vec3f, inWater: bool, foot: f32, back: f32) -> vec4f {
  if (globes_densRaw(densTex, densSamp, q + vec3f(0.0, 0.05, 0.0), vol) > iso || globes_densRaw(densTex, densSamp, q + vec3f(0.0, 0.12, 0.0), vol) > iso) { return vec4f(0.0); }
  let up = smoothstep(0.35, 0.7, nw.y);
  if (up <= 0.0) { return vec4f(0.0); }
  var qf = q;
  var cf = 1.0;
  if (!inWater) {
    let rel = globes_foamRelief(foamTex, foamSamp, q, nw, d, foot, back);
    qf = rel.xyz;
    cf = rel.w;
  }
  let f = globes_foamAt(foamTex, foamSamp, foamPart, foamBins, qf, d, foot);
  if (f.cover <= 0.0) { return vec4f(0.0); }
  // (Its depth to the light, straight through it: thin lace to a raft. Close up, its bubbles'
  // walls and caps say how much it hides.)
  let tau = mix(0.35, 3.5, f.thick);
  let mu = max(abs(dot(d, nw)), 0.12);
  let alpha = up * f.cover * cf * mix(1.0 - exp(-tau / mu), f.alpha, f.micro);
  // (Thick foam darkens into the crevices between its bubbles; thin, its walls are what is white,
  // round clear films.)
  let albedo = mix(0.78, 0.92, f.fresh) * (1.0 - 0.3 * f.micro * f.wall * f.thick);
  if (inWater) {
    return vec4f(albedo * globes_foamLight(vec3f(0.0, 1.0, 0.0)) / 3.14159 * (up * f.cover * (1.0 - exp(-tau)) * exp(-0.5 * tau)), alpha);
  }
  // (Its face: the water's, tilted by the relief's slope - steep at a raft's edge - and close up by
  // the bubbles' domes.)
  let nb = normalize(nw - vec3f(f.grad.x, 0.0, f.grad.y) * globes_foamHeight(f.field, f.fresh).y);
  let nd = normalize(nw + vec3f(f.dome.x, 0.0, f.dome.y));
  let n = normalize(mix(nb, nd, 0.4 * f.micro));
  let E = mix(globes_foamLight(n), globes_foamLight(nw), 0.75 * tau / (tau + 1.5));
  var L = albedo * mix(0.6, 1.0, tau / (tau + 0.8)) * E / 3.14159 * alpha;
  // (Close up its bubbles' films mirror what is round about in their caps, from both their faces,
  // and glint.)
  let k = up * f.cover * cf * f.micro;
  if (k > 0.0) {
    let fd = globes_fresnel(clamp(dot(nd, -d), 0.0, 1.0), 1.0, GLOBES_IOR_WATER);
    let fg = globes_fresnel(clamp(dot(normalize(GLOBES_SUN_DIR - d), -d), 0.0, 1.0), 1.0, GLOBES_IOR_WATER);
    let rf = reflect(d, nd);
    L += k * (f.film * 2.0 * fd / (1.0 + fd) * globes_sky(vec3f(rf.x, max(rf.y, 0.02), rf.z)) + f.glint * 2.0 * fg / (1.0 + fg) * GLOBES_SUN_IRR);
  }
  return vec4f(L, alpha);
}

// The bubbles along the stretch [a, b) of a ray in the water (the aeration): the light they send
// towards the camera, dimmed by the water on the way as each point's is (rgb), and how much of what
// lies beyond they let through (a). Many bubbles scatter the light many times over, so a cloud of
// them sends back much of the light falling on it, every way alike: the sun's (the light volume)
// and the sky's, both dimmed by the water above.
fn globes_bubblesAlong(aerTex: texture_3d<f32>, aerSamp: sampler, lightTex: texture_3d<f32>, lightSamp: sampler, lit: vec4f, p: vec3f, dir: vec3f, a: f32, b: f32) -> vec4f {
  if (b <= a) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let n = clamp(i32(ceil((b - a) / 0.05)), 1, 40);
  let h = (b - a) / f32(n);
  // (Each ray's own offset along its steps: what would be bands is a fine grain the pixel's rays
  // average away.)
  let jit = fract(sin(dot(dir, vec3f(12.9898, 78.233, 37.719))) * 43758.5453);
  var T = 1.0;
  var L = vec3f(0.0);
  for (var i = 0; i < n; i++) {
    let tm = a + (f32(i) + jit) * h;
    let q = p + dir * tm;
    let s = textureSampleLevel(aerTex, aerSamp, q / (2.0 * GLOBES_R_IN) + vec3f(0.5), 0.0).r;
    if (s <= 1e-3) { continue; }
    let dT = exp(-s * h);
    let sky = GLOBES_BUBBLE_SKY * exp(-GLOBES_WATER_EXT * max(lit.x - q.y, 0.0));
    let E = globes_sunIn(lightTex, lightSamp, q, lit) + sky;
    L += T * (1.0 - dT) * (0.85 / 3.14159) * E * exp(-GLOBES_WATER_EXT * tm);
    T *= dT;
    if (T < 0.02) { break; }
  }
  return vec4f(L, T);
}
`;
}
