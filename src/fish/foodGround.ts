// Reef-globe coral, rock, and anemone-crown contact detection for settling FishFood flakes.

import { add, dot, len, mul, norm, sub, type Vec3 } from '../math/vec3';
import { buildCorals } from '../reef/corals';
import { rockHeight } from '../reef/rock';
import type { Crown } from './Clownfish';

/** What a flake can settle on in the reef globe besides the sand (globe frame). */
export class ReefGround {
  private readonly segs: Float32Array;
  private readonly count: number;

  constructor(private readonly crown: Crown) {
    const c = buildCorals();
    this.segs = c.segs;
    this.count = c.count;
  }

  /** If the flake (globe frame, radius r) rests on something here: the point it rests at, and
   *  the surface's normal. */
  contact(g: Vec3, r: number): { at: Vec3; normal: Vec3 } | null {
    // The crown of tentacles: on their tips (sinking onto them; one drifting past lower down,
    // beside the anemone, goes on down).
    const f = this.crown.foot;
    const rho = Math.hypot(g[0] - f[0], g[2] - f[2]);
    if (rho < 0.44) {
      const top = f[1] + this.crown.height(rho) + 0.004;
      if (g[1] < top && g[1] > top - 0.03) return { at: [g[0], top, g[2]], normal: [0, 1, 0] };
    }
    const rock = rockHeight(g[0], g[2]) + 0.002;
    if (g[1] < rock) return { at: [g[0], rock, g[2]], normal: [0, 1, 0] };
    const s = this.segs;
    for (let i = 0; i < this.count; i++) {
      const a: Vec3 = [s[8 * i], s[8 * i + 1], s[8 * i + 2]];
      const b: Vec3 = [s[8 * i + 4], s[8 * i + 5], s[8 * i + 6]];
      const ab = sub(b, a);
      const t = Math.min(Math.max(dot(sub(g, a), ab) / Math.max(dot(ab, ab), 1e-12), 0), 1);
      const c = add(a, mul(ab, t));
      const rad = s[8 * i + 3] + (s[8 * i + 7] - s[8 * i + 3]) * t;
      const d = sub(g, c);
      const dl = len(d);
      if (dl < rad + 0.25 * r) {
        const n = norm(d);
        return { at: add(c, mul(n, rad + 0.25 * r)), normal: n };
      }
    }
    return null;
  }
}
