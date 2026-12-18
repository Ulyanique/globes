// GPU buffer allocation and readback staging layout for FluidSim.

import { PARTICLE_FLOATS, PROBES, SORT_BLOCK } from './params';
import { seedSubdivisions, type SeedPlan } from './seed';

/** Readback: stats (16 B), probe samples, water centroid (16 B), the ray tracing regions' counts
 *  (16 B). */
export const READBACK_SLOTS = 3;
export const READBACK_RT = 16 + PROBES * 32 + 16;
export const READBACK_SIZE = READBACK_RT + 16;

export interface StagingSlot {
  buffer: GPUBuffer;
  busy: boolean;
  time: number;
}

export interface SimBufferLayout {
  capacity: number;
  n: number;
  faceCount: number;
  cellCount: number;
  renderN: number;
  sandN: number;
  causticN: number;
  lightN: number;
  moteN: number;
  moteCount: number;
  affineStrength: number;
  particlesPerCell: number;
  pressureTiles: number;
}

/** Allocates all solver storage buffers and readback staging slots, uploading initial sand/motes. */
export function createSimBuffers(
  device: GPUDevice,
  layout: SimBufferLayout,
  plan: SeedPlan,
): { buffers: Record<string, GPUBuffer>; staging: StagingSlot[] } {
  const P = layout.capacity;
  const F3 = 3 * layout.faceCount;
  const C = layout.cellCount;
  const M3 = layout.renderN ** 3;
  const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const make = (label: string, size: number, usage = STORAGE) =>
    device.createBuffer({ label, size: Math.max(16, size), usage });

  // (The affine velocities only where the particles carry them.)
  const affine = layout.affineStrength > 0 ? P * 48 : 16;
  const blocks = Math.ceil(layout.n / SORT_BLOCK) ** 3;
  const sub = seedSubdivisions(layout.particlesPerCell);
  const buffers: Record<string, GPUBuffer> = {
    pos: make('particle pos', P * PARTICLE_FLOATS * 4),
    vel: make('particle vel', P * PARTICLE_FLOATS * 4),
    affine: make('particle affine', affine),
    pos2: make('particle pos (sorted)', P * PARTICLE_FLOATS * 4),
    vel2: make('particle vel (sorted)', P * PARTICLE_FLOATS * 4),
    affine2: make('particle affine (sorted)', affine),
    sortSlot: make('particle sort slots', P * 8),
    blockCount: make('sort block counts', blocks * 4),
    // (Then the scan's workgroups' totals: sort.wgsl.)
    blockStart: make('sort block starts', (blocks + 1 + Math.ceil(blocks / 256)) * 4),
    accum: make('p2g accum', F3 * 8),
    cellCount: make('cell count', C * 4),
    cellRho: make('cell density', C * 4),
    velNew: make('grid vel', F3 * 4),
    velOld: make('grid vel old', F3 * 4),
    velTmp: make('grid vel tmp', F3 * 4),
    valid: make('face valid', F3 * 4),
    faceW: make('face weights', F3 * 4),
    cellFaceW: make('cell face weights', C * 8),
    cellType: make('cell type', C * 4),
    psi: make('pressure', C * 4),
    rhs: make('pressure rhs', C * 8),
    pressureTiles: make('pressure tiles', layout.pressureTiles * 4),
    stats: make('stats', 16),
    dens: make('density accum', M3 * 4),
    field: make('density field', M3 * 4),
    sandT: make('sand thickness', layout.sandN * layout.sandN * 4),
    sandT2: make('sand thickness (rotated)', layout.sandN * layout.sandN * 4),
    sandSum: make('sand totals', 16),
    sandOut: make('sand flux', layout.sandN * layout.sandN * 32),
    sandS: make('sand surface', layout.sandN * layout.sandN * 4),
    rockTop: make('rock top', layout.sandN * layout.sandN * 4),
    rockPrev: make('rock top before', layout.sandN * layout.sandN * 4),
    sandRest: make('sand at rest', layout.sandN * layout.sandN * 4),
    causticAcc: make('caustic photons', layout.causticN * layout.causticN * 12),
    causticPrev: make('caustic history', layout.causticN * layout.causticN * 16),
    probePos: make('probes', PROBES * 16, STORAGE | GPUBufferUsage.COPY_DST),
    probeOut: make('probe samples', PROBES * 32),
    centroidAcc: make('water centroid', 16),
    lightAcc: make('light photons', layout.lightN ** 3 * 4),
    motes: make('motes', layout.moteCount * 16),
    seedColumns: make('seed columns', (layout.n * sub) ** 2 * 8),
    moteCount: make('mote counts', layout.moteN ** 3 * 4),
    lightPrev: make('light history', layout.lightN ** 3 * 4),
  };
  device.queue.writeBuffer(buffers.motes, 0, plan.motes);
  device.queue.writeBuffer(buffers.sandT, 0, plan.sand);

  const staging: StagingSlot[] = Array.from({ length: READBACK_SLOTS }, (_, i) => ({
    buffer: device.createBuffer({
      label: `stats readback ${i}`,
      size: READBACK_SIZE,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }),
    busy: false,
    time: 0,
  }));
  return { buffers, staging };
}
