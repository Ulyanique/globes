// WGSL for the sea foam globe: foam map, relief march, micro-bubbles, and aeration march.

import { FOAM_BIN_W, FOAM_MAP_N, FOAM_PART_W } from '../../sim/Foam';
import { f } from './env';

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

fn globes_wmHash(a: u32, b: u32) -> u32 {
  var h = a * 0x9e3779b1u + b * 0x85ebca77u + 0x6a09e667u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}

fn globes_foamBin(foamBins: texture_2d<f32>, j: u32) -> u32 {
  return u32(textureLoad(foamBins, vec2u(j % GLOBES_FOAM_BIN_W, j / GLOBES_FOAM_BIN_W), 0).r + 0.5);
}

fn globes_foamMicro(foamPart: texture_2d<f32>, foamBins: texture_2d<f32>, p: vec2f, sigma: f32, hxz: vec2f, rb: f32) -> GlobesMicro {
  var r = GlobesMicro(0.0, vec2f(0.0), 0.0, vec2f(0.0), 0.0, 1e9, vec2f(0.0), 1e9, 0.0);
  let b = vec2i(floor((p + vec2f(GLOBES_R_IN)) / GLOBES_FOAM_BIN));
  let ig = 0.5 / (sigma * sigma);
  // (A particle's bubbles reach at most this far past its radius; each turns the last by the
  // golden angle.)
  let reach = 2.0 * rb;
  let gc = cos(2.3999632);
  let gs = sin(2.3999632);
  for (var dz = -1; dz <= 1; dz++) {
    let bz = b.y + dz;
    if (bz < 0 || bz >= GLOBES_FOAM_BINN) { continue; }
    let x0 = clamp(b.x - 1, 0, GLOBES_FOAM_BINN - 1);
    let x1 = clamp(b.x + 1, 0, GLOBES_FOAM_BINN - 1);
    let row = u32(bz) * u32(GLOBES_FOAM_BINN);
    let s = globes_foamBin(foamBins, row + u32(x0));
    let e = min(globes_foamBin(foamBins, row + u32(x1) + 1u), s + 2u * GLOBES_FOAM_RUN);
    for (var j = s; j < e; j++) {
      let fp = textureLoad(foamPart, vec2u(j % GLOBES_FOAM_PART_W, j / GLOBES_FOAM_PART_W), 0);
      let x = fp.xy;
      let m = fp.z;
      let info = u32(fp.w + 0.5);
      let sd = f32(info & 0x3fffu) / 16383.0;
      let rad = GLOBES_FOAM_RADIUS * (0.7 + 0.3 * m) * mix(0.5, 1.2, sqrt(sd));
      let d = p - x;
      let d2 = dot(d, d);
      let far = rad + reach;
      if (d2 >= far * far) { continue; }
      if (d2 < rad * rad) {
        let r2 = rad * rad;
        let t = 1.0 - d2 / r2;
        let a = 6.2831853 * fract(sd * 7.31);
        let dn = d / max(sqrt(d2), 1e-6);
        let sn = dn.y * cos(a) - dn.x * sin(a);
        let lobes = select(3.0 * sn - 4.0 * sn * sn * sn, 8.0 * sn * sn * sn * sn - 8.0 * sn * sn + 1.0, fract(sd * 13.7) > 0.5);
        let k = m * t * t * t * (1.0 + GLOBES_FOAM_LOBES * lobes * (1.0 - t));
        r.field += k;
        r.grad += (-6.0 * m * t * t / r2) * d;
        r.thick += k * m;
      }
      // (A dying particle's bubbles give their cells up to their neighbours'.)
      let live = smoothstep(0.05, 0.3, m);
      let fade = (1.0 - live) * 4.0 * rb * rb;
      let h0 = globes_wmHash(info, 0x51f3u);
      let a0 = 6.2831853 * f32(h0 & 0xffffu) / 65536.0;
      var dir = vec2f(cos(a0), sin(a0));
      let spread = GLOBES_FOAM_SPREAD * rad;
      for (var i = 0u; i < GLOBES_FOAM_BUBBLES; i++) {
        let h = globes_wmHash(h0, i);
        let c = x + dir * (spread * sqrt((f32(i) + 0.2 + 0.6 * f32(h & 0xffffu) / 65536.0) / f32(GLOBES_FOAM_BUBBLES)));
        dir = vec2f(dir.x * gc - dir.y * gs, dir.x * gs + dir.y * gc);
        let rk = rb * exp2(1.4 * f32(h >> 16u) / 65536.0 - 0.7);
        let dc = p - c;
        let pw = dot(dc, dc) - rk * rk + fade;
        if (pw < r.pw1) {
          r.pw2 = r.pw1;
          r.c2 = r.c1;
          r.pw1 = pw;
          r.c1 = c;
          r.r1 = rk;
        } else if (pw < r.pw2) {
          r.pw2 = pw;
          r.c2 = c;
        }
        let dg = dc - rk * hxz;
        let g2 = dot(dg, dg) * ig;
        if (g2 < 8.0) { r.glint += live * rk * rk * exp(-g2); }
      }
    }
  }
  return r;
}

