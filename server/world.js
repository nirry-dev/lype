// Its place: a living map it builds out of what people and neighbors share with it.
// Supports both classic 15x11 v1 flat towns and expanded 31x23+ v2 terraced river valleys with:
// - non-destructive block-aligned town expansion (`expandWorld` / `ensureWorldCapacity`) so crowded towns never pave streets,
// - multi-lot landmarks (`span: [2, 2]`), river & avenue bridges (`placeBridge`),
// - worn foot-traffic desire paths (`recordFootstep` / `desirePaths`), and
// - shared civic plazas & multi-agent monument co-construction (`coBuildMonument`).
import { normalizeSpan } from '../web/lib/form.js';
import { cardCenter, isWaterTile, lotElevation } from '../web/lib/terrain.js';
import { BLOCK, avenue } from '../web/lib/town.js';
import { sameAsk } from './errands.js';

export const MAP = { w: 15, h: 11 };
export const VALLEY_MAP = { w: 31, h: 23 };
/** Default v1 card center on a 15x11 map. Dynamic worlds store `world.card` and resolve via `cardOf(world)`. */
export const CARD = { x: 7, y: 5 };
export const MAX_OPEN_WISHES = 5;
const WEAR = 0.25; // a night without anything remembered to hold a thing up takes this much of it

export const cardOf = (world) => world?.card || CARD;

export function emptyWorld() {
  return { w: MAP.w, h: MAP.h, things: [], nextId: 1, at: null };
}

/**
 * Create an expanded v2 3D valley world (default 31x23 = 713 tiles) with river hydrology, hillside terraces,
 * foot-traffic map, shared border plazas, and block-aligned auto-expansion.
 */
export function emptyValleyWorld({ w = VALLEY_MAP.w, h = VALLEY_MAP.h, terrain = 'valley', terrainSeed = 1, autoExpand = true, sharedPlazas = true } = {}) {
  const card = { x: Math.floor(w / 2), y: Math.floor(h / 2) };
  const plazas = sharedPlazas
    ? [
        { id: 'plaza-west', name: 'The West Commons', x: card.x - BLOCK * 2 + 1, y: card.y - 2, span: [2, 2], shared: true },
        { id: 'plaza-east', name: 'The River Overlook', x: card.x + BLOCK * 2 + 1, y: card.y - 2, span: [2, 2], shared: true },
      ]
    : [];
  return {
    w,
    h,
    card,
    terrain,
    terrainSeed,
    autoExpand,
    plazas,
    traffic: {},
    things: [],
    nextId: 1,
    at: null,
  };
}

/**
 * Non-destructively upgrades an existing flat town into an expanded 3D terraced river valley:
 * shifts coordinates in BLOCK-aligned (+3k) rings so every existing street and avenue stays invariant,
 * places `riverOffset` east of all historic buildings so zero existing structures touch water,
 * and computes terrain foundation elevations.
 */
export function upgradeWorldToValley(world, { terrainSeed = 1 } = {}) {
  if (!world) return emptyValleyWorld({ terrainSeed });
  if (world.terrain && world.terrain !== 'flat') return world;
  const card0 = cardOf(world);
  let maxDx = -Infinity;
  for (const t of world.things || []) {
    for (const [tx] of thingTiles(t)) {
      if (tx - card0.x > maxDx) maxDx = tx - card0.x;
    }
  }
  const riverOffset = Math.round(Math.max(4.4, (Number.isFinite(maxDx) ? maxDx : 1.8) + 2.6) * 10) / 10;
  const minHalfW = Math.max(15, Math.ceil(riverOffset + 7));
  const minHalfH = 11;
  const curHalfW = Math.floor(world.w / 2);
  const curHalfH = Math.floor(world.h / 2);
  const neededShift = Math.max(0, minHalfW - curHalfW, minHalfH - curHalfH);
  const rings = Math.ceil(neededShift / BLOCK);
  if (rings > 0) expandWorld(world, { rings });

  world.card = cardOf(world);
  world.terrain = 'valley';
  world.terrainSeed = terrainSeed;
  world.riverOffset = riverOffset;
  world.autoExpand = true;
  world.traffic ??= {};
  for (const t of world.things || []) {
    t.elevation = lotElevation(t.x, t.y, world, normalizeSpan(t.span));
  }
  ensureWorldCapacity(world, 24);
  return world;
}

