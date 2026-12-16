// Dev diagnostics readback for FluidSim (density, divergence, and wall-band statistics).

import { particleBuffers } from './kernels';
import { PARTICLE_FLOATS } from './params';

export interface FluidDebugContext {
  device: GPUDevice;
  buffers: Record<string, GPUBuffer>;
  cur: number;
  n: number;
  s: number;
  faceCount: number;
  cellCount: number;
  particleCount: number;
  radius: number;
  h: number;
  lastSubsteps: number;
  maxSpeed: number;
}

/** Dev diagnostics: reads solver state back and summarises density and divergence. */
export async function readFluidDebugStats(ctx: FluidDebugContext): Promise<Record<string, number | string>> {
  const d = ctx.device;
  const read = async (buf: GPUBuffer, size: number): Promise<ArrayBuffer> => {
    const st = d.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = d.createCommandEncoder();
    enc.copyBufferToBuffer(buf, 0, st, 0, size);
    d.queue.submit([enc.finish()]);
    await st.mapAsync(GPUMapMode.READ);
    const out = st.getMappedRange().slice(0);
    st.unmap();
    st.destroy();
    return out;
  };
  const { n, s, faceCount: F, cellCount: C } = ctx;
  const b = ctx.buffers;
  const counts = new Uint32Array(await read(b.cellCount, C * 4));
  const types = new Uint32Array(await read(b.cellType, C * 4));
  const vel = new Float32Array(await read(b.velNew, 3 * F * 4));
  const fw = new Float32Array(await read(b.faceW, 3 * F * 4));
  const pos = new Float32Array(await read(particleBuffers(b, ctx.cur).pos, ctx.particleCount * PARTICLE_FLOATS * 4));
  const fi = (i: number, j: number, k: number) => i + s * (j + s * k);
  let fluid = 0, interior = 0, interiorParticles = 0, cut = 0, cutParticles = 0, maxCount = 0;
  let divSq = 0, divMax = 0;
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = i + n * (j + n * k);
    if (types[c] !== 1) continue;
    fluid++;
    const w = [fw[fi(i, j, k)], fw[fi(i + 1, j, k)], fw[F + fi(i, j, k)], fw[F + fi(i, j + 1, k)], fw[2 * F + fi(i, j, k)], fw[2 * F + fi(i, j, k + 1)]];
    const u = [vel[fi(i, j, k)], vel[fi(i + 1, j, k)], vel[F + fi(i, j, k)], vel[F + fi(i, j + 1, k)], vel[2 * F + fi(i, j, k)], vel[2 * F + fi(i, j, k + 1)]];
    const div = w[1] * u[1] - w[0] * u[0] + w[3] * u[3] - w[2] * u[2] + w[5] * u[5] - w[4] * u[4];
    divSq += div * div;
    divMax = Math.max(divMax, Math.abs(div));
    maxCount = Math.max(maxCount, counts[c]);
    if (w.every((x) => x >= 1)) { interior++; interiorParticles += counts[c]; } else { cut++; cutParticles += counts[c]; }
  }
  let wallBand = 0, minY = 1e9, maxY = -1e9, ySum = 0;
  const band = ctx.radius - 0.75 * ctx.h;
  for (let p = 0; p < ctx.particleCount; p++) {
    const x = pos[PARTICLE_FLOATS * p], y = pos[PARTICLE_FLOATS * p + 1], z = pos[PARTICLE_FLOATS * p + 2];
    if (Math.hypot(x, y, z) > band) wallBand++;
    minY = Math.min(minY, y); maxY = Math.max(maxY, y); ySum += y;
  }
  return {
    particles: ctx.particleCount,
    fluidCells: fluid,
    interiorCells: interior,
    interiorMeanCount: +(interiorParticles / Math.max(1, interior)).toFixed(3),
    cutCells: cut,
    cutMeanCount: +(cutParticles / Math.max(1, cut)).toFixed(3),
    maxCount,
    divRms: +Math.sqrt(divSq / Math.max(1, fluid)).toExponential(3),
    divMax: +divMax.toExponential(3),
    wallBandFraction: +(wallBand / ctx.particleCount).toFixed(4),
    meanY: +(ySum / ctx.particleCount).toFixed(4),
    minY: +minY.toFixed(4),
    maxY: +maxY.toFixed(4),
    substeps: ctx.lastSubsteps,
    maxSpeed: +ctx.maxSpeed.toFixed(3),
  };
}