fn globes_max4(v: vec4f) -> f32 {
  return max(max(v.x, v.y), max(v.z, v.w));
}

// How high the foam stands on the water (world units) for its field and freshness: lace a little,
// a raft up to GLOBES_FOAM_H (fresh foam, just churned up, stands higher); and how fast that
// changes with the field (so its face's slope is that times the field's). (The surf's 1.4 cm at the
// globe's scale, Foam.m, a little under: its grain is finer.)
const GLOBES_FOAM_H: f32 = 0.03;
fn globes_foamHeight(field: f32, fresh: f32) -> vec2f {
  let top = GLOBES_FOAM_H * mix(0.45, 1.0, fresh);
  let e = exp(-max(field - 0.5, 0.0) / 1.2);
  return vec2f(top * (1.0 - e), select(0.0, top * e / 1.2, field > 0.5));
}

// Where a ray from the air meets the foam standing on the water before it meets the water at q (n
// the water's normal there, d the ray, foot the size of a pixel there, back how far it has come
// through the air): near edge-on the rafts show their tops and the faces of their edges, and hide
// the water just behind them. Marched back from q over the stretch the ray spends within
// GLOBES_FOAM_H of the water (the map's field, bilinear, every half texel), the water taken as
// flat there. xyz: the point (q if none); w: how much of the pixel the foam covers there (1 if
// met; where the ray passes just over a raft's top, the part of the pixel under it).
fn globes_foamRelief(tex: texture_2d<f32>, samp: sampler, q: vec3f, n: vec3f, d: vec3f, foot: f32, back: f32) -> vec4f {
  let size = 2.0 * GLOBES_R_IN;
  let texel = size / GLOBES_FOAM_N;
  let c = max(-dot(d, n), 0.02);
  let len = min(GLOBES_FOAM_H / c, back);
  let span = len * length(d.xz);
  // (No foam near: the map's mean over the stretch, from a level a texel of which spans it.)
  let mid = q - d * (0.5 * len);
  if (textureSampleLevel(tex, samp, mid.xz / size + vec2f(0.5), log2(max(span / texel, 1.0)) + 1.0).r <= 0.0) { return vec4f(q, 1.0); }
  let steps = clamp(i32(ceil(span / (0.5 * texel))), 1, 48);
  let ds = len / f32(steps);
  var best = -1e9;
  var sBest = 0.0;
  var prev = -1e9;
  for (var i = 0; i <= steps; i++) {
    let s = len - f32(i) * ds;
    let x = q - d * s;
    let m = textureSampleLevel(tex, samp, x.xz / size + vec2f(0.5), 0.0);
    let fresh = select(0.5, clamp(m.a / max(m.g, 1e-3), 0.0, 1.0), m.g > 0.05);
    let clear = globes_foamHeight(m.r * GLOBES_FOAM_FIELD, fresh).x - s * c;
    if (clear >= 0.0) {
      var sh = s;
      if (i > 0) { sh = s + ds * (1.0 - prev / (prev - clear)); }
      return vec4f(q - d * sh, 1.0);
    }
    if (clear > best) {
      best = clear;
      sBest = s;
    }
    prev = clear;
  }
  let cov = clamp(0.5 + best / foot, 0.0, 1.0);
  if (cov > 0.0) { return vec4f(q - d * sBest, cov); }
  return vec4f(q, 1.0);
}