const bare = (name) =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, '');

/** A stable 0..1 from a string, so the same thing always lands in the same spot. */
function hash(s) {
  let x = 2166136261;
  for (const ch of String(s)) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  return ((x >>> 0) % 10007) / 10007;
}

/** Every `[tx, ty]` tile covered by a single-lot or multi-lot (`span: [sw, sd]`) structure. */
export function thingTiles(thing) {
  const [sw, sd] = normalizeSpan(thing?.span);
  const out = [];
  for (let dx = 0; dx < sw; dx++) for (let dy = 0; dy < sd; dy++) out.push([thing.x + dx, thing.y + dy]);
  return out;
}

/** Set of `"x,y"` tile keys currently occupied by the GPU card and all multi-lot / single-lot structures. */
export function occupiedTiles(world) {
  const card = cardOf(world);
  const taken = new Set([`${card.x},${card.y}`]);
  for (const t of world.things || []) {
    for (const [tx, ty] of thingTiles(t)) taken.add(`${tx},${ty}`);
  }
  return taken;
}

/** Count available non-avenue, non-water buildable lots vs. total non-avenue dry lots. */
export function worldCapacity(world) {
  const card = cardOf(world);
  const taken = occupiedTiles(world);
  let totalLots = 0;
  let freeLots = 0;
  for (let x = 0; x < world.w; x++) {
    for (let y = 0; y < world.h; y++) {
      if (avenue(x, y, card) || isWaterTile(x, y, world)) continue;
      totalLots++;
      if (!taken.has(`${x},${y}`)) freeLots++;
    }
  }
  const usedRatio = totalLots > 0 ? (totalLots - freeLots) / totalLots : 1;
  return { totalLots, freeLots, usedRatio };
}

/**
 * Non-destructive block-aligned town expansion!
 * Adds `rings * BLOCK` (3 tiles) on all four sides and shifts `card`, `things`, `plazas`, and `traffic` by `+shift`.
 * Because `(x + 3k) - (card.x + 3k) === x - card.x`, EVERY existing street, avenue, lot block, and river alignment
 * stays 100% invariant while opening a new outer ring of buildable 2x2 blocks!
 */
export function expandWorld(world, { rings = 1 } = {}) {
  const shift = Math.max(1, Math.round(rings)) * BLOCK;
  const oldCard = cardOf(world);
  world.w += shift * 2;
  world.h += shift * 2;
  world.card = { x: oldCard.x + shift, y: oldCard.y + shift };
  for (const t of world.things || []) {
    t.x += shift;
    t.y += shift;
  }
  for (const p of world.plazas || []) {
    p.x += shift;
    p.y += shift;
  }
  if (world.traffic && typeof world.traffic === 'object') {
    const shifted = {};
    for (const [k, v] of Object.entries(world.traffic)) {
      const [kx, ky] = k.split(',').map(Number);
      if (Number.isFinite(kx) && Number.isFinite(ky)) shifted[`${kx + shift},${ky + shift}`] = v;
    }
    world.traffic = shifted;
  }
  return world;
}

/** Expand automatically if `world.autoExpand` is enabled and >82% of dry non-avenue lots are full. */
export function ensureWorldCapacity(world, minFreeLots = 12) {
  if (!world?.autoExpand) return false;
  const cap = worldCapacity(world);
  if (cap.freeLots < minFreeLots || cap.usedRatio > 0.82) {
    expandWorld(world, { rings: 1 });
    return true;
  }
  return false;
}

/** The thing with exactly this name (ignoring "the" and case), if there is one. */
export const namedThing = (world, name) => world.things.find((t) => bare(t.name) === bare(name)) || null;

/** The thing a name refers to: an exact name first, then the closest partial one. */
export function findThing(world, name) {
  const n = bare(name);
  if (!n) return null;
  return world.things.find((t) => bare(t.name) === n) || world.things.find((t) => bare(t.name).includes(n) || n.includes(bare(t.name))) || null;
}

