// WebGPU scene assembly and animation loop shared by app and desktop modes.

import * as THREE from 'three/webgpu';
import { GLOBES, type GlobeEntry } from './catalog';
import { unavailableGlobe } from './capabilities';
import { fillFor, positiveParam, reefFlow, refractedFoodPoint } from './bootstrap';
import {
  applyUrlOverrides,
  fishConfig,
  simConfig,
  type GlobeConfig,
  type LightConfig,
} from '../config';
import { CLOWN_PROBES } from '../fish/Clownfish';
import { Clownfishes } from '../fish/Clownfishes';
import { FishFood, type Feeder } from '../fish/FishFood';
import { Koi, type KoiEnv } from '../fish/Koi';
import { createDevice } from '../gpu/device';
import { GlobeController } from '../interaction/GlobeController';
import { KelpForest } from '../kelp/KelpForest';
import { Specks } from '../ocean/Specks';
import { REEF_PROBES, Reef } from '../reef/Reef';
import { GlobeView } from '../render/GlobeView';
import { OceanBackdrop } from '../render/OceanBackdrop';
import { sunInWater } from '../render/shaders';
import { FluidSim, SURFACE_ISO, fillHeight } from '../sim/FluidSim';
import { IdleWater } from '../sim/IdleWater';

/** The camera's field of view, top to bottom (degrees). A view narrower than this (width over
 *  height) widens it instead, so the globe keeps clear of the sides (a phone held upright). */
export const FOV = 30;
const NARROWEST = 0.75;
/** Phones and tablets get a lighter globe (a coarser grid, one ray per pixel, no supersampled
 *  canvas) unless the URL asks otherwise (?res=, ?aa=). */
const LITE = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 1000;
/** Specks drifting in the water around the globe (the app only; fewer on phones). */
const SPECKS = LITE ? 800 : 2000;

/** Where the creatures' probes of the water sit in FluidSim's list (PROBES): the koi's first,
 *  then the two clownfish's, then the anemone's. */
const CLOWN_PROBE_AT = 16;
const REEF_PROBE_AT = CLOWN_PROBE_AT + 2 * CLOWN_PROBES;
/** ...then the flakes of fish food (FOOD_MAX). */
const FOOD_PROBE_AT = REEF_PROBE_AT + REEF_PROBES;

export interface WorldOptions {
  /** The globe shown first. */
  start: GlobeEntry;
  /** A clear canvas (the desktop shows through around the globe). */
  alpha: boolean;
  light: LightConfig;
  globe: GlobeConfig;
  /** The wallpaper behind a globe on the desktop; null in the app. */
  desk: THREE.Texture | null;
}