fn globes_cr(t: f32) -> vec4f {
  let t2 = t * t;
  let t3 = t2 * t;
  return 0.5 * vec4f(-t3 + 2.0 * t2 - t, 3.0 * t3 - 5.0 * t2 + 2.0, -3.0 * t3 + 4.0 * t2 + t, t3 - t2);
}

fn globes_crD(t: f32) -> vec4f {
  let t2 = t * t;
  return 0.5 * vec4f(-3.0 * t2 + 4.0 * t - 1.0, 9.0 * t2 - 10.0 * t, -9.0 * t2 + 8.0 * t + 1.0, 3.0 * t2 - 2.0 * t);
}

fn globes_foamRow(tex: texture_2d<f32>, b: vec2i, dy: i32) -> vec4f {
  let n = i32(GLOBES_FOAM_N) - 1;
  let y = clamp(b.y + dy, 0, n);
  return GLOBES_FOAM_FIELD * vec4f(textureLoad(tex, vec2i(clamp(b.x - 1, 0, n), y), 0).r, textureLoad(tex, vec2i(clamp(b.x, 0, n), y), 0).r,
                                   textureLoad(tex, vec2i(clamp(b.x + 1, 0, n), y), 0).r, textureLoad(tex, vec2i(clamp(b.x + 2, 0, n), y), 0).r);
}

