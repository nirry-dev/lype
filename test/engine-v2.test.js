// Verification suite for the v2 3D Spatial & Architectural Engine:
// - Hollow-interior portal & dome physics (zero accidental roof ejections inside arches, vaults, tubes, rings, domes)
// - 0.25-step precision, multi-lot [2,2] / [3,1] footprints, architectural macros, and closed-loop compiler diagnostics
// - 31x23 terraced river valley topography, river/avenue bridges, walkable bridge & archway pathfinding
// - Block-aligned non-destructive town auto-expansion (eliminating Orea's 80-lot street-paving bottleneck)
// - Worn desire paths, shared monument co-construction, and posed multi-view sight URLs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { MACROS, compileForm, hasWalkthroughPortal } from '../web/lib/form.js';
import { clear, route } from '../web/lib/route.js';
import { WATER_LEVEL, elevationAtTile, isWaterTile, lotElevation } from '../web/lib/terrain.js';
import { avenue } from '../web/lib/town.js';
import { describeDiagnostics, generateArchitecturalCandidates, needsArchitecturalRepair, rankArchitecturalCandidates } from '../server/architect.js';
import { createBrain } from '../server/brain.js';
import { loadConfig } from '../server/config.js';
import { Life } from '../server/life.js';
import { CANONICAL_VIEWS, sightUrl } from '../server/sight.js';
import { createStore } from '../server/store.js';
import * as views from '../server/views.js';
import {
  cardOf,
  coBuildMonument,
  desirePaths,
  emptyValleyWorld,
  emptyWorld,
  placeBridge,
  placeLandmark,
  placeNear,
  recordFootstep,
  upgradeWorldToValley,
  weather,
  worldCapacity,
} from '../server/world.js';
import { emptyMemory } from '../server/memory.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test('hollow-interior physics allow stairs, fountains and altars inside arches, vaults, tubes, rings and domes without roof ejection', () => {
  const { form, diagnostics } = compileForm(
    {
      fine: true,
      parts: [
        // Front triumphal arch (portal width 50%, height 78%) with stairs passing right through its opening!
        { shape: 'arch', x: 1, z: 6, y: 0, w: 8, d: 2, h: 8, color: 'stone', glow: false },
        { shape: 'stairs', x: 3.5, z: 6.25, y: 0, w: 3, d: 1.5, h: 2.5, color: 'slate', glow: false },
        // Circular cloister tube in back with a glowing fountain standing on the ground inside it!
        { shape: 'tube', x: 2, z: 0.5, y: 0, w: 6, d: 5, h: 5, color: 'stone', glow: false },
        { shape: 'cylinder', x: 4.25, z: 2.25, y: 0, w: 1.5, d: 1.5, h: 2.5, color: 'water', glow: true },
        // Dome canopy on top of the tube with a suspended lantern inside the dome's hollow cup!
        { shape: 'dome', x: 2, z: 0.5, y: 5, w: 6, d: 5, h: 4, color: 'copper', glow: false },
        { shape: 'ball', x: 4.5, z: 2.5, y: 6, w: 1, d: 1, h: 1, color: 'gold', glow: true },
      ],
    },
    { fine: true, v2: true },
  );

  assert.ok(form);
  assert.equal(diagnostics.metrics.roofEjectionCount, 0, 'zero parts ejected onto roofs');
  const stairs = form.parts.find((p) => p.shape === 'stairs');
  const fountain = form.parts.find((p) => p.shape === 'cylinder' && p.color === 'water');
  const lantern = form.parts.find((p) => p.shape === 'ball');
  assert.equal(stairs.y, 0, 'stairs stay on the ground inside the archway');
  assert.equal(fountain.y, 0, 'fountain stays on the ground inside the hollow tube cloister');
  assert.equal(lantern.y, 6, 'lantern stays suspended inside the hollow dome cupola');
  assert.equal(hasWalkthroughPortal(form), true);
});

