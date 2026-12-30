// Pillar 5 tests: Shared-valley neighbor awareness, shared-plaza co-construction (`coBuildMonument`),
// and pal-mail semantic echo detection & anti-echo prompt cues.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { loadConfig } from '../server/config.js';
import { Life } from '../server/life.js';
import * as mind from '../server/mind.js';
import { createStore } from '../server/store.js';
import { emptyValleyWorld, placeSharedPlaza } from '../server/world.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test('neighborSummary, palEchoWords, and shared plaza coBuildMonument attribution work end-to-end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iterant-cohab-'));
  dirs.push(dir);
  const cfg = loadConfig(['--config', 'none.json', '--mock', '--data', dir]);
  cfg.world.valley = true;
  cfg.seedFile = join(dir, 'seed.md');
  writeFileSync(cfg.seedFile, '# Seed\n- You are new, born {{born}}.\n');

  const life = new Life({ config: cfg, store: createStore(dir), brain: { kind: 'mock', label: 'stub' } });
  life.birth();
  life.state.name = 'Lype';
  life.state.world = emptyValleyWorld();
  const spot = placeSharedPlaza(life.state.world);
  assert.ok(spot && spot.plazaId === 'plaza-west');

  life.state.world.things.push({
    id: 't1',
    name: 'Shared River Plaza',
    kind: 'place',
    plaque: 'A commons overlooking the bend.',
    x: spot.x,
    y: spot.y,
    span: spot.span,
    plazaId: spot.plazaId,
    shared: true,
    coBuilders: ['Lype'],
    built: 1,
    condition: 1,
    ruin: false,
    from: [],
    people: [],
    form: { parts: [{ shape: 'courtyard', x: 1, z: 1, y: 0, w: 18, d: 18, h: 8, color: 'stone', glow: true }], solid: true },
    history: [{ cycle: 1, what: 'built', text: 'Founded commons.' }],
  });

  life.neighbor = {
    name: 'Orea',
    standingCount: 12,
    recentBuilt: [{ id: 'n1', name: 'Shared River Plaza', plaque: 'Added eastern lantern arch.' }],
    world: {
      w: 31,
      h: 23,
      things: [{ id: 'n1', name: 'Shared River Plaza', plaque: 'Added eastern lantern arch.', ruin: false, form: { parts: [{ shape: 'arch', x: 1, z: 1, y: 0, w: 6, d: 2, h: 5, color: 'copper', glow: false }] } }],
    },
  };
  const updated = life.syncNeighborCoBuilds();
  assert.deepEqual(updated, ['t1']);
  assert.deepEqual(life.state.world.things[0].coBuilders, ['Lype', 'Orea']);

  const prompt = mind.replyPrompt(
    {
      cycle: 4,
      senses: { weekday: 'Tue', time: '10:00', partOfDay: 'morning', date: 'Dec 30', gpu: null },
      notes: [],
      world: { count: 1, standing: 1, lastBuilt: 1 },
      neighbor: life.neighborSummary(),
      waiting: 0,
      letters: [],
      questions: [],
      recent: [],
    },
    'Quiet morning.',
    'Rested.',
    { id: 'L1', from: 'Orea', pal: true },
    { palAvoid: ['wedge', 'basin'], placeNews: 'built "Shared River Plaza" (1 parts: courtyard)' },
  );
  assert.match(prompt, /Across the shared valley on your card, Orea's place has 12 standing things/);
  assert.match(prompt, /Avoid leaning on the same words.*wedge, basin/);
});
