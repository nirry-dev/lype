// Pillar 3 tests: Always-active episodic Recall on mail-free cycles, surprise salience boost (skipping GPU sensations),
// and two-tier hippocampal landmark-anchor decay protection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeSalienceBoost, consolidate, emptyMemory, strength } from '../server/memory.js';
import { Recall } from '../server/recall.js';

test('Recall activates on mail-free cycles using workbench notes, neighbor highlights, and recent diary', () => {
  const recall = new Recall({ store: {}, state: {} });
  recall.addCycle({
    n: 4,
    startedAt: '2026-12-20T00:00:00Z',
    monologue: 'I studied how curved voussoir masonry distributes load into riverbanks.',
    diary: 'Voussoir arches hold stone over water.',
    work: { kind: 'forage', query: 'stone arch', title: 'Voussoir', extract: 'Wedge stones carrying compressive load across a river arch.' },
    letters: [],
  });
  recall.addCycle({
    n: 5,
    startedAt: '2026-12-21T00:00:00Z',
    monologue: 'The neighboring meadow plaza gained a timber lantern pergola.',
    diary: 'Lantern pergola across the meadow.',
    letters: [],
  });

  // Mail-free cycle with active workbench topic matching c4
  const wbHits = recall.cue({
    letters: [],
    place: null,
    workbench: [{ title: 'Voussoir bridge', query: 'arch masonry', description: 'curved stone bridge load' }],
    recentThought: '',
    cycle: 20,
  });
  assert.ok(wbHits.length >= 1, 'workbench note triggers episodic recall without letters');
  assert.equal(wbHits[0].cycle, 4);

  // Mail-free cycle with neighbor highlight matching c5
  const nbHits = recall.cue({
    letters: [],
    place: null,
    workbench: [],
    neighbor: [{ name: 'Meadow Pergola', plaque: 'A timber lantern pergola on the plaza' }],
    recentThought: '',
    cycle: 20,
  });
  assert.ok(nbHits.some((h) => h.cycle === 5), 'neighbor structure triggers episodic recall without letters');
});

test('computeSalienceBoost rewards novelty and high chance-token surprise while ignoring GPU sensations', () => {
  const shelves = { people: [], world: [{ id: 'm1', text: 'Stone arches stand firm under compression.' }], moments: [] };
  const novelBoost = computeSalienceBoost({ text: 'Peat marshes absorb seasonal floodwaters slowly.' }, shelves, { measured: { chance: 3 } });
  const tempBoost = computeSalienceBoost({ text: 'The card stayed at 58 degrees Celsius tonight.' }, shelves, { measured: { chance: 5 } });
  assert.ok(novelBoost >= 0.1, `expected novel surprise boost, got ${novelBoost}`);
  assert.equal(tempBoost, 0, 'GPU temperature sensation never gets salience boosted');
});

test('two-tier landmark-anchor protection preserves standing-building memories under shelf pressure', () => {
  const mem = emptyMemory();
  mem.shelves.world = [
    { id: 'm1', text: 'Grand Kankakee Marsh wetland ecology.', weight: 0.65, born: 1, touched: 1, because: ['f1'], holds: ['t101'] },
    { id: 'm2', text: 'Unanchored fleeting note about pebbles.', weight: 0.65, born: 1, touched: 1, because: ['f2'] },
  ];
  assert.ok(
    strength(mem.shelves.world[0], 40, 36, { anchoredIds: new Set(['m1']) }) >
      strength(mem.shelves.world[1], 40, 36, { anchoredIds: new Set(['m1']) }),
    'anchored memory decays slower than unanchored memory of equal age/weight',
  );

  // Only 2 slots; newcomer should push out unanchored m2, NOT anchored m1!
  mem.today = [{ shelf: 'world', text: 'Fresh braided river terrace study.', weight: 0.45, cycle: 40, because: ['f3'] }];
  const res = consolidate(mem, 40, { shelfSize: 2, halfLifeCycles: 36, anchoredIds: new Set(['m1']) });
  assert.ok(mem.shelves.world.some((m) => m.id === 'm1'), 'anchored memory survived eviction');
  assert.ok(res.forgotten.some((m) => m.id === 'm2'), 'unanchored memory yielded the slot');
});
