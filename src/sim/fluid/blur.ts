// Separable 7-tap binomial blur for the water density field (extracted from FluidSim.ts).

/** The density grid blurred by a separable 7-tap binomial ([1 6 15 20 15 6 1] / 64), from the
 *  splat's sums, into `field` (the solver's free surface), and on a frame's last substep into the
 *  3D texture too (the renderer's, and the frame's other readers'). In one pass: a workgroup walks
 *  a 16 x 16 column BLUR_RUN voxels along z, blurring each z slice of it along x and y (a tile of
 *  the slice in workgroup memory), and along z the last seven of those, each thread keeping its
 *  own. (In two passes, along x and y into a grid and then along z out of it, it took twice as
 *  long: the grid between went out to memory and came back.) */
const BLUR_TAPS = `(a(-3) + a(3)) * 0.015625 + (a(-2) + a(2)) * 0.09375 + (a(-1) + a(1)) * 0.234375 + a(0) * 0.3125`;
/** Voxels along z a workgroup of the blur walks. */
export const BLUR_RUN = 64;

/** format: the density texture's, where the blur writes it too. */
export function blurWGSL(format: GPUTextureFormat | null): string {
  const along = (f: string) => BLUR_TAPS.replace(/a\((-?\d)\)/g, (_, d: string) => f.replace('D', d));
  return /* wgsl */ `
@group(0) @binding(1) var<storage, read> src: array<u32>;
@group(0) @binding(2) var<storage, read_write> field: array<f32>;
${format !== null ? `@group(0) @binding(3) var dst: texture_storage_3d<${format}, write>;` : ''}

const BLUR_RUN: i32 = ${BLUR_RUN};

// A 16 x 16 tile of a z slice with 3 voxels round it, then that blurred along x (all its rows).
var<workgroup> tileIn: array<f32, 484>;
var<workgroup> tileX: array<f32, 352>;

@compute @workgroup_size(16, 16, 1)
fn blur(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_id) lid: vec3u,
        @builtin(local_invocation_index) li: u32) {
  let m = i32(P.renderN);
  let x0 = i32(wid.x) * 16 - 3;
  let y0 = i32(wid.y) * 16 - 3;
  let z0 = i32(wid.z) * BLUR_RUN;
  // (A column wholly far outside the glass: its density is nought, as it was left.)
  let lo = P.origin + vec3f(f32(x0 + 3), f32(y0 + 3), f32(z0 - 3)) * P.renderVoxel;
  if (farOutside(clamp(vec3f(0.0), lo, lo + vec3f(16.0, 16.0, f32(BLUR_RUN + 6)) * P.renderVoxel))) { return; }
  let p = vec2i(x0 + 3 + i32(lid.x), y0 + 3 + i32(lid.y));
  let r = (i32(lid.y) + 3) * 16 + i32(lid.x);
  // This thread's voxel in the last seven slices, blurred along x and y (the oldest first).
  var a0 = 0.0;
  var a1 = 0.0;
  var a2 = 0.0;
  var a3 = 0.0;
  var a4 = 0.0;
  var a5 = 0.0;
  var a6 = 0.0;
  for (var z = z0 - 3; z < z0 + BLUR_RUN + 3; z++) {
    // (Nought outside the grid, and where the slice's tile is wholly far outside the glass.)
    var xy = 0.0;
    let tile = P.origin + vec3f(f32(x0 + 3), f32(y0 + 3), f32(z)) * P.renderVoxel;
    if (z >= 0 && z < m && !farOutside(clamp(vec3f(0.0), tile, tile + vec3f(16.0, 16.0, 1.0) * P.renderVoxel))) {
      for (var k = li; k < 484u; k += 256u) {
        let q = vec3i(x0 + i32(k % 22u), y0 + i32(k / 22u), z);
        var v = 0.0;
        if (all(q >= vec3i(0)) && all(q < vec3i(m))) { v = f32(src[u32(q.x + m * (q.y + m * q.z))]) * (P.renderNorm / 65536.0); }
        tileIn[k] = v;
      }
      workgroupBarrier();
      for (var k = li; k < 352u; k += 256u) {
        let row = i32(k / 16u) * 22 + i32(k % 16u) + 3;
        tileX[k] = ${along('tileIn[row + D]')};
      }
      workgroupBarrier();
      xy = ${along('tileX[r + D * 16]')};
    }
    a0 = a1;
    a1 = a2;
    a2 = a3;
    a3 = a4;
    a4 = a5;
    a5 = a6;
    a6 = xy;
    // Seven slices in: the voxel three slices back, blurred along z.
    let zo = z - 3;
    if (zo >= z0 && zo < m && all(p < vec2i(m)) && !farOutside(P.origin + (vec3f(f32(p.x), f32(p.y), f32(zo)) + vec3f(0.5)) * P.renderVoxel)) {
      let v = ${BLUR_TAPS.replace(/a\((-?\d)\)/g, (_, d: string) => `a${Number(d) + 3}`)};
      field[u32(p.x + m * (p.y + m * zo))] = v;
      ${format !== null ? 'textureStore(dst, vec3u(u32(p.x), u32(p.y), u32(zo)), vec4f(v, 0.0, 0.0, 1.0));' : ''}
    }
  }
}
`;
}
