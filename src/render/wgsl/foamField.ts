// Foam relief, bicubic sampling, and local particle/map evaluation WGSL helpers.

export const FOAM_FIELD_WGSL = /* wgsl */ `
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
`;
