// Pure angular steering, banking, speed/drag, and tail-beat kinematics for Koi.

import { approach, clamp, dot, len, norm, sub, wrap, type Vec3 } from '../math/vec3';

export type KoiState = 'cruise' | 'glide' | 'hover' | 'burst' | 'escape' | 'feed';

export interface KoiSteerInput {
  dt: number;
  time: number;
  state: KoiState;
  tl: number;
  head: Vec3;
  heading: Vec3;
  want: Vec3;
  urgency: number;
  airAbove: number;
  foodPoint: Vec3 | null;
  yaw: number;
  yawRate: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  speed: number;
  activity: number;
  freq: number;
  phase: number;
  amp: number;
}

export interface KoiSteerOutput {
  yaw: number;
  yawRate: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  speed: number;
  activity: number;
  freq: number;
  phase: number;
  amp: number;
}

/** Advances koi turning rates, banking roll, thrust/drag speed, and tail-beat wave parameters. */
export function stepKoiSteering(s: KoiSteerInput): KoiSteerOutput {
  const { dt, time, state, tl: TL, head, heading: h, want, urgency, airAbove, foodPoint } = s;
  const wantYaw = Math.atan2(want[2], want[0]);
  let wantPitch = clamp(Math.asin(clamp(want[1], -1, 1)), -0.6, 0.6);
  if (airAbove > 0.05) wantPitch = Math.min(wantPitch, -0.35);
  const yawErr = wrap(wantYaw - s.yaw);
  const feeding = state === 'feed';
  const minRadius = state === 'burst' ? 0.1 * TL : state === 'escape' ? 0.22 * TL : feeding ? 0.16 * TL : (0.38 - 0.16 * urgency) * TL;
  const maxRate = Math.min(
    state === 'burst' ? 7 : state === 'escape' ? 3.5 : feeding ? 2.8 : 1.5 + 1.5 * urgency,
    Math.max(0.5, (s.speed + 0.04 * TL) / minRadius),
  );
  const gain = state === 'burst' ? 6 : state === 'escape' ? 3 : feeding ? 2.6 : 1.4 + 1.6 * urgency;
  const angAcc = state === 'burst' ? 45 : state === 'escape' ? 10 : feeding ? 8 : 1.8 + 6 * urgency;
  const rateTarget = clamp(yawErr * gain, -maxRate, maxRate);
  const yawRate = s.yawRate + clamp(rateTarget - s.yawRate, -angAcc * dt, angAcc * dt);
  const yaw = wrap(s.yaw + yawRate * dt);
  const urgentPitch = state === 'escape' ? 1 : urgency;
  const pitchMax = 0.7 + 1.1 * urgentPitch;
  const pitchAcc = 2.2 + 6 * urgentPitch;
  const pitchRateTarget = clamp((wantPitch - s.pitch) * (1.4 + 1.6 * urgentPitch), -pitchMax, pitchMax);
  const pitchRate = s.pitchRate + clamp(pitchRateTarget - s.pitchRate, -pitchAcc * dt, pitchAcc * dt);
  const pitch = clamp(s.pitch + pitchRate * dt, -0.65, 0.65);
  const bank = clamp(0.5 * yawRate * Math.min(s.speed / (0.5 * TL), 1.5), -0.3, 0.3);
  const roll = approach(s.roll, bank, dt, 0.3);

  const cruise = 0.5 * TL;
  let vTarget = 0;
  switch (state) {
    case 'cruise': vTarget = (0.42 + 0.14 * Math.sin(time * 0.37)) * TL; break;
    case 'glide': vTarget = 0; break;
    case 'hover': vTarget = 0.06 * TL; break;
    case 'burst': vTarget = 1.45 * TL; break;
    case 'escape': vTarget = 1.25 * TL; break;
    case 'feed': {
      const d = foodPoint ? len(sub(foodPoint, head)) : 0;
      const ahead = foodPoint ? dot(norm(sub(foodPoint, head)), h) : 1;
      vTarget = clamp(0.9 * d, 0.1 * TL, 0.85 * TL) * (0.45 + 0.55 * clamp(ahead, 0, 1));
      break;
    }
  }
  let speed = s.speed;
  if (state === 'glide') speed *= Math.exp(-dt * (0.55 + (0.9 * speed) / TL));
  else {
    const fast = state === 'burst' || state === 'escape';
    speed = approach(speed, vTarget, dt, vTarget > speed ? (fast ? 0.12 : 0.7) : state === 'hover' ? 0.6 : 1.1);
  }
  speed = Math.max(speed, 0.05 * TL);
  const actTarget =
    state === 'glide'
      ? 0
      : state === 'hover'
        ? 0.07
        : clamp((0.22 * speed) / cruise + (0.9 * Math.max(vTarget - speed, 0)) / cruise, 0, 1);
  const activity = approach(s.activity, actTarget, dt, 0.2);
  const freq = approach(s.freq, 0.4 + (0.9 * speed) / TL + 1.8 * activity, dt, 0.25);
  const phase = s.phase + 2 * Math.PI * freq * dt;
  const amp = approach(s.amp, TL * (state === 'glide' ? 0.012 : 0.035 + 0.075 * activity), dt, state === 'glide' ? 0.5 : 0.2);

  return { yaw, yawRate, pitch, pitchRate, roll, speed, activity, freq, phase, amp };
}
