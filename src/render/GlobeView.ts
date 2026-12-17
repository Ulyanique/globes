// three.js side of the globe: a sphere mesh whose material ray-traces the glass and
// ray-marches the simulated water density. In the app it stands in the deep ocean
// (OceanBackdrop.ts), whose map it bends; on the desktop it bends the wallpaper behind it
// instead, and is clear around it.

import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  positionWorld,
  texture,
  texture3D,
  uniform,
  varying,
} from 'three/tsl';
import type { GlobeConfig, LightConfig } from '../config';
import type { KelpForest } from '../kelp/KelpForest';
import type { Reef } from '../reef/Reef';
import { FluidSim, SURFACE_ISO } from '../sim/FluidSim';
import { TLAS_PARAM } from '../rt/rt';
import { TlasBinding } from '../rt/tlasBinding';
import { createGlobePassMaterial, type GlobePass } from './globeMaterials';
import { buildGlobeTextureBindings } from './globeTextures';

/** Where the backdrop's soft glow lies (a direction from the camera): behind the globe, where
 *  it rests in the middle of the view. Shared by the backdrop, its map and the globe, so the
 *  glass bends what surrounds it. */
export const envGlow = uniform(new THREE.Vector3(0, -0.12, -1).normalize());


/** Which globe shader is drawn: the plain one (and the koi's pass), the kelp globe's, the reef's,
 *  the sea foam globe's. */
export type GlobeVariant = 'plain' | 'kelp' | 'reef' | 'foam';

export class GlobeView {
  readonly mesh: THREE.Group;
  /** The plain globe's pass, the koi's (it redraws the pixels near the fish), and the kelp and
   *  reef globes' two each (their own variants, tracing the forest or the anemone: one ray a
   *  pixel, then one a sample where the first passed near an edge). */
  private readonly mainMesh: THREE.Mesh;
  private readonly koiMesh: THREE.Mesh;
  private readonly kelpMesh: THREE.Mesh;
  private readonly kelpAAMesh: THREE.Mesh;
  private readonly reefMesh: THREE.Mesh;
  private readonly reefAAMesh: THREE.Mesh;
  /** The sea foam globe's pass (the plain pass's, with its own water and its foam). */
  private readonly foamMesh: THREE.Mesh;
  /** MSAA is on and a pixel's rays can run one per sample (else one ray per pixel throughout). */
  private readonly perSample: boolean;
  private readonly uCenter = uniform(new THREE.Vector3());
  private readonly uRot = uniform(new THREE.Matrix3());
  // One pixel step in view-direction space.
  private readonly uAARight = uniform(new THREE.Vector3());
  private readonly uAAUp = uniform(new THREE.Vector3());

  /** x: water level at rest, y: scattering coefficient of the water (light shafts), z: angular
   *  size of a pixel, w: mote grid resolution. */
  readonly uLit = uniform(new THREE.Vector4());

  // On the desktop: globe space to wallpaper texture coordinates, and the desktop's plane.
  private readonly uDeskM = uniform(new THREE.Matrix4());
  private readonly uDeskPlane = uniform(new THREE.Vector4(0, 0, -1, -1e6));
  private readonly outerRadius: number;

