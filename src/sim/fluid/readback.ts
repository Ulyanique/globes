// GPU-to-CPU stats, water probe, centroid, and RT-region readback helpers for FluidSim.

import { READBACK_RT, READBACK_SIZE, type StagingSlot } from './buffers';
import { PROBES } from './params';
import type { KoiSense } from '../../fish/Koi';

export interface ParsedFluidReadback {
  maxSpeed: number;
  sense: KoiSense;
  rtCount: number;
}

/** Parses one mapped READBACK_SIZE staging buffer into maxSpeed, KoiSense, and RT region count. */
export function parseFluidReadback(all: ArrayBuffer, time: number): ParsedFluidReadback {
  const maxSq = new Float32Array(all, 0, 4)[0];
  const pr = new Float32Array(all, 16, PROBES * 8);
  const probes = new Float32Array(PROBES * 4);
  const sand = new Float32Array(PROBES);
  for (let k = 0; k < PROBES; k++) {
    probes.set(pr.subarray(8 * k, 8 * k + 4), 4 * k);
    sand[k] = pr[8 * k + 4];
  }
  const ca = new Int32Array(all, 16 + PROBES * 32, 4);
  const count = Math.max(1, ca[3]);
  const sense: KoiSense = {
    probes,
    sand,
    centroid: [ca[0] / 256 / count, ca[1] / 256 / count, ca[2] / 256 / count],
    time,
  };
  const rtCount = new Uint32Array(all, READBACK_RT, 4)[2];
  return { maxSpeed: Math.sqrt(Math.max(0, maxSq)), sense, rtCount };
}

/** Copies solver stats, probes, centroid, and optional RT counts into the next idle staging slot. */
export function encodeFluidReadback(
  enc: GPUCommandEncoder,
  staging: StagingSlot[],
  buffers: Record<string, GPUBuffer>,
  rtCounts: GPUBuffer | null,
  time: number,
): StagingSlot | null {
  const slot = staging.find((s) => !s.busy);
  if (!slot) return null;
  slot.busy = true;
  slot.time = time;
  enc.copyBufferToBuffer(buffers.stats, 0, slot.buffer, 0, 16);
  enc.copyBufferToBuffer(buffers.probeOut, 0, slot.buffer, 16, PROBES * 32);
  enc.copyBufferToBuffer(buffers.centroidAcc, 0, slot.buffer, 16 + PROBES * 32, 16);
  if (rtCounts) enc.copyBufferToBuffer(rtCounts, 0, slot.buffer, READBACK_RT, 16);
  return slot;
}

/** Maps a pending staging slot asynchronously and delivers the parsed readback. */
export function startFluidReadback(
  slot: StagingSlot,
  onResult: (result: ParsedFluidReadback) => void,
): Promise<void> {
  return slot.buffer
    .mapAsync(GPUMapMode.READ)
    .then(() => {
      const result = parseFluidReadback(slot.buffer.getMappedRange(0, READBACK_SIZE), slot.time);
      onResult(result);
      slot.buffer.unmap();
      slot.busy = false;
    })
    .catch(() => {
      slot.busy = false;
    });
}