/**
 * The nearest free lot to an anchor, ring by ring, leaving avenues and river water open;
 * if `world.autoExpand` is enabled, expands the town cleanly before ever paving over an avenue.
 */
export function placeNear(world, anchor, salt = '') {
  ensureWorldCapacity(world);
  const card = cardOf(world);
  const center = anchor || card;
  const taken = occupiedTiles(world);
  for (const lots of [true, false]) {
    for (let r = 1; r < Math.max(world.w, world.h) * 2; r++) {
      const ring = [];
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = center.x + dx;
          const y = center.y + dy;
          if (x < 0 || y < 0 || x >= world.w || y >= world.h || taken.has(`${x},${y}`)) continue;
          if (isWaterTile(x, y, world)) continue; // buildings don't stand in the river (use placeBridge for crossings)
          if (lots && avenue(x, y, card)) continue;
          ring.push({ x, y });
        }
      }
      if (ring.length) return ring[Math.floor(hash(`${salt}|${r}`) * ring.length)];
    }
  }
  return null;
}

/**
 * Place a multi-lot landmark (`span: [spanW, spanD]`, e.g. `[2, 2]` full city block hall, cathedral, or plaza)
 * on dry, non-avenue lots near `anchor`.
 */
export function placeLandmark(world, anchor, span = [2, 2], salt = '') {
  ensureWorldCapacity(world, span[0] * span[1] * 3);
  const [sw, sd] = normalizeSpan(span);
  const card = cardOf(world);
  const center = anchor || card;
  const taken = occupiedTiles(world);
  const candidates = [];

  for (let x = 0; x <= world.w - sw; x++) {
    for (let y = 0; y <= world.h - sd; y++) {
      let ok = true;
      for (let dx = 0; dx < sw && ok; dx++) {
        for (let dy = 0; dy < sd && ok; dy++) {
          const tx = x + dx;
          const ty = y + dy;
          if (taken.has(`${tx},${ty}`) || avenue(tx, ty, card) || isWaterTile(tx, ty, world)) ok = false;
        }
      }
      if (!ok) continue;
      const dist = Math.hypot(x + (sw - 1) / 2 - center.x, y + (sd - 1) / 2 - center.y) + hash(`${salt}|${x},${y}`) * 0.4;
      candidates.push({ x, y, span: [sw, sd], elevation: lotElevation(x, y, world, [sw, sd]), dist });
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);
  return candidates[0] ? { x: candidates[0].x, y: candidates[0].y, span: candidates[0].span, elevation: candidates[0].elevation } : null;
}

/**
 * Place a bridge spanning either across the valley's river channel (dry bank -> water -> dry bank)
 * or as an arched skybridge/gatehouse spanning across a city avenue!
 */
export function placeBridge(world, anchor, salt = '') {
  const card = cardOf(world);
  const center = anchor || card;
  const taken = occupiedTiles(world);
  const riverCandidates = [];
  const avenueCandidates = [];

  // 1. River crossings: [3, 1] or [4, 1] east-west bridges anchoring on two dry banks over water
  for (const sw of [3, 4]) {
    for (let x = 0; x <= world.w - sw; x++) {
      for (let y = 1; y < world.h - 1; y++) {
        const tiles = Array.from({ length: sw }, (_, i) => [x + i, y]);
        if (tiles.some(([tx, ty]) => taken.has(`${tx},${ty}`))) continue;
        const westDry = !isWaterTile(x, y, world);
        const eastDry = !isWaterTile(x + sw - 1, y, world);
        const midWater = tiles.slice(1, -1).some(([tx, ty]) => isWaterTile(tx, ty, world));
        if (westDry && eastDry && midWater) {
          const dist = Math.hypot(x + (sw - 1) / 2 - center.x, y - center.y) + hash(`${salt}|r|${x},${y}`) * 0.35;
          riverCandidates.push({
            x,
            y,
            span: [sw, 1],
            bridge: true,
            over: 'river',
            elevation: lotElevation(x, y, world, [sw, 1]),
            dist,
          });
        }
      }
    }
  }
  if (riverCandidates.length) {
    riverCandidates.sort((a, b) => a.dist - b.dist);
    const { dist: _, ...win } = riverCandidates[0];
    return win;
  }

  // 2. Avenue gatehouse / skybridge crossings ([3, 1] across a vertical avenue or [1, 3] across a horizontal avenue)
  for (const [sw, sd] of [
    [3, 1],
    [1, 3],
  ]) {
    for (let x = 0; x <= world.w - sw; x++) {
      for (let y = 0; y <= world.h - sd; y++) {
        const tiles = [];
        for (let dx = 0; dx < sw; dx++) for (let dy = 0; dy < sd; dy++) tiles.push([x + dx, y + dy]);
        if (tiles.some(([tx, ty]) => taken.has(`${tx},${ty}`) || isWaterTile(tx, ty, world))) continue;
        const [mx, my] = tiles[1];
        const [ax, ay] = tiles[0];
        const [bx, by] = tiles[2];
        const crossesSingleAvenue =
          sw === 3
            ? (mx - card.x) % BLOCK === 0 && !avenue(ax, ay, card) && !avenue(bx, by, card)
            : (my - card.y) % BLOCK === 0 && !avenue(ax, ay, card) && !avenue(bx, by, card);
        if (!crossesSingleAvenue) continue;
        const dist = Math.hypot(mx - center.x, my - center.y) + hash(`${salt}|a|${x},${y}`) * 0.35;
        avenueCandidates.push({
          x,
          y,
          span: [sw, sd],
          bridge: true,
          over: 'avenue',
          elevation: lotElevation(x, y, world, [sw, sd]),
          dist,
        });
      }
    }
  }
  avenueCandidates.sort((a, b) => a.dist - b.dist);
  if (!avenueCandidates.length) return null;
  const { dist: _, ...win } = avenueCandidates[0];
  return win;
}

// ---------- Worn Desire Paths & Shared Monument Co-Construction ----------

/** Record creature foot-traffic across tile `(x, y)` so repeated journeys wear visible desire paths into the valley. */
export function recordFootstep(world, x, y, weight = 1) {
  const tx = Math.round(Number(x));
  const ty = Math.round(Number(y));
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || tx < 0 || ty < 0 || tx >= world.w || ty >= world.h) return 0;
  world.traffic ??= {};
  const key = `${tx},${ty}`;
  world.traffic[key] = Math.round(((world.traffic[key] || 0) + weight) * 100) / 100;
  return world.traffic[key];
}

