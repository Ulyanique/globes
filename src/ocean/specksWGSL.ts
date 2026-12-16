// WGSL shading and splat-footprint helpers for marine snow specks (Specks.ts).

export const SPECK_WGSL = /* wgsl */ `
// The light a speck sends us, by the water's light around it (all round), the sun in the
// shafts, and its glint (k: ambient and sunlit brightness, glint strength, flake area in
// pixels). Returns the colour, and in w the glint's light scattered into a halo.
const SPECK_AMBIENT: f32 = 2.6;
const SPECK_SUN: f32 = 12.0;
// Between the shafts the sun still reaches a little (scattered), and a flake still mirrors it:
// sunlight fills the upper water, fading with depth, brightest in the shafts.
const SPECK_SKY: f32 = 0.05;
const SPECK_GLINT_SKY: f32 = 0.35;
const SPECK_GLINT: vec3f = vec3f(13.0, 19.5, 21.0);
// A glint's light spread into a soft halo round it (as a lens or an eye does), relative to the
// glint's own.
const SPECK_HALO: f32 = 1.1;

fn speck_light(p: vec3f, cam: vec3f, t: f32, k: vec4f) -> vec4f {
  let d = normalize(p - cam);
  let a = ocean_angles(d);
  let vig = ocean_vignette(a.x, a.y);
  let shafts = ocean_shafts(d, t);
  let sun = (shafts + SPECK_SKY) * vig;
  let away = acos(clamp(dot(d, OCEAN_SUN), -1.0, 1.0));
  let glint = k.z * (shafts + SPECK_GLINT_SKY * smoothstep(1.75, 0.8, away)) * vig;
  let core = ocean_depthLight(a.y) * (SPECK_AMBIENT * k.x * vig) + OCEAN_SHAFT_LIGHT * (SPECK_SUN * sun * k.y) + SPECK_GLINT * glint;
  return vec4f(core, SPECK_HALO * glint * k.w);
}

// How far this corner of a speck's splat lies from its centre (pixels, y up): three standard
// deviations of its footprint (shape: the inverse covariance xx, xy, yy, and its peak), or of
// its glint's halo (px.y: the halo's standard deviation). Off-screen specks (peak 0) vanish.
fn speck_corner(corner: vec2f, shape: vec4f, halo: f32, px: vec4f) -> vec2f {
  if (shape.w <= 0.0) { return vec2f(0.0); }
  let detInv = shape.x * shape.z - shape.y * shape.y;
  var ext = 3.0 * sqrt(vec2f(shape.z, shape.x) / detInv);
  if (halo > 0.05) { ext = max(ext, vec2f(3.0 * px.y)); }
  return corner * ext;
}

fn speck_splat(off: vec2f, shape: vec4f, lit: vec4f, px: vec4f) -> vec4f {
  let q = shape.x * off.x * off.x + 2.0 * shape.y * off.x * off.y + shape.z * off.y * off.y;
  var c = lit.rgb * (shape.w * exp(-0.5 * q));
  let s2 = px.y * px.y;
  c += SPECK_GLINT * (lit.w * exp(-0.5 * dot(off, off) / s2) / (6.2831853 * s2));
  return vec4f(c, 1.0);
}
`;
