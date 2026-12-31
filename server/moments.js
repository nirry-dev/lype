// Between its cycles it is not gone: every minute or two it has a moment in its place. It goes somewhere (one of the
// things it built, or its card), does one small thing there, and may say a few words. A moment is a tiny ask of its
// own model, made only when nobody else is working the card hard and no one else's model would have to make way for
// it (its own is on the card, or the card is empty, as after a restart); otherwise its
// body drifts on by itself, without a word, until it can think again. Its moments are told to it at its next cycle.
// A card that holds one model at a time is shared by taking turns: when a life it shares the house with has had the
// card for a while between cycles, it takes it back for its own moments (never from anyone else's model).
//
// Full power (off unless its keeper turns it on, for a few hours at a time): its moments come one after another, each
// begun with a short thought it thinks aloud, streamed to whoever is watching. Its own work on the card no longer
// counts against it, and it takes the card back from its household at once. If the card gets too hot it slows to its
// usual moments until the card has cooled.
//
// In a moment it may also set down one ready-made thing someone gave away (a bench, a lantern, a stone) beside
// something it built, so its place fills in slowly with things it chose, between the things it builds. And, less
// often, it is offered one of its memories to raise something new from, in a quarter of its town (Life.raise): so
// its town grows between its cycles too, out of what it remembers, and stands while it does.
import { repeats, understand } from './memory.js';
import * as mind from './mind.js';
import { aroundOffer, loadCatalogue } from './models.js';
import { readSenses } from './senses.js';
import { AROUND, CARD, placeNear, setDown } from './world.js';

const KEPT = 24; // moments kept between cycles (it is told the last few)
const DRIFT_AFTER = 4 * 60000; // with no moment for this long, its body moves on by itself
const STUCK = 3; // moments in a row in one place, after which it is asked to go somewhere else
const NEAR_WAKE = 45000; // no moment this close to a cycle (or a quarter of the time between them, when that is shorter)
const FULL_GAP = 1500; // at full power, the pause between one moment and the next
const COOL_BY = 5; // degrees under its ceiling the card comes back to before it goes on at full power
const BRING_EVERY = 6; // the least time between one thing it sets down and the next, in its usual moments (~9 minutes)
const SAME_HERE = 2; // the most of one thing it is offered to set down beside one thing it built
const SAME_EVERYWHERE = 3; // ... and in its whole place
const FULL_EVERY = 40; // ... once every place round what it built is taken, and something has to make way (~an hour)
const RAISE_EVERY = 20; // the least time between one thing it raises from a memory and the next, in its moments (~30 minutes)

