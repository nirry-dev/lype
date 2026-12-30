// Dependency pause/stop lifecycle: aborting in-flight Maker process trees cleanly, blocking post-cycle
// night/maker/polling work when paused, and stopping/restarting moments timers with pause/resume.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createBrain } from '../server/brain.js';
import { loadConfig } from '../server/config.js';
import { Life } from '../server/life.js';
import { createStore } from '../server/store.js';

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function makeTempDir(prefix = 'iterant-pause-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

function makeLife(dir, overrides = {}) {
  const cfg = loadConfig(['--config', 'none.json', '--mock', '--data', dir]);
  cfg.rhythm.nightEvery = 1;
  cfg.rhythm.momentSeconds = 60;
  cfg.courtesy.enabled = false;
  cfg.maker = { enabled: false, ...overrides.maker };
  cfg.pals = { mode: 'open', list: [{ url: 'http://127.0.0.1:1/api/outbox', card: 'sib-model' }], pollMinutes: 60, ...overrides.pals };
  if (overrides.paused != null) cfg.paused = overrides.paused;
  const seed = join(dir, 'seed.md');
  writeFileSync(seed, '# Seed\n- You are new, born {{born}}.\n- You like testing pause boundaries.\n');
  cfg.seedFile = seed;
  return new Life({ config: cfg, store: createStore(dir), brain: createBrain(cfg.brain) });
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

async function waitFor(fn, timeoutMs = 5000, stepMs = 50) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return fn();
}

test('life.pause() aborts an in-flight Maker process tree and reverts the entry to waiting without burning tries', async () => {
  const dir = makeTempDir();
  const childPidFile = join(dir, 'grandchild.pid');
  const script = join(dir, 'fake-maker.mjs');
  writeFileSync(
    script,
    `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(childPidFile)}, String(grand.pid));
setInterval(() => {}, 1000);
`,
  );

  const life = makeLife(dir, {
    maker: { enabled: true, python: process.execPath, script, timeoutMinutes: 1 },
  });
  life.birth();
  const id = life.maker.request('a carved cedar archway', { cycle: 1 });
  assert.ok(id);

  const making = life.maker.makeOne();
  const started = await waitFor(() => existsSync(childPidFile) && life.maker.activeChild != null, 5000);
  assert.ok(started, 'maker child and grandchild should start');
  const grandPid = Number(readFileSync(childPidFile, 'utf8').trim());
  assert.ok(isPidAlive(grandPid), 'grandchild process should be alive before pause');
  assert.equal(life.maker.read(id).status, 'making');

  life.pause();
  const done = await making;
  assert.equal(done.aborted, true);
  assert.equal(done.status, 'waiting');

  const saved = life.maker.read(id);
  assert.equal(saved.status, 'waiting', 'aborted job must revert to waiting');
  assert.equal(saved.tries || 0, 0, 'aborted job must not burn a retry');
  assert.ok(!life.journal.some((j) => j.kind === 'made' && j.failed), 'no failed made journal entry should be recorded');

  const dead = await waitFor(() => !isPidAlive(grandPid), 5000);
  assert.equal(dead, true, 'grandchild process must be killed by tree-kill on pause');
  life.stop();
});

test('life.pause() mid-cycle lets runCycle finish cleanly, skips runNight and makeWaiting, and stops moments', async () => {
  const dir = makeTempDir();
  const life = makeLife(dir);
  life.birth();
  life.start();
  assert.ok(life.moments.timer, 'moments timer should run when unpaused');

  let nightRan = false;
  let makeWaitingRan = false;
  const origRunCycle = life.runCycle.bind(life);
  life.runCycle = async (senses) => {
    const rec = await origRunCycle(senses);
    life.pause();
    return rec;
  };
  life.runNight = async () => {
    nightRan = true;
  };
  life.makeWaiting = async () => {
    makeWaitingRan = true;
  };

  const res = await life.wake('test');
  assert.equal(res.ok, true);
  assert.equal(nightRan, false, 'runNight must be skipped when paused mid-cycle');
  assert.equal(makeWaitingRan, false, 'makeWaiting must be skipped when paused mid-cycle');
  assert.equal(life.busy, false);
  assert.equal(life.phase, 'paused');
  assert.equal(life.moments.timer, null, 'moments timer must remain stopped while paused');
  assert.equal(life.nextWakeAt, null, 'no next wake should be scheduled while paused');
  life.stop();
});

test('while paused, pollPals, readCard, readNeighbor, and makeWaiting no-op; resume restarts moments and wake timer', async () => {
  const dir = makeTempDir();
  const life = makeLife(dir, {
    paused: true,
    maker: { enabled: true, python: process.execPath, script: join(dir, 'unused.mjs') },
  });
  life.birth();
  life.maker.request('a stone lantern', { cycle: 1 });
  life.start();
  assert.equal(life.moments.timer, null, 'moments must not start while booted paused');
  assert.equal(life.phase, 'paused');

  let brainCalls = 0;
  let fetchCalls = 0;
  life.brain.loaded = async () => {
    brainCalls++;
    return [];
  };
  life.brain.presence = async () => {
    brainCalls++;
    return { reachable: true, ownState: 'unloaded', others: [] };
  };

  const polled = await life.pollPals(async () => {
    fetchCalls++;
    return {};
  });
  assert.deepEqual(polled, []);
  await life.readCard();
  await life.readNeighbor();
  await life.makeWaiting();

  assert.equal(fetchCalls, 0, 'pollPals must not fetch while paused');
  assert.equal(brainCalls, 0, 'readCard/makeWaiting must not call brain while paused');

  life.resume();
  assert.equal(life.paused, false);
  assert.equal(life.phase, 'quiet');
  assert.ok(life.moments.timer, 'resume must restart moments timer');
  assert.ok(life.nextWakeAt && life.nextWakeAt > Date.now(), 'resume must schedule next wake');

  life.stop();
});
