// WGSL for the animated deep-ocean backdrop (shared by background, env map, and specks).

import { normalised, v3 } from './env';

/** Where the backdrop's sunlight comes down from (a direction: the bright window of the surface,
 *  above and a little ahead). The specks (src/ocean/Specks.ts) glint in it. */
export const OCEAN_SUN: readonly [number, number, number] = normalised([-0.16, 1.0, -0.4]);

/**
 * The app's backdrop: open water seen from deep down (HDR linear, like the studio; t:
 * seconds). Light from the surface far above fades into blue-black depths; shafts of sunlight
 * fan down from above and sway; the surface shimmers overhead; slow currents of haze drift
 * across; a soft glow sits behind the globe (globesGlow, from envWGSL, which must be included
 * too). The specks in the water are drawn apart (src/ocean/Specks.ts), lit by the same light.
 */
export function oceanWGSL(): string {
  return /* wgsl */ `
fn ocean_hash(p: vec2f) -> f32 {
  var q = fract(p * vec2f(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}

fn ocean_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = ocean_hash(i);
  let b = ocean_hash(i + vec2f(1.0, 0.0));
  let c = ocean_hash(i + vec2f(0.0, 1.0));
  let d = ocean_hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn ocean_fbm(p0: vec2f) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i++) {
    s += a * ocean_noise(p);
    p = p * 2.03 + vec2f(17.1, 9.3);
    a *= 0.5;
  }
  return s;
}

// The surface's light seen from below: a network of bright ripples that wanders (ridges of
// warped noise; 0..~1).
fn ocean_shimmer(p: vec2f, t: f32) -> f32 {
  let w = vec2f(ocean_noise(p * 0.7 + vec2f(t * 0.11, 0.0)), ocean_noise(p * 0.7 + vec2f(5.2, t * 0.09)));
  let q = p + 1.6 * w;
  let r1 = 1.0 - abs(2.0 * ocean_noise(q + vec2f(t * 0.05, -t * 0.03)) - 1.0);
  let r2 = 1.0 - abs(2.0 * ocean_noise(q * 2.3 - vec2f(t * 0.07, t * 0.02)) - 1.0);
  return 0.7 * pow(r1, 8.0) + 0.4 * pow(r2, 10.0);
}

const OCEAN_SUN: vec3f = ${v3(OCEAN_SUN)};
// The colour of the sunlight in the shafts (as the water scatters it towards us).
const OCEAN_SHAFT_LIGHT: vec3f = vec3f(0.030, 0.115, 0.140);

// Azimuth (0 straight ahead: the camera looks down -z) and elevation of a direction.
fn ocean_angles(d: vec3f) -> vec2f {
  return vec2f(atan2(d.x, -d.z), asin(clamp(d.y, -1.0, 1.0)));
}

// The water's own light by elevation: near-black below, deep blue ahead, teal towards the
// light above, and the surface's glow overhead (the bright window to the sky).
fn ocean_depthLight(el: f32) -> vec3f {
  let abyss = vec3f(0.0004, 0.0016, 0.0045);
  let deep = vec3f(0.0016, 0.0085, 0.0210);
  let mid = vec3f(0.0058, 0.0330, 0.0630);
  let upper = vec3f(0.0240, 0.1150, 0.1600);
  var c = mix(abyss, deep, smoothstep(-0.95, -0.38, el));
  c = mix(c, mid, smoothstep(-0.42, 0.02, el));
  c = mix(c, upper, smoothstep(-0.05, 0.55, el));
  return c + vec3f(0.06, 0.20, 0.24) * pow(smoothstep(0.0, 1.2, el), 2.0);
}

// Sun shafts: beams fanning down from the surface above (a little ahead), swaying; they fade
// with depth and flicker as the surface moves (0 between them, up to ~1.3 in the brightest).
fn ocean_shafts(d: vec3f, t: f32) -> f32 {
  let e1 = normalize(cross(OCEAN_SUN, vec3f(0.0, 0.0, 1.0)));
  let e2 = cross(OCEAN_SUN, e1);
  let phi = atan2(dot(d, e2), dot(d, e1));
  let away = acos(clamp(dot(d, OCEAN_SUN), -1.0, 1.0));
  let sway = 0.5 * sin(t * 0.09) + 0.3 * sin(t * 0.153 + 1.0);
  var shafts = 0.55 * pow(0.5 + 0.5 * sin(phi * 9.0 + sway + t * 0.021), 7.0);
  shafts += 0.40 * pow(0.5 + 0.5 * sin(phi * 15.0 - 0.7 * sway - t * 0.034 + 1.7), 9.0);
  shafts += 0.30 * pow(0.5 + 0.5 * sin(phi * 24.0 + 1.3 * sway + t * 0.047 + 4.2), 12.0);
  shafts += 0.22 * pow(0.5 + 0.5 * sin(phi * 37.0 - t * 0.061 + 2.6), 14.0);
  shafts *= 0.45 + 1.1 * ocean_fbm(vec2f(phi * 2.6 - t * 0.02, away * 1.5 - t * 0.05));
  return shafts * smoothstep(1.72, 0.9, away);
}

// Darker towards the sides and the depths, like light lost in the water.
fn ocean_vignette(az: f32, el: f32) -> f32 {
  return mix(1.0, 0.5, smoothstep(0.12, 0.6, abs(az))) * mix(0.55, 1.0, smoothstep(-0.5, -0.08, el));
}

fn globes_ocean(dirIn: vec3f, t: f32) -> vec3f {
  let d = normalize(dirIn);
  let a = ocean_angles(d);
  let az = a.x;
  let el = a.y;
  var c = ocean_depthLight(el);

  // Haze: slow currents of brighter and darker water drifting across.
  let haze = ocean_fbm(vec2f(az * 2.3 + t * 0.011, el * 3.1 + t * 0.004));
  let haze2 = ocean_fbm(vec2f(az * 5.1 - t * 0.017, el * 6.3 + 4.0));
  c *= 0.68 + 0.52 * haze + 0.18 * (haze2 - 0.5);
  c = mix(c, c * vec3f(0.80, 1.05, 1.12), smoothstep(0.35, 0.7, haze2)); // bluer pockets

  c += OCEAN_SHAFT_LIGHT * ocean_shafts(d, t);

  // The surface shimmering overhead.
  let sh = ocean_shimmer(vec2f(az * 7.0, el * 9.0 + t * 0.03), t * 0.32);
  c += vec3f(0.018, 0.060, 0.070) * sh * smoothstep(-0.12, 0.45, el);

  c *= ocean_vignette(az, el);

  // A soft glow behind the globe, so it stands clear of the water around it.
  let g = max(dot(d, globesGlow), 0.0);
  c += vec3f(0.020, 0.095, 0.130) * (0.55 * pow(g, 10.0) + 1.1 * pow(g, 45.0) + 0.9 * pow(g, 240.0));
  return min(c, vec3f(2.0));
}
`;
}

