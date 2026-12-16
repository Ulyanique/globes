import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { applyUrlOverrides, simConfig } from '../src/config.ts';

const originalLocation = globalThis.location;
after(() => {
  if (originalLocation === undefined) delete globalThis.location;
  else globalThis.location = originalLocation;
});

function withSearch(search) {
  globalThis.location = { search };
  return applyUrlOverrides(simConfig);
}

describe('applyUrlOverrides', () => {
  it('returns defaults when no overrides are given', () => {
    assert.deepEqual(withSearch(''), simConfig);
  });

  it('rejects NaN, Infinity, and empty values', () => {
    const out = withSearch('?res=&ppc=NaN&sor=Infinity&damp=-Infinity&flip=abc&iters=');
    assert.equal(out.gridRes, simConfig.gridRes);
    assert.equal(out.particlesPerCell, simConfig.particlesPerCell);
    assert.equal(out.sor, simConfig.sor);
    assert.equal(out.damping, simConfig.damping);
    assert.equal(out.flipRatio, simConfig.flipRatio);
    assert.equal(out.pressureIterations, simConfig.pressureIterations);
  });

  it('rounds and clamps gridRes to even [16, 256]', () => {
    assert.equal(withSearch('?res=15').gridRes, 16);
    assert.equal(withSearch('?res=4').gridRes, 16);
    assert.equal(withSearch('?res=95').gridRes, 96);
    assert.equal(withSearch('?res=9999').gridRes, 256);
  });

  it('clamps solver parameters into safe numerical ranges', () => {
    const low = withSearch('?ppc=0&iters=-10&flip=-1&fill=0&sor=0&damp=-5&minw=-0.5');
    assert.equal(low.particlesPerCell, 1);
    assert.equal(low.pressureIterations, 0);
    assert.equal(low.flipRatio, 0);
    assert.equal(low.fillFraction, 0.05);
    assert.equal(low.sor, 0.01);
    assert.equal(low.damping, 0);
    assert.equal(low.minOpenFace, 0);

    const high = withSearch('?ppc=8.6&iters=24.4&flip=2&fill=1.5&sor=2.5&minw=3');
    assert.equal(high.particlesPerCell, 9);
    assert.equal(high.pressureIterations, 24);
    assert.equal(high.flipRatio, 1);
    assert.equal(high.fillFraction, 0.95);
    assert.equal(high.sor, 1.99);
    assert.equal(high.minOpenFace, 1);
  });
});
