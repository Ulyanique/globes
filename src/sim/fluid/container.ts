// Shared rock-bed, sand-surface, and solid-container pass encoder for FluidSim init & restart.

import { cellGroups, faceGroups, sandGroups, type Dispatch } from './dispatch';

export function encodeContainerBuild(
  enc: GPUCommandEncoder,
  buffers: Record<string, GPUBuffer>,
  sandN: number,
  s: number,
  n: number,
  run: (pass: GPUComputePassEncoder, name: string, groups: Dispatch) => void,
): void {
  const sg = sandGroups(sandN);
  const rock = enc.beginComputePass({ label: 'container geometry' });
  run(rock, 'rockBed', sg);
  rock.end();
  enc.copyBufferToBuffer(buffers.rockTop, 0, buffers.rockPrev, 0, buffers.rockTop.size);
  const pass = enc.beginComputePass({ label: 'container geometry' });
  run(pass, 'sandSurface', sg);
  run(pass, 'sandExtend', sg);
  run(pass, 'solidFaces', faceGroups(s));
  run(pass, 'initCells', cellGroups(n));
  pass.end();
}
