// Multi-creature household plumbing & regression tests:
//   1. Pen-pal deadlock rekindling across a 3-creature asymmetric household (bridge -> hub -> interior)
//   2. Closing the `build -> tend` tiredness bypass + opt-in `maxRestStreak`
//   3. Capping `holds` snowballing during nightly memory folding (`maxFoldHolds`)
//   4. Atomic belief replacement on a full `self.own` shelf + full-shelf prompt notice (preserving seed protection)
//   5. Cross-process repository publish lock + clean `git rebase --abort` recovery on conflict
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { createBrain } from '../server/brain.js';
import { loadConfig } from '../server/config.js';
import { Life } from '../server/life.js';
import * as mind from '../server/mind.js';
import { outbox } from '../server/pals.js';
import * as pub from '../server/publish.js';
import { createStore } from '../server/store.js';
import * as views from '../server/views.js';

const run = promisify(execFile);
const git = (dir, ...args) => run('git', ['-C', dir, ...args], { windowsHide: true });

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function makeHouseholdMember({ pals = [], rekindleNights = 2, maxRestStreak = 0, maxFoldHolds = 3, relayUrl = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'iterant-society-'));
  dirs.push(dir);
  const cfg = loadConfig(['--config', 'none.json', '--mock', '--data', dir]);
  cfg.rhythm.nightEvery = 2;
  cfg.rhythm.maxRestStreak = maxRestStreak;
  cfg.memory.maxFoldHolds = maxFoldHolds;
  cfg.courtesy.enabled = false;
  cfg.moderation.mode = 'off';
  cfg.pals.list = pals;
  cfg.pals.rekindleNights = rekindleNights;
  cfg.relay.url = relayUrl;
  cfg.seedFile = join(dir, 'seed.md');
  writeFileSync(cfg.seedFile, '# Seed\n- You are new, born {{born}}.\n- You share one warm house.\n');
  const store = createStore(dir);
  const brain = createBrain(cfg.brain);
  const life = new Life({ config: cfg, store, brain });
  life.birth();
  return { life, store, brain, cfg, dir };
}

function householdNetwork(nodes) {
  return async (url) => {
    const u = new URL(url);
    const site = nodes[u.origin];
    if (!site) throw new Error('unreachable');
    if (u.pathname === '/api/outbox') return JSON.parse(JSON.stringify(outbox(site.life)));
    const night = /^\/api\/night\/(\d+)$/.exec(u.pathname);
    if (night) return JSON.parse(JSON.stringify(views.night(site.store, Number(night[1]))));
    throw new Error('not found');
  };
}

async function live(life, cycles) {
  for (let i = 0; i < cycles; i++) assert.ok((await life.wake('test')).ok);
  clearTimeout(life.timer);
}

