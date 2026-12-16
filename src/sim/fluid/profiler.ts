// Dev GPU timestamp-query profiler for FluidSim compute passes.

/** Dev profiling: the most passes timed in a frame. */
const PROFILE_PASSES = 256;

interface ProfilerState {
  set: GPUQuerySet;
  resolve: GPUBuffer;
  staging: GPUBuffer;
  busy: boolean;
  labels: string[];
  pending: string[] | null;
  /** Each stage of a substep timed on its own ('fine'). */
  fine: boolean;
}

export class GpuProfiler {
  /** Dev: GPU time per pass (ms, smoothed), when profiling is on. */
  readonly gpuTimes: Record<string, number> = {};
  private state: ProfilerState | null = null;

  constructor(private readonly device: GPUDevice) {}

  get fine(): boolean {
    return this.state?.fine ?? false;
  }

  /** Dev: time every compute pass on the GPU (timestamp queries); 'fine', each stage of the
   *  solver's substeps too. */
  setProfiling(on: boolean | 'fine'): void {
    if (!on) {
      if (this.state) {
        this.state.set.destroy();
        this.state.resolve.destroy();
        this.state.staging.destroy();
        this.state = null;
      }
      return;
    }
    if (this.state) {
      this.state.fine = on === 'fine';
      return;
    }
    if (!this.device.features.has('timestamp-query')) return;
    this.state = {
      set: this.device.createQuerySet({ type: 'timestamp', count: 2 * PROFILE_PASSES }),
      resolve: this.device.createBuffer({ size: 2 * PROFILE_PASSES * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
      staging: this.device.createBuffer({ size: 2 * PROFILE_PASSES * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      busy: false,
      labels: [],
      pending: null,
      fine: on === 'fine',
    };
  }

  beginPass(enc: GPUCommandEncoder, label: string): GPUComputePassEncoder {
    const p = this.state;
    if (!p || p.busy || p.labels.length >= PROFILE_PASSES) return enc.beginComputePass({ label });
    const k = p.labels.length;
    p.labels.push(label);
    return enc.beginComputePass({
      label,
      timestampWrites: { querySet: p.set, beginningOfPassWriteIndex: 2 * k, endOfPassWriteIndex: 2 * k + 1 },
    });
  }

  encode(enc: GPUCommandEncoder): void {
    const p = this.state;
    if (!p || p.busy || p.labels.length === 0) return;
    const n = 2 * p.labels.length;
    enc.resolveQuerySet(p.set, 0, n, p.resolve, 0);
    enc.copyBufferToBuffer(p.resolve, 0, p.staging, 0, n * 8);
    p.pending = p.labels;
    p.labels = [];
    p.busy = true;
  }

  startReadback(): void {
    const p = this.state;
    if (!p) return;
    p.labels = [];
    const labels = p.pending;
    if (!labels) return;
    p.pending = null;
    p.staging.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(p.staging.getMappedRange(0, labels.length * 16));
      const sums: Record<string, number> = {};
      labels.forEach((l, k) => {
        sums[l] = (sums[l] ?? 0) + Number(t[2 * k + 1] - t[2 * k]) / 1e6;
      });
      for (const [l, ms] of Object.entries(sums)) {
        this.gpuTimes[l] = this.gpuTimes[l] === undefined ? ms : this.gpuTimes[l] * 0.9 + ms * 0.1;
      }
      p.staging.unmap();
      p.busy = false;
    }).catch(() => {
      p.busy = false;
    });
  }
}