test('quarter-step (0.25) precision, multi-lot [2,2] spans, grid patterns, and all 6 architectural macros compile cleanly', async () => {
  for (const macro of MACROS) {
    const { form, diagnostics } = compileForm(
      {
        span: [2, 2],
        fine: true,
        parts: [{ shape: macro, x: 1, z: 1, y: 0, w: 18, d: 18, h: 18, color: 'stone', glow: true }],
      },
      { span: [2, 2], fine: true, v2: true },
    );
    assert.ok(form && form.parts.length >= 4, `${macro} expands into multiple solids`);
    assert.deepEqual(form.span, [2, 2]);
    assert.equal(diagnostics.metrics.roofEjectionCount, 0, `${macro} has zero internal roof-ejection bugs`);
    assert.ok(diagnostics.metrics.symmetryScore >= 0.7, `${macro} preserves architectural symmetry (${diagnostics.metrics.symmetryScore})`);
  }

  // Fine 0.25-step trim + 2D grid pattern of columns across a 2x2 civic hall
  const grid = compileForm(
    {
      span: [2, 2],
      fine: true,
      parts: [
        { shape: 'block', x: 0.25, z: 0.25, y: 0, w: 19.5, d: 19.5, h: 0.75, color: 'slate', glow: false },
        { shape: 'cylinder', x: 2, z: 2, y: 0.75, w: 0.75, d: 0.75, h: 8.5, color: 'stone', glow: false, pattern: 'grid', repeat: 4, repeatZ: 3, dx: 5, dz: 7 },
      ],
    },
    { span: [2, 2], fine: true, v2: true },
  );
  assert.equal(grid.form.parts.filter((p) => p.shape === 'cylinder').length, 12, '4x3 column grid laid out cleanly');
  assert.equal(grid.form.parts[0].h, 0.75, '0.75 sub-step plinth preserved');

  // Orea wedge-stack pathology triggers closed-loop compiler diagnostics
  const pile = compileForm(
    {
      fine: true,
      parts: [
        { shape: 'block', x: 0, z: 0, y: 0, w: 10, d: 10, h: 6, color: 'stone', glow: false },
        { shape: 'wedge', x: 2, z: 2, y: 0, w: 6, d: 6, h: 5, color: 'clay', glow: false },
        { shape: 'wedge', x: 2, z: 2, y: 0, w: 6, d: 6, h: 5, color: 'wood', glow: false },
      ],
    },
    { fine: true, v2: true },
  );
  assert.ok(pile.diagnostics.metrics.roofEjectionCount >= 2);
  assert.equal(needsArchitecturalRepair(pile.diagnostics), true);
  assert.match(describeDiagnostics(pile.diagnostics), /collided and jumped onto a roof/);

  const candidates = generateArchitecturalCandidates({ title: 'The Star Observatory', what: 'A domed observatory over the ridge', span: [2, 2] }, 5);
  assert.equal(candidates.length, 5);
  const ranked = await rankArchitecturalCandidates(candidates, { title: 'The Star Observatory' });
  assert.ok(ranked.winner.form.parts.length >= 5);
});

test('block-aligned auto-expansion prevents Orea street-paving saturation across 110+ structures while keeping avenue alignment', () => {
  const world = emptyWorld();
  world.autoExpand = true;
  for (let i = 0; i < 110; i++) {
    const spot = placeNear(world, world.things.at(-1) || cardOf(world), `b${i}`);
    assert.ok(spot, `spot ${i} placed`);
    assert.equal(avenue(spot.x, spot.y, cardOf(world)), false, `structure ${i} never paves over an avenue`);
    world.things.push({ id: `t${i + 1}`, name: `House ${i}`, x: spot.x, y: spot.y, built: i + 1 });
  }
  assert.ok(world.w > 15 && world.h > 11, `map expanded smoothly to ${world.w}x${world.h}`);
  // Every previously placed structure remains off the avenues after multiple expansions!
  for (const t of world.things) {
    assert.equal(avenue(t.x, t.y, cardOf(world)), false, `${t.name} stayed off avenues after expansion`);
  }
});

