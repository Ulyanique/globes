// Shared WGSL formatting helpers, studio lighting, sun refraction, and ACES inverse.

import type { LightConfig } from '../../config';

export const f = (x: number) => x.toFixed(6);
export const v3 = (v: readonly number[]) => `vec3f(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;

export function normalised(v: readonly number[]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Direction the sunlight arrives from inside calm water (refracted at a level surface). */
export function sunInWater(toSun: [number, number, number]): [number, number, number] {
  const eta = 1 / 1.333;
  const d = [-toSun[0], -toSun[1], -toSun[2]]; // travelling direction
  const cosI = -d[1];
  const k = 1 - eta * eta * (1 - cosI * cosI);
  const t = [eta * d[0], eta * d[1] + (eta * cosI - Math.sqrt(k)), eta * d[2]];
  return normalised([-t[0], -t[1], -t[2]]);
}

/** Procedural studio lighting plus the sun, HDR linear. Shared by the background and all
 *  reflections. */
export function envWGSL(light: LightConfig): string {
  const sun = normalised(light.sunDirection);
  return /* wgsl */ `
const GLOBES_SUN_DIR: vec3f = ${v3(sun)};
const GLOBES_SUN_IRR: vec3f = ${v3(light.sunIrradiance)};

// Where the soft glow behind the globe lies (set by each entry point from a uniform: it
// follows where the globe stands in the app's layout).
var<private> globesGlow: vec3f = vec3f(0.0, -0.119145, -0.992877);

fn globes_sky(dirIn: vec3f) -> vec3f {
  let d = normalize(dirIn);
  let y = d.y;

  // Deep indigo cyclorama, darker towards the zenith and the floor.
  let zenith = vec3f(0.006, 0.008, 0.028);
  let horizon = vec3f(0.035, 0.040, 0.115);
  let ground = vec3f(0.006, 0.006, 0.016);
  var c = mix(horizon, zenith, smoothstep(0.0, 0.8, y));
  c = mix(ground, c, smoothstep(-0.45, 0.02, y));

  // Soft luminous haze behind the globe (the camera looks down -z): a broad dim halo
  // and a tight bright core that mostly shines through the glass and water.
  let g = max(dot(d, globesGlow), 0.0);
  c += vec3f(0.30, 0.36, 0.80) * (0.22 * pow(g, 10.0) + 0.55 * pow(g, 60.0) + 1.4 * pow(g, 400.0));

  // A large, soft overhead light (no edges): gives the glass a natural sheen.
  let over = max(dot(d, normalize(vec3f(-0.25, 1.0, 0.35))), 0.0);
  c += vec3f(0.55, 0.58, 0.70) * (0.35 * pow(over, 3.0) + 0.9 * pow(over, 12.0));
  return c;
}

// Studio plus the sun: a disc ~0.5 degrees across whose radiance integrates to its irradiance.
fn globes_env(dirIn: vec3f) -> vec3f {
  let d = normalize(dirIn);
  return globes_sky(d) + GLOBES_SUN_IRR * (13000.0 * smoothstep(0.99994, 0.99997, dot(d, GLOBES_SUN_DIR)));
}
`;
}

// three.js's ACES filmic tone mapping (renderer.toneMapping, exposure 1), as rows. The desktop
// globe runs it backwards on what it shows of the desktop.
const ACES_IN = [
  [0.59719, 0.35458, 0.04823],
  [0.076, 0.90834, 0.01566],
  [0.0284, 0.13383, 0.83777],
];
const ACES_OUT = [
  [1.60475, -0.53108, -0.07367],
  [-0.10208, 1.10813, -0.00605],
  [-0.00327, -0.07276, 1.07602],
];

function inverse3(m: number[][]): number[][] {
  const [[a, b, c], [d, e, g], [h, i, k]] = m;
  const A = e * k - g * i;
  const B = -(d * k - g * h);
  const C = d * i - e * h;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * k - c * i) / det, (b * g - c * e) / det],
    [B / det, (a * k - c * h) / det, -(a * g - c * d) / det],
    [C / det, -(a * i - b * h) / det, (a * e - b * d) / det],
  ];
}

/** A matrix given as rows, as a WGSL constructor (which takes columns). */
const m3 = (m: number[][]): string => `mat3x3f(${[0, 1, 2].map((c) => [0, 1, 2].map((r) => f(m[r][c])).join(', ')).join(', ')})`;

export const ACES_INVERSE_WGSL = /* wgsl */ `
const GLOBES_ACES_IN_INV: mat3x3f = ${m3(inverse3(ACES_IN))};
const GLOBES_ACES_OUT_INV: mat3x3f = ${m3(inverse3(ACES_OUT))};
// The tone mapper backwards: the linear colour it turns into c. (Its curve, per channel:
// (v^2 + 0.0245786 v - 0.000090537) / (0.983729 v^2 + 0.983729 * 0.432951 v + 0.238081).)
fn globes_untonemap(c: vec3f) -> vec3f {
  let y = clamp(GLOBES_ACES_OUT_INV * clamp(c, vec3f(0.0), vec3f(0.985)), vec3f(0.0), vec3f(0.985));
  let A = 1.0 - 0.983729 * y;
  let B = 0.0245786 - 0.983729 * 0.432951 * y;
  let C = -0.000090537 - 0.238081 * y;
  let v = (-B + sqrt(max(B * B - 4.0 * A * C, vec3f(0.0)))) / (2.0 * A);
  return max(GLOBES_ACES_IN_INV * v, vec3f(0.0)) * 0.6;
}`;