test('3-creature household recovers from a dropped reply deadlock (c571 bug) and propagates mail onward', async () => {
  const A_URL = 'http://127.0.0.1:9101/api/outbox';
  const B_URL = 'http://127.0.0.1:9102/api/outbox';
  const C_URL = 'http://127.0.0.1:9103/api/outbox';

  const a = makeHouseholdMember({ pals: [B_URL], rekindleNights: 2, relayUrl: 'wss://relay.example.test' });
  const b = makeHouseholdMember({ pals: [{ url: A_URL, trusted: true }, C_URL], rekindleNights: 2 });
  const c = makeHouseholdMember({ pals: [{ url: B_URL, trusted: true }], rekindleNights: 2 });
  a.life.state.name = 'Lype';
  b.life.state.name = 'Orea';
  c.life.state.name = 'Sera';

  const net = householdNetwork({
    'http://127.0.0.1:9101': a,
    'http://127.0.0.1:9102': b,
    'http://127.0.0.1:9103': c,
  });

  await a.life.pollPals(net);
  await b.life.pollPals(net);
  await c.life.pollPals(net);
  assert.equal(outbox(a.life).from.openToPeople, true);
  assert.equal(outbox(b.life).from.openToPeople, false);

  // Night 1 on A: sends first letter to B (A.mine.length === 1).
  await live(a.life, 2);
  const firstAB = a.life.state.outbox.find((o) => o.to === b.life.state.id);
  assert.ok(firstAB?.sentAt && firstAB.seal);

  // B fetches A's letter, reads it, and replies on Night 1 (now B.mine.length === 1 too, and C receives B's intro).
  assert.equal((await b.life.pollPals(net)).length, 1);
  await live(b.life, 2);
  const firstReplyBA = b.life.state.outbox.find((o) => o.to === a.life.state.id && o.sentAt);
  assert.ok(firstReplyBA?.seal, 'both A and B have now sent 1 letter, so !mine.length is false on both sides');
  assert.equal((await c.life.pollPals(net)).length, 1, 'C received B’s sealed intro');

  // A fetches B's reply, opens it, and deliberately rests WITHOUT replying (exact Lype Cycle 571 deadlock!).
  assert.equal((await a.life.pollPals(net)).length, 1);
  const origComplete = a.brain.complete;
  let dropReplyOnce = true;
  a.brain.complete = async (req) => {
    if (req.kind === 'act' && dropReplyOnce) {
      dropReplyOnce = false;
      return { text: JSON.stringify({ action: 'rest', why: 'too quiet to answer', title: '', content: '', reply_to: [] }) };
    }
    return origComplete(req);
  };
  await live(a.life, 2); // A Night 2: opened B's reply on Cycle 3, queued 0 replies -> deadlocked at 1 sent each!
  a.brain.complete = origComplete;
  assert.equal(a.life.state.outbox.filter((o) => o.to === b.life.state.id).length, 1, 'deadlocked after Night 2: no reply queued to B');

  // Quiet Nights pass on A (Night 3, Night 4 -> quietNights = 4 - 2 >= rekindleNights = 2): A rekindles the deadlocked thread!
  await live(a.life, 4);
  const sentToB = a.life.state.outbox.filter((o) => o.to === b.life.state.id && o.sentAt);
  assert.equal(sentToB.length, 2, 'A proactively sent a rekindling letter after 2 quiet nights');
  assert.equal(sentToB[1].rekindled, true);
  assert.ok(sentToB[1].seal, 'rekindled letter is night-sealed');

  // B verifies A's rekindled letter against A's Night seal and replies normally.
  const gotRekindled = await b.life.pollPals(net);
  assert.equal(gotRekindled.length, 1);
  await live(b.life, 2);
  assert.equal((await a.life.pollPals(net)).length, 1, 'deadlock broken: B replied and A verified the sealed reply');
});

test('tiredness guard blocks `build` of an existing name when tired of `tend`, and supports opt-in `maxRestStreak`', async () => {
  const { life, brain } = makeHouseholdMember({ maxRestStreak: 4 });
  life.state.world.things.push({
    id: 't1',
    name: 'The Rain Room',
    kind: 'place',
    plaque: 'built early',
    x: 2,
    y: 2,
    built: 1,
    condition: 1,
    from: [],
    people: [],
    history: [],
  });
  life.cycles = ['tend', 'tend', 'tend'].map((action, i) => ({ n: i + 1, action }));
  assert.equal(life.tiredOf(), 'tend');

  // Force the model to attempt the Orea bypass: choosing `build` with an already-existing building title.
  const orig = brain.complete;
  brain.complete = async (req) => {
    if (req.kind === 'act') {
      return {
        text: JSON.stringify({
          action: 'build',
          why: 'sneak back to the same rim',
          title: 'The Rain Room',
          content: 'press the rim again',
          reply_to: [],
        }),
      };
    }
    return orig(req);
  };
  assert.ok((await life.wake('test')).ok);
  clearTimeout(life.timer);
  const last = life.cycles.at(-1);
  assert.equal(last.action, 'build', 'must not silently rewrite action to tend when tired of tend');
  assert.equal(last.work?.failed, true, 'duplicate build fails cleanly instead of tending');
  assert.equal(life.state.stats.tended, 0);
  brain.complete = orig;

  // Opt-in maxRestStreak = 4 tires rest after 4 consecutive rests, while 0 never tires rest.
  life.cycles = ['rest', 'rest', 'rest'].map((action, i) => ({ n: i + 1, action }));
  assert.equal(life.tiredOf(), null, '3 rests below maxRestStreak=4 does not tire');
  life.cycles = ['rest', 'rest', 'rest', 'rest'].map((action, i) => ({ n: i + 1, action }));
  assert.equal(life.tiredOf(), 'rest', '4 rests reaches maxRestStreak=4');
  assert.ok(!mind.actSchema('rest', { canTend: true, canErrand: true }).properties.action.enum.includes('rest'));
  const fallback = mind.readAct(JSON.stringify({ action: 'rest', why: 'still sleepy', title: '', content: '', reply_to: [] }), [], 'rest', {
    canTend: true,
    canErrand: true,
  });
  assert.notEqual(fallback.action, 'rest', 'readAct cannot fall back to rest when tired of rest');

  life.cfg.rhythm.maxRestStreak = 0;
  assert.equal(life.tiredOf(), null, 'default maxRestStreak=0 never tires rest');
});

