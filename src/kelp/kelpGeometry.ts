// Kelp grove layout, plant scatter, and blade outline helpers.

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
