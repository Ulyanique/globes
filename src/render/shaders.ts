// WGSL for the studio environment and the globe (glass + water) shading.
// These are injected into three.js materials through TSL's wgsl()/wgslFn().

import type { GlobeConfig, LightConfig } from '../config';
import { koiWGSL } from '../fish/koiWGSL';
import { clownShadeWGSL, clownWGSL } from '../fish/clownWGSL';
import { foodWGSL } from '../fish/FishFood';
import { kelpRenderWGSL } from '../kelp/kelpWGSL';
import { reefRenderWGSL } from '../reef/reefWGSL';
import { rtTraceWGSL } from '../rt/rtWGSL';
import { envWGSL, f, normalised, sunInWater, v3 } from './wgsl/env';
import { OCEAN_SUN, oceanWGSL } from './wgsl/ocean';
import { foamWGSL, type FoamLook } from './wgsl/foam';
import { splashWGSL } from './wgsl/splash';
import { opticsWGSL } from './wgsl/optics';
import { sandWGSL } from './wgsl/sand';
import { waterLightWGSL } from './wgsl/water';
import { fishLookWGSL, fishNearWGSL, fishTraceWGSL } from './wgsl/fish';
import { traceWGSL } from './wgsl/trace';
import { globeShadeWGSL } from './wgsl/shade';

export { envWGSL, sunInWater, OCEAN_SUN, oceanWGSL, globeShadeWGSL, type FoamLook };

/** Constants and helpers for the globe shader. */
/** withKoi: the koi pass's variant (traces the fish); the main pass leaves it out entirely, so
 *  the fish's (large) code costs nothing where it is not on screen. */
/** desktop: the globe on the desktop, which bends what is behind it (the wallpaper) instead of
 *  standing in the studio. */
/** withKelp: the kelp globe's variant (traces the kelp forest). */
/** withReef: the reef globe's variant (traces the anemone; shades the rock and coral sand). The
 *  kelp's and the reef's variants trace one ray a pixel and mark the pixels near an edge
 *  (GLOBES_EDGES) for a second pass that redraws them with a ray per sample. */
/** clarity: the water's absorption times this (the reef's water is clearer). */
/** withClown: the reef's second pass, which traces its clownfish too (its first pass only notes
 *  the pixels near them, as the plain pass does the koi's). */
/** rt: the device has hardware ray tracing (src/rt): the water march finds with it where along
 *  the way it may meet the water's surface or the bed, and takes its steps only there (else
 *  every step). */
/** foam: the sea foam globe's variant (its water froths, and it holds bubbles and foam): its
 *  water's colour (catalog.ts waterColour). */
export function globeHelpersWGSL(globe: GlobeConfig, light: LightConfig, withKoi: boolean, desktop = false, withKelp = false, withReef = false, clarity = 1, withClown = false, rt = false, foam: FoamLook | null = null): string {
  return /* wgsl */ `
const GLOBES_SUN_DIR_WATER: vec3f = ${v3(sunInWater(normalised(light.sunDirection)))};
const GLOBES_SAND_AMBIENT_WATER: vec3f = ${foam ? 'vec3f(0.07, 0.16, 0.12)' : 'vec3f(0.10, 0.19, 0.22)'};
const GLOBES_SAND_AMBIENT_AIR: vec3f = vec3f(0.32, 0.32, 0.36);
const GLOBES_R_OUT: f32 = ${f(globe.outerRadius)};
const GLOBES_R_IN: f32 = ${f(globe.innerRadius)};
const GLOBES_KOI: bool = ${withKoi};
const GLOBES_KELP: bool = ${withKelp};
const GLOBES_REEF: bool = ${withReef};
const GLOBES_CLOWN: bool = ${withClown};
const GLOBES_EDGES: bool = ${withKelp || withReef};
const GLOBES_FOAM: bool = ${foam !== null};
// Flakes of fish food (the koi's and the reef's globes; none in the kelp's).
const GLOBES_FOOD: bool = ${!withKelp};
const GLOBES_DESKTOP: bool = ${desktop};
const GLOBES_CAP_LEN: f32 = ${f(globe.capillaryLength)};
const GLOBES_CONTACT: f32 = ${f(globe.contactAngle)};
const GLOBES_IOR_GLASS: f32 = 1.5;
const GLOBES_IOR_WATER: f32 = 1.333;
const GLOBES_GLASS_ABS: vec3f = vec3f(0.30, 0.10, 0.12);
const GLOBES_WATER_EXT: vec3f = ${v3(light.waterAbsorption.map((a, i) => a * clarity * (foam?.colour[i] ?? 1)))};
// The light the water sends back of what it scatters (its glow), and the deep it shows in the
// surface from below: blue, or the sea foam globe's green.
const GLOBES_WATER_GLOW: vec3f = ${foam ? 'vec3f(0.006, 0.050, 0.040)' : 'vec3f(0.010, 0.060, 0.150)'};
const GLOBES_WATER_DEEP: vec3f = ${foam ? 'vec3f(0.006, 0.042, 0.036)' : 'vec3f(0.01, 0.05, 0.11)'};

${opticsWGSL()}
${sandWGSL()}
// ---- koi -----------------------------------------------------------------------------
${koiWGSL()}

// ---- clownfish (the reef's) ------------------------------------------------------------
${clownWGSL()}
${clownShadeWGSL()}

// ---- fish food ---------------------------------------------------------------------
${foodWGSL()}

${fishLookWGSL()}
${waterLightWGSL()}
${splashWGSL()}

${fishTraceWGSL()}
// ---- kelp ------------------------------------------------------------------------------
${kelpRenderWGSL()}

// ---- reef ------------------------------------------------------------------------------
${reefRenderWGSL()}${rt ? `\n${rtTraceWGSL()}` : ''}

${fishNearWGSL()}
${foam ? foamWGSL(foam) : ''}
${traceWGSL(rt, foam)}`;
}