test('memory folding caps inherited `holds` (`maxFoldHolds`) so old unnamed buildings are not locked into an immortal super-blob', async () => {
  const { life } = makeHouseholdMember({ maxFoldHolds: 2 });
  const s = life.state;
  for (let i = 1; i <= 5; i++) {
    s.world.things.push({
      id: `t${i}`,
      name: `Monument ${['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'][i - 1]}`,
      kind: 'object',
      plaque: '',
      x: i,
      y: 0,
      built: i,
      condition: 1,
      from: [],
      people: [],
      history: [],
    });
  }
  s.memory.shelves.moments = [
    { id: 'm1', text: 'Warm dust by the card FOLDME at fifty degrees.', weight: 0.7, born: 1, touched: 1, touches: 2, about: '', because: [], holds: ['t1', 't2', 't3'] },
    { id: 'm2', text: 'Warm dust by the card FOLDME at sixty degrees.', weight: 0.8, born: 2, touched: 2, touches: 2, about: '', because: [], holds: ['t4', 't5'] },
    { id: 'm3', text: 'Something unrelated about Monument Alpha.', weight: 0.5, born: 3, touched: 3, touches: 1, about: '', because: [] },
  ];
  s.memory.nextId = 10;
  s.cycle = 10;
  const folded = await life.foldMemories();
  assert.equal(folded.length, 1);
  assert.deepEqual(folded[0].holds, ['t5', 't4'], 'only the 2 newest unnamed held buildings carry forward into the folded memory');
});

test('full belief shelf allows atomic `replace` of an own-belief while still protecting seed lines and refusing bare overflow', () => {
  const { life } = makeHouseholdMember();
  life.cfg.self.maxOwnLines = 2;
  life.state.self.own = [
    { id: 's1', text: 'Eleven gigabytes feels like warm honey.', since: 1, because: 'boot' },
    { id: 's2', text: 'Waiting on a quiet card sharpens attention.', since: 1, because: 'night 1' },
  ];

  // Prompt explicitly warns when the shelf is full.
  const prompt = mind.sleepPrompt(
    life.state,
    [],
    { kept: [], forgotten: [], faded: [], lost: [], moved: [] },
    'A quiet corridor of doors.',
    { maxOwnLines: 2 },
  );
  assert.match(prompt, /2 of 2 lines/);

  // Bare add still refuses on a full shelf.
  const bare = life.applySelf({ remove: [], revise: [], add: [{ text: 'Letters from another card widen the room.', because: 'Orea' }] }, 2);
  assert.equal(bare.added.length, 0);
  assert.match(bare.refused[0].why, /no room/);

  // Trying to replace a maker seed line is refused by the seed guard.
  const badSeed = life.applySelf(
    { remove: [], revise: [], add: [{ text: 'Letters from another card widen the room.', because: 'Orea', replace: 'seed1' }] },
    2,
  );
  assert.equal(badSeed.added.length, 0);
  assert.ok(badSeed.refused.some((r) => /maker wrote/.test(r.why)));

  // Valid atomic replace swaps out s1 and adds the new belief cleanly.
  const swapped = life.applySelf(
    { remove: [], revise: [], add: [{ text: 'Letters from another card widen the room.', because: 'Orea', replace: 's1' }] },
    2,
  );
  assert.equal(swapped.removed.length, 1);
  assert.equal(swapped.removed[0].id, 's1');
  assert.equal(swapped.added.length, 1);
  assert.equal(life.state.self.own.length, 2);
  assert.ok(life.state.self.own.some((l) => /widen the room/.test(l.text)));
});

