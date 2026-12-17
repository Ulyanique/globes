// Kelp stipe tracing, resting blade node placement, and primitive packing helpers.

import { add, cross, dot, len, mul, sub, unit as norm, type Vec3 } from '../math/vec3';
import { BLADE_ROWS, bladeRowWidth, type BladeSpec } from './kelpGeometry';

export interface KelpPrimCounts {
  stipeNodes: number;
  stipeSubdiv: number;
  bladeNodes: number;
  bladeRows: number;
  bladeCols: number;
  stalkPiece: number;
  primStipe: number;
  primBladder: number;
  primBlade: number;
}

/** Packs stipe segment pieces, blade stalks, bladders, and cloth patches into a uint32 primitive list. */
export function buildKelpPrimitives(
  frondCount: number,
  blades: readonly BladeSpec[],
  bladeBase: number,
  c: KelpPrimCounts,
): Uint32Array {
  const prims: number[] = [];
  for (let f = 0; f < frondCount; f++) {
    for (let i = 1; i < c.stipeNodes; i++) {
      for (let piece = 0; piece < c.stipeSubdiv; piece++) {
        prims.push(c.primStipe, f * c.stipeNodes + i - 1, f * c.stipeNodes + i, f | (piece << 16));
      }
    }
  }
  blades.forEach((b, j) => {
    const first = bladeBase + j * c.bladeNodes;
    const attach = b.frond * c.stipeNodes + b.attach;
    prims.push(c.primStipe, attach, first, b.frond | (c.stalkPiece << 16));
    for (let k = 0; k < b.bladders; k++) {
      prims.push(c.primBladder, attach, first, j | (k << 16) | (b.bladders << 20));
    }
    for (let r = 0; r < c.bladeRows - 1; r++) {
      for (let col = 0; col < 2; col++) {
        prims.push(c.primBlade, first + 1 + r * c.bladeCols + col, first, j | (r << 16) | (col << 24));
      }
    }
  });
  return new Uint32Array(prims);
}

/** Populates each blade's resting node chain out from its stipe attachment inside the glass. */
export function populateBladeNodes(
  blades: readonly BladeSpec[],
  fronds: readonly { nodes: readonly Vec3[] }[],
  stipeNodes: number,
  radius: number,
): void {
  for (const b of blades) {
    const st = fronds[b.frond].nodes;
    const i = b.attach;
    const t = norm(sub(st[Math.min(i + 1, stipeNodes - 1)], st[Math.max(i - 1, 0)]));
    const ref: Vec3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const s1 = norm(cross(t, ref));
    const s2 = cross(t, s1);
    const out = add(mul(s1, Math.cos(b.azimuth)), mul(s2, Math.sin(b.azimuth)));
    const dir = norm(add(mul(t, Math.cos(b.angle)), mul(out, Math.sin(b.angle))));
    let width = cross(t, out);
    width = norm(sub(width, mul(dir, dot(width, dir))));
    const base = add(st[i], mul(dir, b.stalkLength));
    b.nodes.push(base);
    const seg = b.length / (BLADE_ROWS - 1);
    for (let r = 0; r < BLADE_ROWS; r++) {
      let c = add(base, mul(dir, r * seg));
      const rc = len(c);
      if (rc > radius - 0.03) c = mul(c, (radius - 0.03) / rc);
      const hw = b.halfWidth * bladeRowWidth(r, b.widest, b.stalk);
      b.nodes.push(sub(c, mul(width, hw)), c, add(c, mul(width, hw)));
    }
  }
}

/** Traces a frond stipe upward from its holdfast anchor, arching along the water surface and glass. */
export function traceFrondStipe(
  anchor: Vec3,
  initialDir: Vec3,
  initialHeading: number,
  length: number,
  burial: number,
  stipeNodes: number,
  waterLevel: number,
  radius: number,
  rand: () => number,
): { nodes: Vec3[]; links: number[]; radii: number[] } {
  let dir = initialDir;
  let heading = initialHeading;
  const first = burial + 0.006;
  const rest = (length - first) / (stipeNodes - 2);
  const nodes: Vec3[] = [anchor];
  const links = [0];
  let p = anchor;
  const top = waterLevel - 0.018;
  const rMax = radius - 0.04;
  for (let i = 1; i < stipeNodes; i++) {
    const l = i === 1 ? first : rest;
    if (i > 1 && p[1] > top - 0.16) {
      const want: Vec3 = [Math.cos(heading), 0, Math.sin(heading)];
      const c = Math.max(-1, Math.min(1, dot(dir, want)));
      const turn = Math.min(Math.acos(c), 0.2);
      if (turn > 1e-4) {
        const perp = norm(sub(want, mul(dir, c)));
        dir = norm(add(mul(dir, Math.cos(turn)), mul(perp, Math.sin(turn))));
      }
    }
    let q = add(p, mul(dir, l));
    q[1] = Math.min(q[1], top);
    const r = len(q);
    if (r > rMax) {
      q = mul(q, rMax / r);
      const s = Math.sign(dir[0] * -q[2] + dir[2] * q[0]) || 1;
      heading = Math.atan2(q[0] * s, -q[2] * s);
      dir = [Math.cos(heading), 0, Math.sin(heading)];
    }
    nodes.push(q);
    links.push(l);
    p = q;
  }
  const stout = 0.8 + 0.45 * rand();
  const radii: number[] = [];
  for (let i = 0; i < stipeNodes; i++) radii.push((0.0058 - 0.0026 * (i / (stipeNodes - 1))) * stout);
  return { nodes, links, radii };
}