const until = (ms) => (ms < 90000 ? 'in about a minute' : `in about ${Math.round(ms / 60000)} minutes`);
const since = (iso, now = Date.now()) => {
  const min = Math.round((now - Date.parse(iso)) / 60000);
  return min < 2 ? 'a minute ago' : min < 90 ? `${min} minutes ago` : `${Math.round(min / 60)} hours ago`;
};
export const clock = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export class Moments {
  constructor(life) {
    this.life = life;
    this.timer = null;
    this.running = false;
    this.heldSince = null; // since when a life it shares the house with has had the card while it had nothing to say
    this.musing = null; // the moment it is thinking aloud for right now, at full power
  }

  get every() {
    return (this.life.cfg.rhythm.momentSeconds || 0) * 1000;
  }

  get enabled() {
    return this.every > 0 && !this.life.cfg.recording;
  }

  /** Its full power, while its keeper has it on (cooling or not). */
  get power() {
    const p = this.life.state?.power;
    return this.enabled && p?.full ? p : null;
  }

  /** Whether it is thinking without pause right now: full power, and the card not too hot. */
  get full() {
    return Boolean(this.power) && !this.power.cooling;
  }

  start() {
    if (this.enabled) this.schedule();
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  schedule(ms) {
    clearTimeout(this.timer);
    if (this.life.paused) {
      this.timer = null;
      return;
    }
    const jitter = this.life.cfg.rhythm.jitter ?? 0.2;
    const base = this.full ? FULL_GAP : this.every;
    this.timer = setTimeout(() => this.tick(), ms ?? base * (1 + (Math.random() * 2 - 1) * jitter));
    this.timer.unref?.();
  }

  async tick() {
    try {
      if (this.power && Date.now() >= Date.parse(this.power.until)) this.life.setPower(false, { why: 'its time ran out' });
      await this.one();
    } catch (err) {
      // a moment that goes wrong is only a moment missed
      console.error(`a moment went wrong: ${err.message}`);
    } finally {
      if (this.enabled && !this.life.paused) this.schedule();
    }
  }

  /** At full power: too hot, and it slows to its usual moments; cool again, and it goes on. */
  heat(senses) {
    const p = this.power;
    const t = senses.gpu?.tempC;
    if (!p || !Number.isFinite(t)) return;
    const max = this.life.cfg.power.maxTempC;
    if (!p.cooling && t >= max) {
      p.cooling = true;
      this.life.journalAdd({ kind: 'power', text: `The card reached ${t}°, so it slowed to its usual moments until the card cooled.` });
    } else if (p.cooling && t <= max - COOL_BY) p.cooling = false;
    else return;
    this.life.saveState();
    this.life.emit('status', this.life.status());
  }

  /** Why it can't have a moment now (null when it can), from what it is doing and who else is on the card. */
  async blocked(senses) {
    const life = this.life;
    if (!life.state || life.busy || life.paused) return 'awake or paused';
    if (life.nextWakeAt && life.nextWakeAt - Date.now() < Math.min(NEAR_WAKE, life.cfg.rhythm.cycleMinutes * 15000)) return 'its cycle is near';
    const c = life.cfg.courtesy;
    if (!c.enabled) return null;
    const p = await life.brain.presence();
    if (!p.reachable) return 'unreachable';
    // at full power, the work on the card while its own model is there is its own
    if (senses.gpu && senses.gpu.util > c.maxGpuBusy && !(this.full && p.ownState === 'loaded')) return 'the card is busy';
    // Household models stay in `others` even when they share the ID of `brain.eyes`.
    // Also check activeHousemate() before returning early on ownState === 'loaded' or empty router (e.g. shared model
    // or a housemate running `makeWaiting()` on the GPU with :8180 unloaded).
    const household = new Set(c.household || []);
    const others = p.others.filter((m) => m !== life.cfg.brain.eyes || household.has(m));
    const busyMate = typeof life.activeHousemate === 'function' ? await life.activeHousemate() : null;
    if (busyMate) {
      if (others.length && others.every((m) => household.has(m))) this.heldSince = Date.now();
      return 'its household has the card';
    }
    if (p.ownState === 'loaded') {
      this.heldSince = null;
      return null;
    }
    // Its model is not on the card. An empty card it takes, as a cycle would (nobody makes way). It never puts its
    // model in place of anyone else's; only in place of a household life's, and (unless it is at full power) only once
    // that life has had a turn of its own.
    if (!others.length) {
      this.heldSince = null;
      return null;
    }
    if (others.some((m) => !household.has(m))) {
      this.heldSince = null;
      return 'its model is not on the card';
    }
    this.heldSince ??= Date.now();
    if (!this.full && Date.now() - this.heldSince < (life.cfg.rhythm.momentTurnMinutes ?? 6) * 60000) return 'its household has the card';
    this.heldSince = null;
    return null;
  }

  /** One moment: thought, or (when it can't think now) drifted. Returns what it did, or null. */
  async one() {
    if (this.running || !this.life.state) return null;
    this.running = true;
    try {
      const senses = await readSenses();
      this.heat(senses);
      const why = await this.blocked(senses);
      if (!why) return await this.think(senses);
      if (why === 'awake or paused' || why === 'its cycle is near') return null;
      const last = this.life.state.about;
      if (!last || Date.now() - Date.parse(last.since) > DRIFT_AFTER) return this.drift();
      return null;
    } finally {
      this.running = false;
    }
  }

  async think(senses) {
    const life = this.life;
    const s = life.state;
    const told = (s.moments || []).filter((m) => !m.drift);
    // a few moments in a row in one place, and it is asked to go somewhere else
    const here = s.about?.at;
    const stuck = told.length >= STUCK && told.slice(-STUCK).every((m) => m.at === here) ? this.where(s.about).name || 'your card' : null;
    const all = mind.momentPlaces(s.world);
    const away = all.filter((p) => p !== stuck && p !== 'stay');
    const places = stuck && away.length ? away : all;
    const lastCycle = life.cycles.at(-1);
    const power = this.power;
    const ctx = {
      senses,
      about: s.about && this.where(s.about),
      thought: lastCycle?.diary || '',
      since: lastCycle ? since(lastCycle.at) : 'never',
      next: life.nextWakeAt ? until(life.nextWakeAt - Date.now()) : 'soon',
      moments: told,
      stuck,
      waiting: life.letters.filter((l) => !l.readAt && ['allowed', 'pending'].includes(l.screen?.status ?? 'allowed')).length,
      power: power ? { until: clock(new Date(power.until)), cooling: Boolean(power.cooling) } : null,
      before: this.lastGpu ?? null, // how the card was at its last moment
      bring: await this.bringable(lastCycle?.diary || ''),
      raise: this.raisable(),
    };
    this.lastGpu = senses.gpu;
    const system = mind.systemPrompt(s, life.cfg);
    try {
      // at full power, it thinks aloud first, and whoever is watching sees the words as they come
      if (this.full) {
        this.musing = (s.about?.n ?? 0) + 1;
        life.emit('status', life.status());
        const res = await life.brain.complete({ kind: 'muse', system, user: mind.musePrompt(ctx), maxTokens: 140, temperature: 0.85, onToken: (t) => life.emit('stream', { kind: 'muse', delta: t }) });
        ctx.mused = mind.cleanProse(res.text, 500);
        if (life.busy || life.paused) return null;
      }
      const raw = await life.brain.complete({ kind: 'moment', system, user: mind.momentPrompt(ctx), maxTokens: ctx.bring.length || ctx.raise ? 150 : 90, temperature: 0.9, schema: mind.momentSchema(places, ctx.bring, ctx.raise) });
      // the cycle may have begun (or life paused) while it thought
      if (life.busy || life.paused) return null;
      const read = mind.readMoment(raw.text, places, ctx.bring, ctx.raise);
      // what it already said lately, said again in other words, is left unsaid ("The curve holds" after "The curve is
      // still holding": by meaning, rewordings of one thought sit at 0.92 and up, something new below 0.9)
      const lately = told.slice(-6).map((m) => m.say).filter(Boolean);
      if (read.say) await understand([read.say, ...lately]);
      if (read.say && lately.some((said) => repeats(read.say, said, { words: 0.4, meant: 0.92 }))) read.say = '';
      const at = read.go === 'stay' ? (s.about?.at ?? 'card') : read.go === 'card' ? 'card' : s.world.things.find((t) => t.name === read.go)?.id ?? 'card';
      const set = read.bring ? this.setDown(at, read.bring, { why: read.why, say: read.say }) : null;
      if (ctx.raise) s.raiseOffered = new Date().toISOString(); // offered and answered: not offered again for a while, either way
      const raised = read.raise ? await life.raise(ctx.raise, read.raise).catch((err) => (console.error(`raising "${read.raise}" failed: ${err.message}`), null)) : null;
      if (life.busy || life.paused) return null;
      return this.record({ at: raised?.thing ?? at, doing: read.doing, say: read.say, time: senses.time, thought: ctx.mused, ...set, ...(raised ? { raised: raised.raised, quarter: raised.quarter } : {}) });
    } finally {
      this.musing = null;
    }
  }

  /**
   * What it may set down this moment, if anything: a few borrowed things that suit where it is and what it last thought
   * (by meaning). Offered at most every BRING_EVERY, and while every place round what it built is taken, only every
   * FULL_EVERY, so its place fills slowly and then changes slowly.
   */
  async bringable(thought) {
    const life = this.life;
    const s = life.state;
    const standing = s.world.things.filter((t) => !t.ruin);
    if (!standing.length || !life.cfg.rhythm.bring) return [];
    const last = s.brought ? Date.now() - Date.parse(s.brought) : Infinity;
    const room = standing.some((t) => (t.around?.length ?? 0) < AROUND);
    if (last < (room ? BRING_EVERY : FULL_EVERY) * this.every) return [];
    life.catalogue ??= loadCatalogue();
    const here = s.world.things.find((t) => t.id === s.about?.at && !t.ruin) || standing[Math.floor(Math.random() * standing.length)];
    // what it already has enough of is not offered again: twice beside the thing it is by, or SAME_EVERYWHERE times in
    // its place (its thoughts circle round a few things, and so would what it is offered: a street of one stone)
    const count = (things) => things.flatMap((t) => (t.around || []).map((a) => a.name)).reduce((m, n) => m.set(n, (m.get(n) || 0) + 1), new Map());
    const near = count([here]);
    const all = count(standing);
    const avoid = new Set([...all.keys()].filter((n) => (near.get(n) || 0) >= SAME_HERE || all.get(n) >= SAME_EVERYWHERE));
    return aroundOffer(life.catalogue, life.meaning, `${here.name}: ${here.plaque} ${thought}`.slice(0, 600), { salt: `${s.about?.n ?? 0}`, avoid });
  }

  /**
   * A memory it may raise something new from, now and then (at most every RAISE_EVERY moments since it was last
   * offered one), while its town has room: one of its stronger memories that nothing stands for yet, picked in turn.
   */
  raisable() {
    const life = this.life;
    const s = life.state;
    if (!life.cfg.rhythm.raise || !s.abilities?.includes('city')) return null;
    const last = s.raiseOffered ? Date.now() - Date.parse(s.raiseOffered) : Infinity;
    if (last < RAISE_EVERY * this.every || !placeNear(s.world, CARD)) return null;
    const raised = new Set(s.world.things.map((t) => t.memory).filter(Boolean));
    const held = Object.values(s.memory.shelves)
      .flat()
      .filter((m) => m.id && !raised.has(m.id) && m.text)
      .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
      .slice(0, 6);
    if (!held.length) return null;
    const m = held[(s.about?.n ?? 0) % held.length];
    return { id: m.id, text: m.text, because: m.because || [] };
  }

  /** It sets down what it chose beside the thing it went to (not its card, not a ruin), with why and what it said. What to tell, or null. */
  setDown(at, name, { why = '', say = '' } = {}) {
    const life = this.life;
    const thing = life.state.world.things.find((t) => t.id === at && !t.ruin);
    const model = life.catalogue?.byName.get(name);
    if (!thing || !model) return null;
    const { removed } = setDown(thing, { model: model.id, name, why, say }, { at: new Date().toISOString(), cycle: life.state.cycle });
    life.state.brought = new Date().toISOString();
    life.state.stats.brought = (life.state.stats.brought ?? 0) + 1;
    life.milestone('first-brought', `It set down something it borrowed beside ${thing.name}: ${name}.`);
    return { brought: name, removed: removed?.name || null };
  }

  /** Its body moving on by itself while it can't think: to something it built (newer and more tended more often). */
  drift() {
    const s = this.life.state;
    const here = s.about?.at;
    const things = s.world.things.filter((t) => !t.ruin && t.id !== here);
    const newest = Math.max(1, ...things.map((t) => t.tended ?? t.built ?? 0));
    const choices = [...things.map((t) => ({ at: t.id, w: 1 + (2 * (t.tended ?? t.built ?? 0)) / newest })), ...(here === 'card' ? [] : [{ at: 'card', w: 0.8 }])];
    if (!choices.length) return null;
    let r = Math.random() * choices.reduce((a, c) => a + c.w, 0);
    const pick = choices.find((c) => (r -= c.w) <= 0) || choices.at(-1);
    return this.record({ at: pick.at, doing: 'look', say: '', time: clock(new Date()), drift: true });
  }

  record(m) {
    const s = this.life.state;
    const n = (s.about?.n ?? 0) + 1;
    s.about = { n, at: m.at, doing: m.doing, say: m.say, since: new Date().toISOString(), ...(m.thought ? { thought: m.thought } : {}), ...(m.drift ? { drift: true } : {}), ...(m.brought ? { brought: m.brought, ...(m.removed ? { removed: m.removed } : {}) } : {}), ...(m.raised ? { raised: m.raised, ...(m.quarter ? { quarter: m.quarter } : {}) } : {}) };
    s.moments = [...(s.moments || []), { ...this.where(s.about), time: m.time }].slice(-KEPT);
    if (!m.drift) {
      s.stats.moments = (s.stats.moments ?? 0) + 1;
      this.life.milestone('first-moment', 'It had its first moment between cycles: it went about its place on its own.');
    }
    this.life.saveState();
    this.life.emit('status', this.life.status());
    return s.about;
  }

  /** A moment with the name of where it was, for telling it later (a thing it built may since have been renamed or gone). */
  where(about) {
    const thing = about.at !== 'card' && this.life.state.world.things.find((t) => t.id === about.at);
    return {
      at: thing ? thing.id : 'card',
      name: thing?.name ?? '',
      doing: about.doing,
      say: about.say,
      ...(about.thought ? { thought: about.thought } : {}),
      ...(about.drift ? { drift: true } : {}),
      ...(about.brought ? { brought: about.brought, ...(about.removed ? { removed: about.removed } : {}) } : {}),
      ...(about.raised ? { raised: about.raised, ...(about.quarter ? { quarter: about.quarter } : {}) } : {}),
    };
  }

  /** After a cycle its body is where the cycle left it: by what it built or tended, or at its card. */
  afterCycle(action) {
    const s = this.life.state;
    const at = ['build', 'tend'].includes(action) && s.world.at ? s.world.at : 'card';
    s.moments = [];
    s.about = { n: (s.about?.n ?? 0) + 1, at, doing: action === 'rest' ? 'sit' : 'look', say: '', since: new Date().toISOString() };
  }
}