  /** outside: what the glass bends. ocean: the app's backdrop map (OceanBackdrop); desktop: the
   *  wallpaper behind a globe on the desktop. */
  constructor(
    private readonly sim: FluidSim,
    globe: GlobeConfig,
    light: LightConfig,
    koiPose: GPUTexture,
    samplesPerPixel: number,
    outside: { ocean: THREE.Texture } | { desktop: THREE.Texture },
    kelp: KelpForest,
    reef: Reef,
    /** The clownfish's poses (a row each; their baked shapes are the sim's clownField). */
    clownPose: GPUTexture,
    /** How clear the reef globe's water is (catalog.ts clarity). */
    reefClarity = 1,
    /** The sea foam globe's water colour (catalog.ts waterColour). */
    foamColour: readonly number[] = [1, 1, 1],
  ) {
    const desktop = 'desktop' in outside ? outside.desktop : null;
    this.outerRadius = globe.outerRadius;
    this.uLit.value.set(sim.restLevel, light.shaftScatter, 0, sim.moteN);
    const o = sim.origin;
    const vol = uniform(new THREE.Vector4(o[0], o[1], o[2], 1 / (2 * sim.halfSize)));
    // x: iso level, y: march step, z: normal stencil offset, w: inward probe for the medium at the glass
    const v = sim.renderVoxel;
    const prm = uniform(new THREE.Vector4(SURFACE_ISO, 0.6 * v, 1.75 * v, 2.0 * v));
    const texBindings = buildGlobeTextureBindings(sim, koiPose, kelp, reef, clownPose);
    // (Linearly filtered, as three.js binds no sampler for a nearest-filtered texture.)
    const bg = 'desktop' in outside ? outside.desktop : outside.ocean;
    // On the ray tracing hardware (where the device has it: sim.rt), the shader traces the
    // simulation's scene, its top level bound through a stand-in texture.
    const rt = sim.rt;
    rt?.setMarch(prm.value.y);
    const tlas = rt ? new TlasBinding(sim.device, rt.tlas) : null;
    // Two passes over the same sphere. The main one has no koi code at all, so it stays lean;
    // it notes the pixels where any ray comes near the fish, in the depth buffer (1 there, 0
    // elsewhere). The koi pass traces the fish too, and its depth test (less, so the GPU can
    // reject whole tiles before shading) lets it run only on those pixels, which it redraws.
    const inputs = {
      camPos: cameraPosition,
      fragPos: positionWorld,
      fragCenter: positionWorld,
      center: this.uCenter,
      rot: this.uRot,
      vol,
      prm,
      aaRight: this.uAARight,
      aaUp: this.uAAUp,
      lit: this.uLit,
      bgTex: texture(bg),
      bgSamp: texture(bg),
      deskM: this.uDeskM,
      deskPlane: this.uDeskPlane,
      glow: envGlow,
      ...texBindings.base,
      ...(tlas ? { [TLAS_PARAM]: texture3D(tlas.texture) } : {}),
    };
    const samplePos = varying(positionWorld, 'v_samplePos').setInterpolation(
      THREE.InterpolationSamplingType.PERSPECTIVE,
      THREE.InterpolationSamplingMode.SAMPLE,
    );
    const perSample = samplesPerPixel >= 4;
    const koiInputs = perSample ? { ...inputs, fragPos: samplePos } : inputs;
    const reefGrid = texBindings.reefOverride;
    const ww = sim.whitewater;
    const foamInputs = texBindings.foamOverride;
    const onDesktop = desktop !== null;
    const matCtx = {
      globe,
      light,
      perSample,
      onDesktop,
      reefClarity,
      foamColour,
      foamLook: ww.look,
      inputs,
      koiInputs,
      reefGrid,
      foamInputs,
    };
    const makeMaterial = (pass: GlobePass, hardware = rt !== null): THREE.MeshBasicNodeMaterial =>
      createGlobePassMaterial(matCtx, pass, hardware);

    // Slightly larger than the glass so the analytic sphere is never clipped by tessellation.
    const geometry = new THREE.SphereGeometry(globe.outerRadius * 1.012, 128, 96);
    this.mesh = new THREE.Group();
    this.mainMesh = new THREE.Mesh(geometry, makeMaterial('main'));
    this.koiMesh = new THREE.Mesh(geometry, makeMaterial('koi'));
    this.kelpMesh = new THREE.Mesh(geometry, makeMaterial('kelp'));
    this.kelpAAMesh = new THREE.Mesh(geometry, makeMaterial('kelpAA'));
    this.reefMesh = new THREE.Mesh(geometry, makeMaterial('reef'));
    this.reefAAMesh = new THREE.Mesh(geometry, makeMaterial('reefAA'));
    this.foamMesh = new THREE.Mesh(geometry, makeMaterial('foam'));
    for (const m of [this.mainMesh, this.koiMesh, this.kelpMesh, this.kelpAAMesh, this.reefMesh, this.reefAAMesh, this.foamMesh]) m.frustumCulled = false;
    this.koiMesh.renderOrder = 1;
    this.kelpAAMesh.renderOrder = 1;
    this.reefAAMesh.renderOrder = 1;
    this.perSample = perSample;
    this.mesh.add(this.mainMesh, this.koiMesh, this.kelpMesh, this.kelpAAMesh, this.reefMesh, this.reefAAMesh, this.foamMesh);
    this.setVariant('plain');
    if (rt) {
      // Each pass's software twin, drawn while the water churns (RtScene.tracing).
      const passes: [THREE.Mesh, GlobePass][] = [[this.mainMesh, 'main'], [this.koiMesh, 'koi'], [this.kelpMesh, 'kelp'], [this.kelpAAMesh, 'kelpAA'], [this.reefMesh, 'reef'], [this.reefAAMesh, 'reefAA'], [this.foamMesh, 'foam']];
      this.tracers = {
        meshes: passes.map(([mesh]) => mesh),
        hardware: passes.map(([mesh]) => mesh.material as THREE.Material),
        software: passes.map(([, pass]) => makeMaterial(pass, false)),
        drawn: true,
      };
      if (import.meta.env.DEV) {
        this.setHardwareTracing = (on) => {
          this.allowHardware = on;
          this.chooseTracers();
        };
      }
    }
  }

