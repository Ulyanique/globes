// Pair controller and shared pose texture for the reef's two clownfish.

import type { AnemoneData } from '../reef/anemone';
import { FISH_TEXELS } from '../reef/reefShared';
import { CLOWN_PROBES, Clownfish, Crown, type ReefFishEnv } from './Clownfish';
import { CLOWN_FISH } from './clownWGSL';
import { KOI_TEX_WIDTH } from './koiWGSL';

/** The pair, and their shared pose texture. */
export class Clownfishes {
  readonly texture: GPUTexture;
  readonly fish: Clownfish[];
  private readonly data = new Float32Array(KOI_TEX_WIDTH * 4 * CLOWN_FISH);
  readonly bodies = new Float32Array(FISH_TEXELS * 4 * CLOWN_FISH);
  /** The top of the anemone's crown of tentacles. */
  readonly crown: Crown;

  constructor(private readonly device: GPUDevice, anemone: AnemoneData) {
    const crown = new Crown(anemone);
    this.crown = crown;
    // A larger female, a smaller male.
    this.fish = [new Clownfish(0, 0.195, 31, crown), new Clownfish(1, 0.155, 47, crown)];
    this.fish[0].partner = this.fish[1];
    this.fish[1].partner = this.fish[0];
    this.fish[1].reset();
    this.texture = device.createTexture({
      label: 'clownfish poses',
      size: [KOI_TEX_WIDTH, CLOWN_FISH],
      format: 'rgba32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.write();
  }

  reset(): void {
    for (const f of this.fish) f.reset();
    this.write();
  }

  /** One frame: probes holds every creature's samples (FluidSim.koiSense.probes), this pair's
   *  from probe `first` on (CLOWN_PROBES each). */
  update(dt: number, probes: Float32Array | null, first: number, env: ReefFishEnv): void {
    this.fish.forEach((f, i) => {
      const at = (first + i * CLOWN_PROBES) * 4;
      f.update(dt, probes ? probes.subarray(at, at + CLOWN_PROBES * 4) : null, env);
    });
    this.write();
  }

  /** Probe points for both, in order. */
  probePoints(): Float32Array {
    const out = new Float32Array(CLOWN_PROBES * 4 * CLOWN_FISH);
    this.fish.forEach((f, i) => out.set(f.probePoints(), i * CLOWN_PROBES * 4));
    return out;
  }

  private write(): void {
    for (const f of this.fish) {
      f.writePose(this.data);
      f.body(this.bodies, f.row * FISH_TEXELS * 4);
    }
    this.device.queue.writeTexture({ texture: this.texture }, this.data, { bytesPerRow: KOI_TEX_WIDTH * 16 }, [KOI_TEX_WIDTH, CLOWN_FISH]);
  }
}
