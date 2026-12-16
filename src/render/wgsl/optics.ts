// Glass, density/meniscus, and exterior background ray optics for the globe shader.

import { MENISCUS_WGSL } from '../meniscus';
import { ACES_INVERSE_WGSL } from './env';

export function opticsWGSL(): string {
  return /* wgsl */ `// Ray/sphere (centred at the origin): near and far distances, or (-1, -1) on a miss.
fn globes_sphere(ro: vec3f, rd: vec3f, r: f32) -> vec2f {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - r * r;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2f(-1.0, -1.0); }
  let sq = sqrt(disc);
  return vec2f(-b - sq, -b + sq);
}

// Unpolarised dielectric Fresnel reflectance.
fn globes_fresnel(cosI: f32, n1: f32, n2: f32) -> f32 {
  let eta = n1 / n2;
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  if (sinT2 >= 1.0) { return 1.0; }
  let cosT = sqrt(1.0 - sinT2);
  let rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
  let rp = (n1 * cosT - n2 * cosI) / (n1 * cosT + n2 * cosI);
  return 0.5 * (rs * rs + rp * rp);
}

fn globes_densRaw(tex: texture_3d<f32>, smp: sampler, p: vec3f, vol: vec4f) -> f32 {
  return textureSampleLevel(tex, smp, (p - vol.xyz) * vol.w, 0.0).r;
}

${MENISCUS_WGSL}

// Water density, with the meniscus.
fn globes_dens(tex: texture_3d<f32>, smp: sampler, p: vec3f, vol: vec4f) -> f32 {
  return globes_densRaw(tex, smp, p - vec3f(0.0, globes_meniscus(p).x, 0.0), vol);
}

// Outward normal of the water (pointing into the air), meniscus included (chain rule: the
// density is read at p - lift(p) y, so its gradient picks up -dRho/dy * grad(lift)).
fn globes_waterNormal(tex: texture_3d<f32>, smp: sampler, p: vec3f, vol: vec4f, e: f32) -> vec3f {
  let m = globes_meniscus(p);
  let q = p - vec3f(0.0, m.x, 0.0);
  let ex = vec3f(e, 0.0, 0.0);
  let ey = vec3f(0.0, e, 0.0);
  let ez = vec3f(0.0, 0.0, e);
  var g = vec3f(
    globes_densRaw(tex, smp, q + ex, vol) - globes_densRaw(tex, smp, q - ex, vol),
    globes_densRaw(tex, smp, q + ey, vol) - globes_densRaw(tex, smp, q - ey, vol),
    globes_densRaw(tex, smp, q + ez, vol) - globes_densRaw(tex, smp, q - ez, vol));
  if (m.y != 0.0) {
    let hr = max(length(p.xz), 1e-5);
    let w = sqrt(max(GLOBES_R_IN * GLOBES_R_IN - p.y * p.y, 1e-8));
    g -= g.y * m.y * vec3f(-p.x / hr, -p.y / w, -p.z / hr);
  }
  let l = length(g);
  if (l < 1e-6) { return vec3f(0.0, 1.0, 0.0); }
  return -g / l;
}

// Under water, a density dip pressed against the glass or the sand (or into the corner
// where they meet) thinner than the simulation can resolve is not an air pocket: particles
// stop a little short of both, so they can never quite fill that corner. It only counts as
// the water's edge if the water a few voxels out into the open, away from both boundaries
// (level with it, so a real waterline still reads), is gone too.
fn globes_boundarySliver(densTex: texture_3d<f32>, densSamp: sampler, sandTex: texture_2d<f32>, sandSamp: sampler, q: vec3f, vol: vec4f, iso: f32, inWater: bool, probe: f32) -> bool {
  if (!inWater) { return false; }
  let band = 1.5 * probe;
  let nearGlass = GLOBES_R_IN - length(q) < band;
  let nearSand = globes_aboveSand(sandTex, sandSamp, q) < band;
  if (!nearGlass && !nearSand) { return false; }
  var away = vec3f(0.0);
  if (nearGlass) {
    let hr = length(q.xz);
    away += select(-normalize(q), -vec3f(q.x, 0.0, q.z) / max(hr, 1e-5), hr > 0.1 && q.y > -0.5 * GLOBES_R_IN);
  }
  if (nearSand) { away += vec3f(0.0, 1.0, 0.0); }
  return globes_dens(densTex, densSamp, q + normalize(away) * (2.5 * probe), vol) > iso;
}

// ---- what lies outside -----------------------------------------------------------------
// On the desktop: the desktop is a plane behind the globe (globesDeskPlane: its normal, away
// from the camera, and offset, in globe space), and globesDeskM takes a point on it to where it
// shows on the screen, as coordinates in the wallpaper texture.
var<private> globesDeskM: mat4x4f;
var<private> globesDeskPlane: vec4f;
// Rays heading back out into the room see the studio's light, dimmer (nobody knows the room).
const GLOBES_DESK_ROOM: f32 = 0.55;
${ACES_INVERSE_WGSL}

// The ocean around the globe in the app, from its environment map (an equirectangular
// texture rendered from globes_ocean every frame), plus the sun's disc for the glass's glints.
fn globes_oceanMap(bgTex: texture_2d<f32>, bgSamp: sampler, dirIn: vec3f) -> vec3f {
  let d = normalize(dirIn);
  let uv = vec2f(atan2(d.x, -d.z) * 0.15915494 + 0.5, acos(clamp(d.y, -1.0, 1.0)) * 0.31830989);
  let sun = GLOBES_SUN_IRR * (13000.0 * smoothstep(0.99994, 0.99997, dot(d, GLOBES_SUN_DIR)));
  return textureSampleLevel(bgTex, bgSamp, uv, 0.0).rgb + sun;
}

// What a ray leaving the globe near p in direction dir sees (bgTex: the ocean's map in the
// app, the wallpaper on the desktop). On the desktop: rays heading into the screen meet the
// desktop; the colour comes back through the tone mapper unchanged, so the desktop through the
// glass matches the desktop beside it.
fn globes_bg(bgTex: texture_2d<f32>, bgSamp: sampler, p: vec3f, dir: vec3f) -> vec3f {
  if (!GLOBES_DESKTOP) { return globes_oceanMap(bgTex, bgSamp, dir); }
  let F = globesDeskPlane.xyz;
  let dn = dot(dir, F);
  let room = GLOBES_DESK_ROOM * globes_env(dir);
  if (dn <= 0.0) { return room; }
  let t = max(-(dot(F, p) + globesDeskPlane.w) / dn, 0.0);
  let c = globesDeskM * vec4f(p + dir * t, 1.0);
  let desk = globes_untonemap(textureSampleLevel(bgTex, bgSamp, c.xy / max(c.w, 1e-4), 0.0).rgb);
  return mix(room, desk, smoothstep(0.0, 0.12, dn));
}

// Ray inside the glass at the outer surface heading out: refract into the room.
fn globes_exitGlass(p: vec3f, dir: vec3f, bgTex: texture_2d<f32>, bgSamp: sampler) -> vec3f {
  let n = normalize(p);
  let outDir = refract(dir, -n, GLOBES_IOR_GLASS);
  let back = reflect(dir, -n);
  if (dot(outDir, outDir) < 0.5) { return globes_bg(bgTex, bgSamp, p, back); }
  let F = globes_fresnel(clamp(dot(dir, n), 0.0, 1.0), GLOBES_IOR_GLASS, 1.0);
  return (1.0 - F) * globes_bg(bgTex, bgSamp, p, outDir) + F * globes_bg(bgTex, bgSamp, p, back);
}

// Ray inside the cavity (medium index nMed) hitting the inner glass surface at p.
fn globes_leaveCavity(p: vec3f, dir: vec3f, nMed: f32, bgTex: texture_2d<f32>, bgSamp: sampler) -> vec3f {
  let n = normalize(p);
  let F = globes_fresnel(clamp(dot(dir, n), 0.0, 1.0), nMed, GLOBES_IOR_GLASS);
  let gdir = refract(dir, -n, nMed / GLOBES_IOR_GLASS);
  let tOut = globes_sphere(p, gdir, GLOBES_R_OUT).y;
  let T = exp(-GLOBES_GLASS_ABS * tOut);
  return (1.0 - F) * T * globes_exitGlass(p + gdir * tOut, gdir, bgTex, bgSamp);
}
`;
}