  /** Where the device traces in hardware: each pass's materials, tracing in hardware and in
   *  software, and which of them are drawn. */
  private readonly tracers: { meshes: THREE.Mesh[]; hardware: THREE.Material[]; software: THREE.Material[]; drawn: boolean } | null = null;
  private allowHardware = true;

  /** Dev, where the device has hardware ray tracing: draws with it (true: while the water does
   *  not churn, as normal) or with the software tracer only (false), to compare the two on the
   *  same frame. */
  setHardwareTracing: ((on: boolean) => void) | null = null;

  /** Draws the passes with their hardware tracers while the sim builds its regions (until the
   *  software ones are ready to switch to, always), else with their software ones. */
  private chooseTracers(): void {
    const t = this.tracers;
    if (!t) return;
    const rt = this.sim.rt!;
    const hardware = this.allowHardware && (rt.current || !rt.canSwitch);
    if (hardware === t.drawn) return;
    t.drawn = hardware;
    t.meshes.forEach((mesh, i) => (mesh.material = hardware ? t.hardware[i] : t.software[i]));
  }

  /** Draws the kelp globe (its passes), the reef globe (its passes), the sea foam globe (its pass)
   *  or the others (the plain pass, and the koi's). */
  setVariant(v: GlobeVariant): void {
    this.foamMesh.visible = v === 'foam';
    this.kelpMesh.visible = v === 'kelp';
    this.kelpAAMesh.visible = v === 'kelp' && this.perSample;
    this.reefMesh.visible = v === 'reef';
    // (Always: it draws the clownfish, whose pixels the first pass marks.)
    this.reefAAMesh.visible = v === 'reef';
    this.mainMesh.visible = v === 'plain';
    this.koiMesh.visible = v === 'plain';
  }

  /** Builds pipelines ahead of time (their shaders are large), so no switch stalls: every
   *  globe's (the app opens on whichever was shown last), and where the device traces in
   *  hardware, every pass's software twin (only then may the renderer switch to them). */
  async precompile(renderer: THREE.WebGPURenderer, camera: THREE.Camera, scene: THREE.Scene): Promise<void> {
    const t = this.tracers;
    const jobs = [this.mainMesh, this.koiMesh, this.kelpMesh, this.kelpAAMesh, this.reefMesh, this.reefAAMesh, this.foamMesh].map((mesh): [THREE.Mesh, THREE.Material] => [mesh, mesh.material as THREE.Material]);
    t?.meshes.forEach((mesh, i) => jobs.push([mesh, t.software[i]]));
    for (const [mesh, material] of jobs) {
      const shown = mesh.visible;
      const drawn = mesh.material;
      mesh.visible = true;
      mesh.material = material;
      const done = renderer.compileAsync(mesh, camera, scene);
      mesh.visible = shown;
      mesh.material = drawn;
      await done;
    }
    if (t) this.sim.rt!.canSwitch = true;
  }

  /** On the desktop: where the desktop is (see globes_bg). */
  setDesktopView(toTexture: THREE.Matrix4, plane: THREE.Vector4): void {
    this.uDeskM.value.copy(toTexture);
    this.uDeskPlane.value.copy(plane);
  }

  update(center: THREE.Vector3, rotation: THREE.Matrix3, camera: THREE.PerspectiveCamera, heightPx: number): void {
    this.uCenter.value.copy(center);
    this.uRot.value.copy(rotation);
    this.mesh.position.copy(center);
    // Angular size of one pixel, along the camera's right and up axes.
    const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, heightPx);
    this.uAARight.value.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(pixel);
    this.uAAUp.value.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(pixel);
    this.uLit.value.z = pixel;
    this.uLit.value.x = this.sim.restLevel; // (it changes with the globe's water)
    // (A ray's path: to the globe, through it, and through it again after a turn at the surface.)
    this.sim.rt?.setView(pixel, camera.position.distanceTo(center) + 5 * this.outerRadius);
    this.chooseTracers();
  }
}
