import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { withVite } from './helpers.mjs';

const VALID_IDLE = new Set(['wave', 'swirl', 'sea', 'surge']);

describe('catalog and desktop allowlist', () => {
  it('defines unique, valid globes and keeps DESKTOP_GLOBES in sync', async () => {
    await withVite(async (load) => {
      const { GLOBES } = await load('/src/app/catalog.ts');
      const ids = GLOBES.map((g) => g.id);
      assert.equal(new Set(ids).size, ids.length, 'globe IDs must be unique');

      for (const g of GLOBES) {
        assert.ok(g.name.trim().length > 0, `${g.id} must have a name`);
        assert.ok(g.description.trim().length > 0, `${g.id} must have a description`);
        assert.ok(VALID_IDLE.has(g.idle), `${g.id} has invalid idle mode ${g.idle}`);
        if (g.water !== undefined) assert.ok(g.water > 0);
        if (g.clarity !== undefined) assert.ok(g.clarity > 0);
      }

      const mainSrc = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
      const match = mainSrc.match(/DESKTOP_GLOBES\s*=\s*new Set\(\[([^\]]+)\]\)/);
      assert.ok(match, 'DESKTOP_GLOBES must be defined in electron/main.mjs');
      const desktopIds = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
      const activeIds = GLOBES.filter((g) => !g.comingSoon).map((g) => g.id).sort();
      assert.deepEqual(desktopIds, activeIds);
    });
  });
});