/** Tiles worn into desire paths above `minTraffic`, sorted strongest first. */
export function desirePaths(world, { minTraffic = 3 } = {}) {
  if (!world?.traffic) return [];
  return Object.entries(world.traffic)
    .filter(([, count]) => count >= minTraffic)
    .map(([k, count]) => {
      const [x, y] = k.split(',').map(Number);
      return { x, y, count, intensity: Math.min(1, count / 16) };
    })
    .sort((a, b) => b.count - a.count);
}

/**
 * Locate an open shared plaza lot (e.g. `plaza-west` / `plaza-east`) for multi-builder landmark co-construction.
 */
export function placeSharedPlaza(world, { preferId = null } = {}) {
  const plazas = world?.plazas || [];
  if (!plazas.length) return null;
  const taken = occupiedTiles(world);
  const ordered = preferId ? [...plazas.filter((p) => p.id === preferId), ...plazas.filter((p) => p.id !== preferId)] : plazas;
  for (const p of ordered) {
    const [sw, sd] = normalizeSpan(p.span || [2, 2]);
    let free = true;
    for (let dx = 0; dx < sw && free; dx++) {
      for (let dy = 0; dy < sd && free; dy++) {
        if (taken.has(`${p.x + dx},${p.y + dy}`)) free = false;
      }
    }
    if (free) {
      return {
        x: p.x,
        y: p.y,
        span: [sw, sd],
        plazaId: p.id,
        elevation: lotElevation(p.x, p.y, world, [sw, sd]),
      };
    }
  }
  return null;
}

/**
 * Multi-builder co-construction: a housemate or neighbor contributes parts/wings to a shared monument,
 * preserving full provenance (`coBuilders`) and settling the combined 3D form cleanly without overwriting prior craft.
 */