// The foam on the water at q (d the ray, foot the size of a pixel there), as GlobesFoam has it. From
// the foam map filtered over the pixel's footprint (stretched along the ray where it meets the
// water aslant); close by, its field rebuilt between the texels (Catmull-Rom) and cut at the foam's
// edge, so the lace stays sharp; closer still, the footprint a few bubbles long, where the map has
// foam near, the particles themselves (globes_foamMicro): the bubble q lies in - packed bubbles fill
// their cells (thick foam), thin foam's are round, apart, and the foam between them too fine to see.
// Its edge is scalloped by them (the field raised over a bubble's middle, lowered between them);
// round a cap's clear film its rim, and the walls it shares with its neighbours (Plateau borders:
// wider in wetter, thicker foam), all taken over the footprint.
fn globes_foamAt(tex: texture_2d<f32>, samp: sampler, foamPart: texture_2d<f32>, foamBins: texture_2d<f32>, q: vec3f, d: vec3f, foot: f32) -> GlobesFoam {
  var r = GlobesFoam(0.0, 0.0, 0.0, 0.0, vec2f(0.0), 0.0, 0.0, vec2f(0.0), 0.0, 0.0, 0.0);
  let size = 2.0 * GLOBES_R_IN;
  let uv = q.xz / size + vec2f(0.5);
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0))) { return r; }
  let texel = size / GLOBES_FOAM_N;
  let hl = length(d.xz);
  let along = select(vec2f(1.0, 0.0), d.xz / max(hl, 1e-6), hl > 1e-5);
  let across = vec2f(-along.y, along.x);
  let la = max(foot / max(abs(d.y), 0.03), foot);
  let lb = foot;
  let filt = textureSampleGrad(tex, samp, uv, along * la / size, across * lb / size);
  var cover = filt.g;
  // (Thickness and freshness by the coverage: where it is too thin to say, a middling foam's.)
  let k = smoothstep(0.0, 0.05, filt.g);
  r.thick = mix(0.6, clamp(filt.b / max(filt.g, 1e-3), 0.0, 1.0), k);
  r.fresh = mix(0.5, clamp(filt.a / max(filt.g, 1e-3), 0.0, 1.0), k);
  r.field = filt.r * GLOBES_FOAM_FIELD;
  // (Close by: the footprint's longer side under a texel or two.)
  let close = 1.0 - smoothstep(1.0, 2.5, la / texel);
  if (close > 0.0 && filt.r > 0.0) {
    let g = q.xz / texel + vec2f(0.5 * GLOBES_FOAM_N - 0.5);
    let b = vec2i(floor(g));
    let t = g - vec2f(b);
    let wx = globes_cr(t.x);
    let dx = globes_crD(t.x);
    let wz = globes_cr(t.y);
    let dz = globes_crD(t.y);
    let r0 = globes_foamRow(tex, b, -1);
    let r1 = globes_foamRow(tex, b, 0);
    let r2 = globes_foamRow(tex, b, 1);
    let r3 = globes_foamRow(tex, b, 2);
    let rows = vec4f(dot(r0, wx), dot(r1, wx), dot(r2, wx), dot(r3, wx));
    let rowsX = vec4f(dot(r0, dx), dot(r1, dx), dot(r2, dx), dot(r3, dx));
    var field = dot(rows, wz);
    var grad = vec2f(dot(rowsX, wz), dot(rows, dz)) / texel;
    // (Its thickness too: thin at a patch's edge, in a lone thread.)
    var th = smoothstep(0.5, GLOBES_FOAM_FIELD, field);
    var bmp = 0.0;
    var bmpG = 0.0;
    let near = 1.0 - smoothstep(GLOBES_FOAM_NEAR.x, GLOBES_FOAM_NEAR.y, la);
    if (near > 0.0 && max(max(globes_max4(r0), globes_max4(r1)), max(globes_max4(r2), globes_max4(r3))) > 0.05) {
      let hv = normalize(GLOBES_SUN_DIR - d);
      let sigma = 0.6 * lb;
      let mc = globes_foamMicro(foamPart, foamBins, q.xz, sigma, hv.xz, mix(GLOBES_FOAM_RB.x, GLOBES_FOAM_RB.y, r.fresh));
      // (The map's field where it is the more: the gaps its merge closed stay closed; the
      // particles' own give the exact edges.)
      let own = mc.field > field;
      field = mix(field, max(mc.field, field), near);
      grad = mix(grad, select(grad, mc.grad, own), near);
      th = mix(th, select(th, smoothstep(0.5, GLOBES_FOAM_FIELD, mc.field) * select(0.0, clamp(0.4 + mc.thick / mc.field, 0.0, 1.0), mc.field > 0.0), own), near);
      if (mc.pw1 < 1e8) {
        let packed = smoothstep(0.3, 0.8, th);
        let dv = q.xz - mc.c1;
        let rho = length(dv);
        var wall = 2.0 * mc.r1;
        if (mc.pw2 < 1e8) { wall = min(wall, (mc.pw2 - mc.pw1) / (2.0 * max(length(mc.c2 - mc.c1), 1e-6))); }
        let fill = rho + max(wall, 0.0);
        let a = max(mix(min(mc.r1, fill), fill, packed), 1e-5);
        let u = rho / a;
        let inside = a - rho;
        let mw = near * (1.0 - smoothstep(GLOBES_FOAM_NEAR.z, GLOBES_FOAM_NEAR.w, la));
        bmp = mw * 0.3 * clamp(1.0 - u * u, -1.0, 1.0);
        bmpG = mw * 0.6 * min(u, 1.5) / a;
        let pb = mix(0.03, 0.08, th) * a;
        let ed = abs(inside);
        let wl = clamp((min(ed + 0.5 * lb, pb) - max(ed - 0.5 * lb, -pb)) / lb, 0.0, 1.0);
        let cin = clamp(0.5 + inside / lb, 0.0, 1.0);
        r.alpha = wl + (1.0 - wl) * mix(mix(0.45, 0.97, th), mix(0.12, 0.95, th), cin);
        let uu = min(u, 0.97);
        r.dome = (dv / max(rho, 1e-6)) * (0.8 * uu / sqrt(1.0 - uu * uu + 0.05)) * cin * (1.0 - smoothstep(0.3, 1.0, lb / a));
        r.wall = wl;
        r.film = cin * (1.0 - wl);
        r.glint = mc.glint / (8.0 * 3.14159265 * sigma * sigma);
        // (Fresh foam's bubbles are too fine to see: it is plain white.)
        r.micro = mw * (1.0 - 0.6 * r.fresh);
      }
    }
    let fe = field - 0.5 + bmp;
    let gl = length(grad);
    var c = select(0.0, 1.0, fe > 0.0);
    if (gl + bmpG > 1e-3) {
      let nrm = select(vec2f(1.0, 0.0), grad / gl, gl > 1e-6);
      let ext = abs(dot(nrm, along)) * la + abs(dot(nrm, across)) * lb;
      c = clamp(0.5 + fe / ((gl + bmpG) * max(ext, 1e-5)), 0.0, 1.0);
    }
    cover = mix(cover, c, close);
    r.grad = grad * close;
    r.thick = mix(r.thick, th, 0.7 * close);
    r.field = mix(r.field, field, close);
  }
  r.cover = cover;
  return r;
}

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
