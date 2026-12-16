// Close-up foam bubble Voronoi/hash lookup WGSL for foamWGSL.

export const FOAM_MICRO_WGSL = /* wgsl */ `fn globes_wmHash(a: u32, b: u32) -> u32 {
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

`;