export function coBuildMonument(thing, { agent, form, note = '', cycle = 0 }) {
  if (!thing || !form?.parts?.length) return { ok: false, reason: 'missing monument or parts' };
  thing.shared = true;
  thing.form = form;
  thing.condition = 1;
  thing.ruin = false;
  delete thing.ruinedAt;
  thing.tended = cycle;
  thing.coBuilders = [...new Set([...(thing.coBuilders || []), agent].filter(Boolean))];
  thing.history ??= [];
  thing.history.push({
    cycle,
    what: 'co-built',
    by: agent,
    text: note || `${agent} added new architectural work.`,
  });
  return { ok: true, coBuilders: thing.coBuilders, solidCount: form.parts.length };
}

// ---------- quarters: the parts of its town it names and gives a purpose, where what belongs together stands together ----------

export const NEW_QUARTER = 'a new quarter';
export const NO_QUARTER = 'none';
export const MAX_QUARTERS = 12;
export const MAX_STREET = 3;

export function findQuarter(world, name) {
  const n = bare(name);
  return (n && (world.quarters || []).find((q) => bare(q.name) === n)) || null;
}

export function foundQuarter(world, { name, about, street = [] }, { cycle }) {
  world.quarters ??= [];
  world.nextQuarter ??= 1;
  const q = { id: `q${world.nextQuarter++}`, name, about, founded: cycle, street: street.slice(0, MAX_STREET) };
  world.quarters.push(q);
  return q;
}

export function quarterSpot(world, quarter, salt = '') {
  ensureWorldCapacity(world);
  const card = cardOf(world);
  const own = world.things.filter((t) => t.quarter === quarter.id);
  if (own.length) return placeNear(world, own.reduce((a, b) => (b.built > a.built ? b : a)), salt);
  const takenSet = occupiedTiles(world);
  const anchors = [card, ...world.things];
  const lots = [];
  for (let x = 0; x < world.w; x++) {
    for (let y = 0; y < world.h; y++) {
      if (avenue(x, y, card) || isWaterTile(x, y, world) || takenSet.has(`${x},${y}`)) continue;
      const apart = Math.min(...anchors.map((t) => Math.max(Math.abs(t.x - x), Math.abs(t.y - y))));
      lots.push({ x, y, apart, near: Math.hypot(x - card.x, y - card.y) + hash(`${salt}|${x},${y}`) * 0.5 });
    }
  }
  for (const apart of [3, 2]) {
    const fit = lots.filter((l) => l.apart === apart).sort((a, b) => a.near - b.near);
    if (fit.length) return { x: fit[0].x, y: fit[0].y };
  }
  return placeNear(world, card, salt);
}

/** Does anything it still remembers touch this thing? */
export function remembered(thing, memory) {
  const all = [...Object.values(memory.shelves).flat(), ...memory.today];
  const name = bare(thing.name);
  const people = new Set((thing.people || []).map((p) => p.trim().toLowerCase()));
  const foragedIds = new Set((thing.foraged || []).map((f) => (typeof f === 'string' ? f : f?.id)).filter(Boolean));
  return all.some(
    (m) =>
      (thing.memory && m.id === thing.memory) ||
      (m.because || []).some((id) => thing.from.includes(id) || foragedIds.has(id)) ||
      (m.holds || []).includes(thing.id) ||
      (m.about && people.has(m.about.trim().toLowerCase())) ||
      (name.length >= 4 && m.text.toLowerCase().includes(name)),
  );
}

export function weather(world, memory, { since, cycle }) {
  const worn = [];
  const ruined = [];
  const activeOwner = world?.activeOwnerIdx;
  for (const t of world.things) {
    if (t.ruin) continue;
    // In a shared multi-creature valley, a single creature's sleep only weathers structures it built or co-built.
    if (activeOwner != null && t.ownerAgentIdx != null && t.ownerAgentIdx !== activeOwner) {
      if (!Array.isArray(t.coBuilderIdxs) || !t.coBuilderIdxs.includes(activeOwner)) continue;
    }
    if (Math.max(t.built, t.tended ?? 0) >= since || remembered(t, memory)) continue;
    // Multi-lot stone landmarks & co-built civic monuments weather slightly more gracefully (half wear rate when shared)
    const rate = t.shared ? WEAR * 0.5 : WEAR;
    t.condition = Math.max(0, Math.round((t.condition - rate) * 100) / 100);
    if (t.condition <= 0) {
      t.ruin = true;
      t.ruinedAt = cycle;
      t.history.push({ cycle, what: 'ruined', text: 'It no longer remembered why it built this.' });
      ruined.push({ id: t.id, name: t.name });
    } else worn.push({ id: t.id, name: t.name, condition: t.condition });
  }
  return { worn, ruined };
}

