// Kelp grove layout, plant scatter, and blade outline helpers.

import { add, cross, dot, len, mul, sub, unit as norm, type Vec3 } from '../math/vec3';


export const BLADE_ROWS = 7;

/** Where the kelp grows: groves (a centre on the bed, globe frame; spread; fronds per plant). */
export const GROVES: { x: number; z: number; spread: number; plants: number[] }[] = [
  { x: -0.36, z: -0.12, spread: 0.17, plants: [3, 2, 2, 1] },
  { x: 0.3, z: 0.16, spread: 0.12, plants: [3, 1, 2] },
  { x: 0.1, z: -0.5, spread: 0.1, plants: [2, 2] },
  { x: 0.6, z: -0.22, spread: 0, plants: [1] },
  { x: -0.16, z: 0.43, spread: 0, plants: [1] },
];

export interface Plant {
  x: number;
  z: number;
  fronds: number[];
}

/** Scatters plants across their groves, keeping them clear of each other and the glass. */
export function plantsOf(rand: () => number, bed: number): Plant[] {
  const plants: Plant[] = [];
  for (const g of GROVES) {
    for (const count of g.plants) {
      let x = g.x;
      let z = g.z;
      for (let attempt = 0; attempt < 24; attempt++) {
        const a = rand() * Math.PI * 2;
        const r = g.spread * Math.sqrt(rand());
        x = g.x + Math.cos(a) * r;
        z = g.z + Math.sin(a) * r;
        const clear = plants.every((p) => Math.hypot(p.x - x, p.z - z) > 0.075) && Math.hypot(x, z) < bed - 0.14;
        if (clear) break;
      }
      const fronds = Array.from({ length: count }, () => (rand() < 0.22 ? 0.58 + 0.3 * rand() : 0.98 + 0.36 * rand()));
      plants.push({ x, z, fronds });
    }
  }
  return plants;
}

/** A blade's half width at u (0 stalk .. 1 tip), as a fraction of its largest. */
export function bladeShape(u: number, widest: number, stalk: number): number {
  if (u < widest) return stalk + (1 - stalk) * Math.sin((Math.min(Math.max(u, 0), 1) / widest) * Math.PI * 0.5);
  return Math.max(Math.cos((Math.min((u - widest) / (1 - widest), 1) * Math.PI) / 2), 0) ** 0.8;
}

/** Rest half width of a blade's cloth at row r, as a fraction of its largest. */
export function bladeRowWidth(r: number, widest: number, stalk: number): number {
  const u = r / (BLADE_ROWS - 1);
  const h = 0.5 / (BLADE_ROWS - 1);
  return 1.04 * Math.max(bladeShape(u, widest, stalk), bladeShape(Math.max(u - h, 0), widest, stalk), bladeShape(Math.min(u + h, 1), widest, stalk), 0.12);
}

export interface BladeSpec {
  frond: number;
  attach: number;
  azimuth: number;
  angle: number;
  length: number;
  halfWidth: number;
  widest: number;
  stalk: number;
  bladders: number;
  stalkLength: number;
  seed: number;
  nodes: Vec3[];
}

/** Places blades and pneumatocysts at irregular spacings along a single frond stipe, plus its tip blade. */
export function generateFrondBlades(
  frondIndex: number,
  links: readonly number[],
  length: number,
  stipeNodes: number,
  rand: () => number,
): BladeSpec[] {
  const blades: BladeSpec[] = [];
  const stations: number[] = [];
  let along = 0;
  for (let i = 0; i < stipeNodes; i++) {
    along += links[i];
    stations.push(along);
  }
  const nodeAt = (arc: number): number => {
    let node = 1;
    while (node < stipeNodes - 1 && stations[node] < arc) node++;
    return node;
  };
  let arc = 0.08 + 0.06 * rand();
  let azimuth = rand() * Math.PI * 2;
  const used = new Set<number>();
  while (arc < length - 0.06) {
    const pair = rand() < 0.18;
    for (let k = 0; k < (pair ? 2 : 1); k++) {
      let node = nodeAt(arc);
      if (used.has(node)) node = Math.min(node + 1, stipeNodes - 2);
      if (used.has(node)) continue;
      used.add(node);
      const young = Math.sqrt(Math.max(0, 1 - arc / length));
      const bl = (0.13 + 0.15 * rand() ** 1.3) * (0.55 + 0.45 * young);
      const r = rand();
      const bladders = young < 0.35 && r < 0.25 ? 0 : r < 0.62 ? 1 : r < 0.88 ? 2 : 3;
      blades.push({
        frond: frondIndex,
        attach: node,
        azimuth: azimuth + (k ? Math.PI * (0.6 + 0.5 * rand()) : 0),
        angle: 0.25 + 0.8 * rand(),
        length: bl,
        halfWidth: bl * (0.09 + 0.08 * rand()),
        widest: 0.2 + 0.25 * rand(),
        stalk: 0.08 + 0.14 * rand(),
        bladders,
        stalkLength: 0.01 + 0.009 * bladders + 0.006 * rand(),
        seed: rand(),
        nodes: [],
      });
    }
    azimuth += Math.PI * (0.4 + 1.2 * rand());
    arc += 0.035 + 0.1 * rand() ** 1.6;
  }
    blades.push({
      frond: frondIndex,
      attach: stipeNodes - 1,
      azimuth,
      angle: 0.05,
      length: 0.13 + 0.06 * rand(),
      halfWidth: 0.014 + 0.006 * rand(),
      widest: 0.35 + 0.15 * rand(),
      stalk: 0.25,
      bladders: 0,
    stalkLength: 0.008,
    seed: rand(),
    nodes: [],
  });
  return blades;
}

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