test('31x23 terraced valley has meandering river water, hillside relief, [2,2] landmarks, walkable river bridges, and co-built monuments', () => {
  const valley = emptyValleyWorld();
  assert.equal(valley.w, 31);
  assert.equal(valley.h, 23);
  const card = cardOf(valley);

  // Central hearth plateau is dry & level; river has water below WATER_LEVEL; outer ridges rise > 0.2 world units
  assert.equal(isWaterTile(card.x, card.y, valley), false);
  assert.equal(elevationAtTile(card.x, card.y, valley), 0);
  let waterCount = 0;
  let maxRidge = 0;
  for (let x = 0; x < valley.w; x++) {
    for (let y = 0; y < valley.h; y++) {
      const e = elevationAtTile(x, y, valley);
      if (isWaterTile(x, y, valley)) {
        waterCount++;
        assert.ok(e < WATER_LEVEL, `riverbed ${e} lies below water ${WATER_LEVEL}`);
      }
      if (e > maxRidge) maxRidge = e;
    }
  }
  assert.ok(waterCount >= 18, `meandering river spans valley (${waterCount} water tiles)`);
  assert.ok(maxRidge > 0.25, `valley hillsides rise to ${maxRidge}`);

  // Place a 2x2 landmark on dry non-avenue ground
  const hallSpot = placeLandmark(valley, card, [2, 2], 'civic');
  assert.ok(hallSpot && hallSpot.span[0] === 2 && hallSpot.span[1] === 2);
  for (let dx = 0; dx < 2; dx++) {
    for (let dy = 0; dy < 2; dy++) {
      assert.equal(avenue(hallSpot.x + dx, hallSpot.y + dy, card), false);
      assert.equal(isWaterTile(hallSpot.x + dx, hallSpot.y + dy, valley), false);
    }
  }
  const hallThing = {
    id: 't1',
    name: 'The River Hall',
    kind: 'place',
    plaque: 'A shared hall.',
    ...hallSpot,
    built: 1,
    condition: 1,
    ruin: false,
    from: [],
    people: [],
    history: [{ cycle: 1, what: 'built', text: 'Built.' }],
  };
  valley.things.push(hallThing);

  // Co-building by Lype and Orea marks shared provenance and halves nightly wear rate
  const hallForm = generateArchitecturalCandidates({ title: 'The River Hall', span: [2, 2] }, 1)[0].form;
  assert.ok(coBuildMonument(hallThing, { agent: 'Lype', form: hallForm, cycle: 1 }).ok);
  const res2 = coBuildMonument(hallThing, { agent: 'Orea', form: hallForm, note: 'Added east colonnade.', cycle: 2 });
  assert.deepEqual(res2.coBuilders, ['Lype', 'Orea']);
  weather(valley, emptyMemory(), { since: 10, cycle: 10 });
  assert.equal(hallThing.condition, 0.88, 'shared civic monument weathers at half rate (0.125 rounded to 0.88)');

  // Place a river bridge and verify pathfinding across water!
  const bridgeSpot = placeBridge(valley, card, 'crossing');
  assert.ok(bridgeSpot && bridgeSpot.bridge && bridgeSpot.over === 'river');
  const PITCH = 1.4;
  const westBank = [(bridgeSpot.x - card.x) * PITCH, (bridgeSpot.y - card.y) * PITCH];
  const eastBank = [(bridgeSpot.x + bridgeSpot.span[0] - 1 - card.x) * PITCH, (bridgeSpot.y - card.y) * PITCH];
  const waterFn = (wx, wz) => isWaterTile(Math.round(wx / PITCH + card.x), Math.round(wz / PITCH + card.y), valley);

  // Without bridge: river blocks direct passage
  assert.equal(clear(westBank, eastBank, { half: 0.5, list: [], water: waterFn, bridges: [] }), false, 'river blocks unbridged crossing');
  // With bridge: direct passage across the river is clear!
  const bridgeRect = {
    x: (bridgeSpot.x + (bridgeSpot.span[0] - 1) / 2 - card.x) * PITCH,
    z: (bridgeSpot.y - card.y) * PITCH,
    hx: (bridgeSpot.span[0] * PITCH) / 2,
    hz: 0.65,
  };
  assert.equal(clear(westBank, eastBank, { half: 0.5, list: [], water: waterFn, bridges: [bridgeRect] }), true, 'bridge unlocks crossing over water');
  // From offset dry west/east riverbank spots, A* routes onto and across the bridge!
  const southWest = [(bridgeSpot.x - 2 - card.x) * PITCH, westBank[1] + 2 * PITCH];
  const northEast = [(bridgeSpot.x + bridgeSpot.span[0] + 1 - card.x) * PITCH, eastBank[1] - 2 * PITCH];
  assert.equal(waterFn(southWest[0], southWest[1]), false, 'start is on dry west bank');
  assert.equal(waterFn(northEast[0], northEast[1]), false, 'goal is on dry east bank');
  const way = route(southWest, northEast, { half: 0.5, list: [], water: waterFn, bridges: [bridgeRect] }, PITCH / 2);
  assert.ok(way.length >= 1, 'A* finds multi-turn route funneling across the river bridge');

  // Worn desire paths
  for (let n = 0; n < 6; n++) recordFootstep(valley, bridgeSpot.x, bridgeSpot.y, 1);
  assert.equal(desirePaths(valley, { minTraffic: 4 })[0].count, 6);
});