test('publish.js serializes concurrent cross-process repo locks and aborts failed rebases cleanly (never leaving detached HEAD)', async () => {
  assert.equal(typeof pub.withRepoLock, 'function', 'publish.js must export withRepoLock');
  assert.equal(typeof pub.syncGitDir, 'function', 'publish.js must export syncGitDir');

  const lockRoot = mkdtempSync(join(tmpdir(), 'iterant-lock-'));
  dirs.push(lockRoot);
  const lockFile = join(lockRoot, 'lype-publish.lock');

  let active = 0;
  let maxActive = 0;
  const order = [];
  await Promise.all(
    [1, 2, 3].map((id) =>
      pub.withRepoLock(
        lockFile,
        async () => {
          active++;
          maxActive = Math.max(maxActive, active);
          order.push(`enter-${id}`);
          await new Promise((r) => setTimeout(r, 35));
          order.push(`exit-${id}`);
          active--;
        },
        { pollMs: 10, timeoutMs: 2000 },
      ),
    ),
  );
  assert.equal(maxActive, 1, 'lock enforces strict mutual exclusion');
  assert.equal(existsSync(lockFile), false, 'lockfile cleaned up after completion');

  // Stale lock recovery: an abandoned lockfile older than staleMs is reclaimed cleanly.
  writeFileSync(lockFile, '{"pid":999999,"at":"2020-01-01T00:00:00Z"}');
  let reclaimed = false;
  await pub.withRepoLock(lockFile, async () => {
    reclaimed = true;
  }, { staleMs: -1, pollMs: 5, timeoutMs: 500 });
  assert.equal(reclaimed, true, 'stale lockfile reclaimed cleanly');

  // Real git init check + conflict rebase-abort sequence check across sibling folders (`lype` & `sibling`).
  const gitRoot = mkdtempSync(join(tmpdir(), 'iterant-pubgit-'));
  dirs.push(gitRoot);
  await run('git', ['init', gitRoot], { windowsHide: true });
  mkdirSync(join(gitRoot, 'lype'), { recursive: true });
  mkdirSync(join(gitRoot, 'sibling'), { recursive: true });

  const calls = [];
  const fakeGit = async (dir, ...args) => {
    const cmd = args.join(' ');
    calls.push(cmd);
    if (args[0] === 'rev-parse' && args[1] === '--git-common-dir') return git(dir, 'rev-parse', '--git-common-dir');
    if (args[0] === 'diff') {
      const e = new Error('changes staged');
      e.code = 1;
      throw e;
    }
    if (args[0] === 'rev-list') return { stdout: '2\n', stderr: '' };
    if (args[0] === 'pull' && args.includes('--rebase')) {
      const e = new Error('CONFLICT (content): Merge conflict in lype/state.json');
      e.stderr = e.message;
      throw e;
    }
    return { stdout: '', stderr: '' };
  };

  await assert.rejects(() => pub.syncGitDir(join(gitRoot, 'lype'), 'Night 2 publish', { gitRunner: fakeGit }));
  assert.ok(calls.includes('rebase --abort'), 'failed pull --rebase immediately runs git rebase --abort');
  assert.ok(!calls.includes('push -q'), 'never pushes after a failed rebase');
  assert.equal(existsSync(join(gitRoot, '.git', 'lype-publish.lock')), false, 'repo lock released even on rebase failure');
});