export const AROUND = 8;

export function setDown(thing, { model, name, why = '', say = '' }, { at, cycle }) {
  thing.around ??= [];
  let removed = null;
  if (thing.around.length >= AROUND) removed = thing.around.shift();
  const taken = new Set(thing.around.map((a) => a.slot));
  const start = Math.floor(hash(`${thing.id}|${model}|${thing.around.length}`) * AROUND);
  const slot = removed && !taken.has(removed.slot) ? removed.slot : [...Array(AROUND).keys()].map((i) => (start + i) % AROUND).find((i) => !taken.has(i));
  const put = { model, name, slot, at, cycle, ...(why ? { why } : {}), ...(say ? { say } : {}) };
  thing.around.push(put);
  return { put, removed };
}

export const KIN_SPRITES = 900000;

export function inheritWorld(world, { keep = [], parent, generation, letter = null }) {
  const kept = new Set(keep.map((name) => findThing(world, name)?.id).filter(Boolean));
  const sprites = [];
  const things = world.things.map((old) => {
    const t = structuredClone(old);
    const stays = kept.has(t.id);
    const sprite = t.sprite ? KIN_SPRITES + generation * 1000 + Number(t.id.slice(1)) : null;
    if (sprite) sprites.push([t.sprite, sprite]);
    delete t.ruinedAt;
    return {
      ...t,
      builtBy: t.builtBy || { name: parent, generation: generation - 1, cycle: t.built, version: t.version },
      built: 0,
      version: 0,
      tended: null,
      from: stays && letter ? [letter] : [],
      people: stays ? [...new Set([...(t.people || []), parent])] : t.people || [],
      sprite,
      condition: stays ? 1 : 0,
      ruin: !stays,
      ...(stays ? {} : { ruinedAt: 0 }),
      history: [...t.history, { cycle: 0, what: 'inherited', text: stays ? `${parent} asked for this to be kept for its child.` : `${parent} died, and this was left to fall.` }],
    };
  });
  return { world: { ...structuredClone(world), things, at: null }, sprites };
}

export function addWish(wishes, { text, why }, { version, cycle, at }) {
  if (!text) return null;
  const open = wishes.filter((w) => w.status === 'open');
  if (open.some((w) => sameAsk(w.text, text))) return { refused: 'it has already asked for that', text };
  if (open.length >= MAX_OPEN_WISHES) return { refused: `it already has ${MAX_OPEN_WISHES} wishes waiting`, text };
  const wish = { id: `w${wishes.length + 1}`, text, why, version, cycle, at, status: 'open', answer: null };
  wishes.push(wish);
  return { wish };
}

export function answerWish(wishes, id, status, text, at) {
  const w = wishes.find((x) => x.id === id);
  if (!w) return { ok: false, reason: 'no such wish' };
  if (!['granted', 'declined', 'reply'].includes(status)) return { ok: false, reason: 'answer with granted, declined or reply' };
  if (status === 'reply' && !text) return { ok: false, reason: 'a reply needs some words' };
  w.answer = { status, text: text || '', at, told: null };
  if (status !== 'reply') w.status = status;
  return { ok: true, wish: w };
}

export function photoWish(text) {
  if (!/\b(photo(graph)?s?|pictures?|snapshots?)\b/i.test(text || '')) return null;
  const said = text.trim().replace(/^(please|could you|can you|would you)[,\s]+/i, '').replace(/\?$/, '.');
  return said.charAt(0).toUpperCase() + said.slice(1);
}

export const untoldAnswers = (wishes) => wishes.filter((w) => w.answer && w.answer.told == null);
