// Pure helpers shared by app and desktop startup (volume calculation, probe flow, query parsing,
// error presentation, and refracted food-drop ray math).

import type { SimConfig } from '../config';

/** Parses a positive finite numeric query parameter, returning fallback otherwise. */
export function positiveParam(raw: string | null, fallback: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** The water line (as a fraction of the sphere, sand included, below it at rest) of a globe
 *  that holds `water` times as much water as the standard fill. */
export function fillFor(cfg: SimConfig, radius: number, water = 1): number {
  const cap = (h: number) => (Math.PI * h * h * (3 * radius - h)) / 3;
  const sphere = (4 / 3) * Math.PI * radius ** 3;
  const sand = cap(radius + cfg.sandLevel);
  const standard = (cfg.fillFraction * sphere - sand) * water + sand;
  return Math.min(standard / sphere, 0.95);
}

/** The water flowing round the anemone's crown: the mean velocity at its probes that are in the
 *  water (sim frame), or null before the first reading. */
export function reefFlow(
  probes: Float32Array | null,
  start: number,
  count: number,
  iso: number,
): number[] | null {
  if (!probes) return null;
  const u = [0, 0, 0];
  let n = 0;
  for (let k = start; k < start + count; k++) {
    if (probes[4 * k + 3] < iso) continue;
    for (let a = 0; a < 3; a++) u[a] += probes[4 * k + a];
    n++;
  }
  return n > 0 ? u.map((v) => v / n) : null;
}

type Pt = [number, number, number];
const dot3 = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a: Pt): Pt => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const enterSphere = (o: Pt, d: Pt, rad: number): Pt | null => {
  const b = dot3(o, d);
  const disc = b * b - (dot3(o, o) - rad * rad);
  if (disc <= 0) return null;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] : null;
};
const refractRay = (d: Pt, n: Pt, eta: number): Pt | null => {
  const c = -dot3(n, d);
  const k = 1 - eta * eta * (1 - c * c);
  if (k < 0) return null;
  const s = eta * c - Math.sqrt(k);
  return norm3([d[0] * eta + n[0] * s, d[1] * eta + n[1] * s, d[2] * eta + n[2] * s]);
};

/** Traces a sight ray through the outer glass and inner water sphere (Snell's law) to pick where
 *  a right-clicked flake appears inside the globe, clamped inside 0.82 * innerRadius. */
export function refractedFoodPoint(
  origin: Pt,
  direction: Pt,
  center: Pt,
  outerRadius: number,
  innerRadius: number,
): Pt | null {
  const ro: Pt = [origin[0] - center[0], origin[1] - center[1], origin[2] - center[2]];
  const p0 = enterSphere(ro, direction, outerRadius);
  if (!p0) return null;
  const d1 = refractRay(direction, norm3(p0), 1 / 1.5);
  const p1 = d1 ? enterSphere(p0, d1, innerRadius) : null;
  const d2 = p1 && d1 ? refractRay(d1, norm3(p1), 1.5 / 1.333) : null;
  if (!p1 || !d2) return null;
  const t = Math.max(-dot3(p1, d2), 0.05);
  const p: Pt = [p1[0] + d2[0] * t, p1[1] + d2[1] * t, p1[2] + d2[2] * t];
  const r = Math.hypot(p[0], p[1], p[2]);
  const maxR = 0.82 * innerRadius;
  return r > maxR ? [(p[0] / r) * maxR, (p[1] / r) * maxR, (p[2] / r) * maxR] : p;
}

/** Shows a full-stage error message over or in place of the WebGPU canvas. */
export function showError(stage: HTMLElement, message: string): void {
  const el = document.createElement('div');
  el.className = 'globes-error';
  el.textContent = message;
  stage.replaceChildren(el);
}

/** Handles GPU device loss events dispatched by createDevice(). */
export function deviceLostMessage(event: Event): { retrying: boolean; message: string } {
  const retrying = !(event instanceof CustomEvent && event.detail?.retrying === false);
  return {
    retrying,
    message: retrying
      ? 'Graphics context was lost — reloading…'
      : 'The GPU stopped responding. Please reload or restart the app.',
  };
}