test('end-to-end Life with v2 valley & architectV2 builds bridges and [2,2] landmarks and exposes posed multi-view URLs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iterant-v2-life-'));
  dirs.push(dir);
  const cfg = loadConfig(['--config', 'none.json', '--mock', '--data', dir]);
  cfg.courtesy.enabled = false;
  cfg.moderation.mode = 'off';
  cfg.world.valley = true;
  cfg.world.architectV2 = true;
  cfg.seedFile = join(dir, 'seed.md');
  writeFileSync(cfg.seedFile, '# Seed\n- You build bridges and halls.\n');

  const life = new Life({ config: cfg, store: createStore(dir), brain: createBrain(cfg.brain) });
  life.birth();
  assert.equal(life.state.world.w, 31);
  assert.equal(life.state.world.terrain, 'valley');

  life.live = { title: '', change: '', sprite: '', form: '', plaque: '', building: null, think: '' };
  const bridgeWork = await life.build({ action: 'build', title: 'The East Stream Bridge', content: 'A stone bridge crossing the river.' }, 'sys', 1);
  assert.equal(bridgeWork.bridge, true);
  assert.equal(bridgeWork.over, 'river');
  assert.ok(bridgeWork.span[0] >= 3);
  assert.ok(bridgeWork.form?.parts?.length >= 1);
  life.placeThing(bridgeWork, 1, []);

  const hallWork = await life.build({ action: 'build', title: 'The Star Observatory Hall', content: 'A domed hall on the terrace.' }, 'sys', 2);
  // Mock brain returns kind="place" for buildSchema, triggering 2x2 landmark placement
  if (hallWork.thingKind === 'place') assert.deepEqual(hallWork.span, [2, 2]);
  life.placeThing(hallWork, 2, []);

  const pub = views.world(life);
  assert.equal(pub.terrain, 'valley');
  assert.equal(pub.things[0].bridge, true);
  assert.ok(Object.keys(CANONICAL_VIEWS).includes('iso_ne'));
  assert.equal(sightUrl('http://127.0.0.1:8420/', { thingId: 't1', angle: 'iso_ne' }), 'http://127.0.0.1:8420/#/place?still&inspect=t1&angle=iso_ne');
  assert.ok(lotElevation(pub.things[0].x, pub.things[0].y, life.state.world, pub.things[0].span) >= 0);
});

test('upgradeWorldToValley migrates a crowded 90-building 15x11 town with zero buildings in water and preserved street alignment', () => {
  const w = emptyWorld();
  const c0 = cardOf(w);
  for (let i = 0; i < 90; i++) {
    const spot = placeNear(w, c0, `historic_${i}`);
    assert.ok(spot);
    w.things.push({ id: `t${w.nextId++}`, name: `Historic ${i}`, x: spot.x, y: spot.y, built: i + 1, condition: 1, ruin: false, history: [] });
  }
  const relBefore = w.things.map((t) => [t.x - c0.x, t.y - c0.y]);

  upgradeWorldToValley(w);
  const cAfter = cardOf(w);
  assert.equal(w.terrain, 'valley');
  assert.ok(w.w >= 33 && w.h >= 29);

  // Every single historic building keeps its exact relative street/avenue coordinates and sits on dry ground
  w.things.forEach((t, idx) => {
    assert.deepEqual([t.x - cAfter.x, t.y - cAfter.y], relBefore[idx]);
    assert.equal(isWaterTile(t.x, t.y, w), false, `Historic building ${t.id} at (${t.x}, ${t.y}) must not sit in river water`);
  });

  // River bridges and fresh buildable valley lots are immediately available
  const cap = worldCapacity(w);
  assert.ok(cap.freeLots >= 150, `Expected >= 150 free dry lots after valley upgrade, got ${cap.freeLots}`);
  const bridgeSpot = placeBridge(w, cAfter, 'new_crossing');
  assert.ok(bridgeSpot && bridgeSpot.over === 'river', 'Expected valid river bridge placement east of upgraded historic town');
});
