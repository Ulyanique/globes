import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

const saved = {
  document: globalThis.document,
  window: globalThis.window,
  matchMedia: globalThis.matchMedia,
  localStorage: globalThis.localStorage,
};

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete globalThis[k];
    else globalThis[k] = v;
  }
});

function installDomStubs(storedGlobe = null) {
  const makeEl = () => {
    const listeners = new Map();
    return {
      listeners,
      className: '',
      dataset: {},
      hidden: false,
      disabled: false,
      textContent: '',
      innerHTML: '',
      style: { display: '', setProperty() {} },
      append() {},
      remove() {},
      setAttribute() {},
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      removeEventListener(type, fn) {
        if (listeners.get(type) === fn) listeners.delete(type);
      },
      classList: { add() {}, remove() {}, toggle() {} },
      querySelector() {
        return makeEl();
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    };
  };
  const stage = makeEl();
  const winListeners = new Map();
  globalThis.document = { createElement: () => makeEl() };
  globalThis.window = {
    addEventListener(type, fn) {
      winListeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (winListeners.get(type) === fn) winListeners.delete(type);
    },
    clearTimeout() {},
    setTimeout: () => 0,
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.localStorage = {
    getItem: () => storedGlobe,
    setItem() {},
  };
  return { stage, stageListeners: stage.listeners, winListeners };
}

describe('AppShell', () => {
  it('resolves startIndex from query, then localStorage, then fallback 0', async () => {
    installDomStubs('reef');
    await withVite(async (load) => {
      const { AppShell } = await load('/src/app/AppShell.ts');
      assert.equal(AppShell.startIndex(new URLSearchParams('?globe=foam')), 4);
      assert.equal(AppShell.startIndex(new URLSearchParams('?globe=unknown')), 0);
      assert.equal(AppShell.startIndex(new URLSearchParams('')), 3);
    });
  });

  it('falls back from unsupported startup globes and blocks unavailable selections', async () => {
    const { stage } = installDomStubs();
    await withVite(async (load) => {
      const { AppShell } = await load('/src/app/AppShell.ts');
      const shell = new AppShell(stage, null, 2);
      const shown = [];
      const unsupported = (globe) => globe.id === 'kelp' ? 'Kelp needs more GPU storage buffers.' : null;
      shell.attach({ crossing: 10, zoomTo() {}, placeAt() {} }, (globe) => shown.push(globe.id), null, unsupported);
      assert.equal(shell.ui.activeIndex, 0);
      assert.deepEqual(shown, ['water']);
      shell.ui.setMode('gallery');
      shell.select(2);
      assert.equal(shell.ui.activeIndex, 0, 'unsupported selections should not change the active globe');
      shell.dispose();
    });
  });

  it('queues reversals, multi-step keyboard presses, and cancellations cleanly', async () => {
    const { stage, stageListeners, winListeners } = installDomStubs();
    await withVite(async (load) => {
      const { AppShell } = await load('/src/app/AppShell.ts');
      const shell = new AppShell(stage, null, 0);

      const swipes = [];
      let moveDone = null;
      let moveSwap = null;
      const controller = {
        moving: false,
        holding: false,
        turning: false,
        crossing: 10,
        zoomTo() {},
        placeAt() {},
        resetTurn() {},
        glideTo(_x, _s, done) {
          this.moving = true;
          moveDone = () => {
            this.moving = false;
            done?.();
          };
        },
        swipe(dir, _d, _s, _sh, onSwap, onDone) {
          swipes.push(dir);
          this.moving = true;
          moveSwap = onSwap;
          moveDone = () => {
            this.moving = false;
            onDone?.();
          };
        },
        restCircle: () => ({ x: 640, y: 360, r: 100 }),
        screenOutline: () => null,
      };

      shell.attach(controller, () => {}, null);
      shell.start();
      moveDone();

      // Reversing before halfway must still return to 0 after the outgoing swipe finishes.
      shell.select(1);
      shell.select(0);
      moveSwap();
      moveDone();
      assert.deepEqual(swipes, [-1, 1]);
      moveSwap();
      moveDone();
      assert.equal(shell.ui.activeIndex, 0);

      // Repeated ArrowRight presses queue past +1.
      const press = (key) => shell.onKey({ key, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {} });
      press('ArrowRight'); // 0 -> 1 (in flight)
      press('ArrowRight'); // queue 2
      press('ArrowRight'); // queue 3
      moveSwap();
      moveDone();
      assert.equal(shell.ui.activeIndex, 3);
      moveSwap();
      moveDone();

      // Stepping back to the currently incoming globe cancels the queued target.
      press('ArrowLeft'); // 3 -> 2 (in flight)
      press('ArrowLeft'); // queue 1
      press('ArrowRight'); // back to 2 (cancels queue)
      moveSwap();
      moveDone();
      assert.equal(shell.ui.activeIndex, 2);
      assert.equal(controller.moving, false);

      // Out-of-bounds presses do not disturb the queued target.
      press('ArrowRight'); // 2 -> 3
      press('ArrowRight'); // queue 4
      press('ArrowRight'); // ignored (5)
      press('ArrowLeft'); // cancels back to 3
      moveSwap();
      moveDone();
      assert.equal(shell.ui.activeIndex, 3);
      assert.equal(controller.moving, false);

      // Editable/input targets must not hijack arrow keys.
      let prevented = 0;
      const pressOn = (key, target) =>
        shell.onKey({ key, target, altKey: false, ctrlKey: false, metaKey: false, preventDefault() { prevented++; } });
      for (const target of [
        { tagName: 'INPUT' },
        { tagName: 'textarea' },
        { tagName: 'SELECT' },
        { tagName: 'DIV', isContentEditable: true },
      ]) {
        pressOn('ArrowLeft', target);
        pressOn('ArrowRight', target);
      }
      assert.equal(prevented, 0, 'arrow keys inside editable controls must not call preventDefault');
      assert.equal(shell.ui.activeIndex, 3);
      assert.equal(controller.moving, false);

      shell.dispose();
      assert.equal(winListeners.size, 0, 'dispose must remove window listeners');
      assert.equal(stageListeners.size, 0, 'dispose must remove stage listeners');
    });
  });
});