/** The globe, its water and its koi, drawn into the stage. */
export async function createWorld(stage: HTMLElement, params: URLSearchParams, o: WorldOptions) {
  const device = await createDevice();

  // (Dev builds time the render pass on the GPU, for profiling.)
  const renderer = new THREE.WebGPURenderer({ device, antialias: true, alpha: o.alpha, trackTimestamp: import.meta.env.DEV });
  const stageSize = (): [number, number] => {
    const r = stage.getBoundingClientRect();
    return [Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height))];
  };
  if (o.alpha) renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  stage.prepend(renderer.domElement);
  await renderer.init();

  const cfg = applyUrlOverrides(LITE ? { ...simConfig, gridRes: 48 } : simConfig);
  const R = o.globe.innerRadius;
  const fill = (g: GlobeEntry) => fillFor(cfg, R, g.water);
  const light = { ...o.light, causticRays: Math.max(16, Math.round(positiveParam(params.get('caustics'), o.light.causticRays))) };
  const sim = new FluidSim(device, { ...cfg, fillFraction: fill(o.start) }, R, o.globe.outerRadius, light);
  const unsupported = (g: GlobeEntry): string | null => unavailableGlobe(
    g,
    device.limits.maxStorageBuffersPerShaderStage,
    device.limits.maxSampledTexturesPerShaderStage,
  );
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100);
  const controller = new GlobeController(renderer.domElement, camera, o.globe);
  const koiEnv = (): KoiEnv => ({
    radius: o.globe.innerRadius,
    level: sim.restLevel,
    sandLevel: cfg.sandLevel,
    gravity: controller.bodyAccel(cfg.gravity),
    iso: SURFACE_ISO,
  });
  const koi = new Koi(device, fishConfig, koiEnv());
  sim.koiPose = koi.texture;
  // The kelp forest, laid out for the kelp globe's water; simulated and drawn only there.
  const kelpGlobe = GLOBES.find((g) => g.kelp);
  const kelpLevel = -R + fillHeight(R, kelpGlobe ? fill(kelpGlobe) : cfg.fillFraction);
  const [sx, sy, sz] = o.light.sunDirection;
  const sl = Math.hypot(sx, sy, sz);
  const sunWater = sunInWater([sx / sl, sy / sl, sz / sl]);
  const kelp = new KelpForest(device, R, cfg.sandLevel, kelpLevel, sunWater, cfg.gravity);
  sim.kelp = kelp;
  // The reef: its anemone (the clownfish come later), simulated and drawn only in its globe. (Its
  // shadow goes into the same grid as the kelp's: one of them is in the water at a time.)
  const reef = new Reef(device, cfg.gravity, sunWater, kelp.shadeTexture);
  sim.reef = reef;
  // Its two clownfish, living in the anemone.
  const clowns = new Clownfishes(device, reef.data);
  sim.clownPose = clowns.texture;
  sim.rock = !!o.start.reef;
  sim.glass = o.globe;
  // Fish food (the koi's and the reef's globes): flakes dropped in with a right-click.
  const food = new FishFood();
  const idle = new IdleWater();
  await sim.init(Math.max(...GLOBES.map(fill)), GLOBES.map((g) => ({ fill: fill(g), rock: !!g.reef })));

  // In the app the globe stands in the deep ocean, specks drifting round it; on the desktop, in
  // front of the wallpaper.
  const scene = new THREE.Scene();
  const ocean = o.desk ? null : new OceanBackdrop(o.light);
  if (ocean) scene.backgroundNode = ocean.background as unknown as typeof scene.backgroundNode;
  const specks = ocean ? new Specks(SPECKS, o.light, ocean.time) : null;
  if (specks) scene.add(specks.mesh);

  // The picture takes the stage's shape and size, whatever they are: as many pixels as the
  // screen has (up to twice the CSS pixels), but no wider or taller than the GPU's textures go.
  const fit = (): void => {
    const [w, h] = stageSize();
    const most = device.limits.maxTextureDimension2D;
    renderer.setPixelRatio(Math.min(LITE ? 1 : Math.min(window.devicePixelRatio, 2), most / w, most / h));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = (2 * Math.atan(Math.tan((FOV * Math.PI) / 360) * Math.max(1, NARROWEST / camera.aspect)) * 180) / Math.PI;
    camera.updateProjectionMatrix();
  };
  fit();
  new ResizeObserver(fit).observe(stage);

  // ?aa=1 traces one ray per pixel instead of four (cheaper, aliased waterline).
  const samples = positiveParam(params.get('aa'), LITE ? 1 : 4);
  const globe = new GlobeView(sim, o.globe, o.light, koi.texture, samples, ocean ? { ocean: ocean.map.texture } : { desktop: o.desk! }, kelp, reef, clowns.texture, GLOBES.find((g) => g.reef)?.clarity, GLOBES.find((g) => g.foam)?.waterColour);
  const initial = unsupported(o.start) ? GLOBES[0] : o.start;
  globe.setVariant(initial.kelp ? 'kelp' : initial.reef ? 'reef' : initial.foam ? 'foam' : 'plain');
  scene.add(globe.mesh);
  // Before the first frame, settle the water and compile the opening scene; warm the gallery later.
  const settleRaw = params.has('settle') ? Number(params.get('settle')) : NaN;
  const settleSeconds = Number.isFinite(settleRaw) && settleRaw >= 0 ? settleRaw : undefined;
  // ?precompile=visible is a smoke-test shortcut; normal launches compile every globe to avoid switch stalls.
  await Promise.all([sim.settle(settleSeconds), globe.precompile(renderer, camera, scene, true).catch((err: unknown) => console.warn('[globes] initial precompile:', err))]);
  const warmPipelines = (): void => {
    if (params.get('precompile') === 'visible') return;
    const warm = (): void => { void globe.precompile(renderer, camera, scene).catch((err: unknown) => console.warn('[globes] background precompile:', err)); };
    if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 1200 });
    else window.setTimeout(warm, 100);
  };

  // What lives in the globe (the koi, or the kelp forest) and what its water does when left
  // alone. Another globe comes in with its own water, level and still (the switch happens out
  // of sight): none of the last one's swirl or slosh carries over.
  let shown = o.start;
  const setScene = (requested: GlobeEntry): void => {
    const g = unsupported(requested) ? GLOBES[0] : requested;
    koi.setVisible(g.koi);
    const kelpOn = !!g.kelp;
    if (kelpOn && !kelp.active) kelp.reset();
    kelp.active = kelpOn;
    const reefOn = !!g.reef;
    if (reefOn && !reef.active) {
      reef.reset();
      clowns.reset();
    }
    reef.active = reefOn;
    food.clear();
    food.enabled = g.koi || reefOn;
    food.setReef(reefOn ? clowns.crown : null);
    sim.clarity = g.clarity ?? 1;
    sim.waterColour = g.waterColour ?? [1, 1, 1];
    sim.foaming = !!g.foam;
    globe.setVariant(kelpOn ? 'kelp' : reefOn ? 'reef' : g.foam ? 'foam' : 'plain');
    if (g.id !== shown.id) {
      sim.startOver(fill(g), !!g.reef, controller.rotation.elements);
      idle.motion = g.idle;
    }
    shown = g;
  };
  idle.motion = o.start.idle;
  setScene(o.start);

  // The fish that eat the food in the globe shown.
  const feeders = (): Feeder[] => (reef.active ? clowns.fish : koi.visible ? [koi] : []);
  const advance = (dt: number): void => {
    controller.update(dt, cfg.gravity);
    for (const f of [koi, ...clowns.fish]) {
      f.food = null;
      f.gapeWant = 0;
    }
    const eaters = feeders();
    food.aim(eaters);
    // The water centroid is independent of koi probes; only a visible koi needs live tracking.
    if (koi.visible) {
      koi.update(dt, sim.koiSense, koiEnv());
      sim.setKoiProbes(koi.probePoints());
    }
    sim.koiVisible = koi.visible;
    if (reef.active) {
      const probes = sim.koiSense?.probes ?? null;
      const flow = reefFlow(probes, REEF_PROBE_AT, REEF_PROBES, SURFACE_ISO);
      const rotation = controller.rotation.elements;
      clowns.update(dt, probes, CLOWN_PROBE_AT, { rotation, gravity: controller.bodyAccel(cfg.gravity), iso: SURFACE_ISO, handled: controller.holding || controller.moving, flow });
      sim.setProbes(CLOWN_PROBE_AT, clowns.probePoints());
      reef.setFish(clowns.bodies, clowns.fish.length);
      reef.update(dt, rotation, flow);
      sim.setProbes(REEF_PROBE_AT, reef.probePoints(rotation));
    }
    food.update(dt, sim.koiSense?.probes ?? null, sim.koiSense?.sand ?? null, FOOD_PROBE_AT, { rotation: controller.rotation.elements, gravity: controller.bodyAccel(cfg.gravity), iso: SURFACE_ISO, radius: R }, eaters);
    sim.setProbes(FOOD_PROBE_AT, food.probePoints());
    food.write(device, reef.active ? clowns.texture : koi.texture);
    idle.update(dt, controller.holding || controller.moving, sim.koiSense);
    sim.currents = idle.stirring ? idle.currents : null;
    sim.step(dt, idle.withPush(controller.bodyAccel(cfg.gravity)), controller.omega, controller.rotation.elements);
  };

  // A flake of food where the pointer (client px) is over the water, refracted through glass & water.
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const spawnFood = (clientX: number, clientY: number): boolean => {
    if (!food.enabled) return false;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2);
    raycaster.setFromCamera(ndc, camera);
    const { origin, direction } = raycaster.ray;
    const c = controller.center;
    const pt = refractedFoodPoint(
      [origin.x, origin.y, origin.z],
      [direction.x, direction.y, direction.z],
      [c.x, c.y, c.z],
      o.globe.outerRadius,
      R,
    );
    return pt ? food.spawn(pt, feeders().length) : false;
  };

  return { device, renderer, camera, scene, cfg, sim, controller, koi, kelp, reef, clowns, food, idle, globe, globeRadius: o.globe.outerRadius, ocean, specks, setScene, advance, spawnFood, unsupported, warmPipelines };
}

export type World = Awaited<ReturnType<typeof createWorld>>;
export { runWorld } from './worldLoop';
