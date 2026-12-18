import '@fontsource-variable/inter';
import './app/styles.css';
import { AppShell, type DesktopHost } from './app/AppShell';
import { deviceLostMessage, positiveParam, showError } from './app/bootstrap';
import { GLOBES } from './app/catalog';
import { FOV, createWorld, runWorld } from './app/world';
import { globeConfig, lightConfig, type LightConfig } from './config';
import { DeskMapping, loadDesk, type DesktopHostApi } from './desktop/desktopScene';

/** On the desktop: how much of its window's height the globe fills, and how far it may tilt
 *  (it swings about a point below it, and must stay inside its window). */
const DESKTOP_FILL = 0.66;
const DESKTOP_MAX_TILT = (18 * Math.PI) / 180;
/** On the desktop the water is clearer than in the studio (its absorption times this), so the
 *  view through it, small and upside down, shows. */
const DESKTOP_WATER_CLARITY = 0.5;

/** The app: the collection, one globe at a time. */
async function startApp(stage: HTMLElement, params: URLSearchParams, host: DesktopHost | null): Promise<void> {
  const start = AppShell.startIndex(params);
  const shell = new AppShell(stage, host, start);
  window.addEventListener('globes-device-lost', (event) => {
    const { retrying, message } = deviceLostMessage(event);
    if (retrying) shell.ui.toast(message, 2000);
    else showError(stage, message);
  });
  if (import.meta.env.DEV) Object.assign(window, { __globes: { shell } });
  try {
    const world = await createWorld(stage, params, { start: GLOBES[start], alpha: false, light: lightConfig, globe: globeConfig, desk: null });
    shell.attach(world.controller, world.setScene, world.specks, world.unsupported);
    // Test framing: offscreen readback should show the glass, not only the ocean backdrop.
    if (params.get('center') === '1') world.controller.placeAt(0, 0);
    // A right-click on the koi's or the reef's globe drops in a flake of food.
    world.renderer.domElement.addEventListener('pointerdown', (e) => {
      if (e.button === 2) world.spawnFood(e.clientX, e.clientY);
    });
    runWorld(world, params, {
      beforeRender: () => shell.frame(),
      firstFrame: () => {
        shell.start();
        world.warmPipelines();
      },
    });
  } catch (err) {
    console.error(err);
    const raw = err instanceof Error ? err.message : String(err);
    const hint = /webgpu/i.test(raw) ? ' Try a recent Chromium-based browser or the Globes desktop app.' : '';
    shell.ui.fail(raw + hint);
  }
}

/** A globe on the desktop: clear around the globe, bending the wallpaper behind it. */
async function startDesktop(stage: HTMLElement, params: URLSearchParams, host: DesktopHostApi): Promise<void> {
  document.documentElement.classList.add('desktop');
  const id = params.get('globe') ?? 'water';
  const entry = GLOBES.find((g) => g.id === id && !g.comingSoon) ?? GLOBES[0];
  const info = await host.desktopScene();
  if (!info) throw new Error('The desktop could not be read.');
  const desk = await loadDesk(info);
  // ?debugbg: paint the wallpaper behind the page as the desktop shows it.
  if (params.has('debugbg')) {
    stage.style.background = `url(${await desk.url()}) ${desk.crop.x - info.window.x}px ${desk.crop.y - info.window.y}px / ${desk.crop.width}px ${desk.crop.height}px no-repeat`;
    window.addEventListener('pagehide', () => desk.revokeUrl(), { once: true });
  }
  window.addEventListener('globes-device-lost', (event) => {
    showError(stage, deviceLostMessage(event).message);
  });

  const fov = (FOV * Math.PI) / 180;
  const distance = 1 / Math.sin(Math.atan(DESKTOP_FILL * Math.tan(fov / 2)));
  // ?deskClarity=<k>: scales the water's absorption on the desktop (tuning).
  const clarity = positiveParam(params.get('deskClarity'), DESKTOP_WATER_CLARITY);
  const world = await createWorld(stage, params, {
    start: entry,
    alpha: true,
    light: { ...lightConfig, waterAbsorption: lightConfig.waterAbsorption.map((a) => a * clarity) as LightConfig['waterAbsorption'] },
    globe: { ...globeConfig, maxTilt: DESKTOP_MAX_TILT },
    desk: desk.texture,
  });
  world.controller.zoomEnabled = false;
  world.controller.zoomTo(distance, true);
  world.controller.placeAt(0);

  // ?deskDepth=<radii>: how far behind the globe the desktop lies (tuning).
  const deskDepth = params.has('deskDepth') ? positiveParam(params.get('deskDepth'), NaN) : NaN;
  const mapping = new DeskMapping(desk, Number.isFinite(deskDepth) ? deskDepth : undefined);
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    void host.showDesktopMenu(entry.id);
  });
  runWorld(world, params, {
    beforeRender: () => {
      mapping.update(world.camera, world.controller.center);
      world.globe.setDesktopView(mapping.toTexture, mapping.plane);
    },
    firstFrame: () => world.renderer.domElement.classList.add('is-live'),
  });
}

const params = new URLSearchParams(location.search);
const stage = document.getElementById('stage') as HTMLElement;
const host = window.globesHost ?? null;

if (params.get('mode') === 'desktop' && host) {
  startDesktop(stage, params, host).catch((err: unknown) => {
    console.error('[globes] desktop globe failed:', err);
    showError(stage, err instanceof Error ? err.message : String(err));
  });
} else {
  void startApp(stage, params, host);
}
