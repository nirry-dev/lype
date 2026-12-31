// Pillar 2 tests: Selective prefrontal trigger, tabular feature alignment, Track-1-safe intuition phrasing,
// graceful offline fallback, and homeostatic logprob-coupled affect recovery.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createBrain } from '../server/brain.js';
import { loadConfig } from '../server/config.js';
import { homeostaticMoodStep, nightMoodRecovery } from '../server/measure.js';
import {
  PrefrontalClient,
  buildTabularFeatures,
  evaluatePrefrontalTrigger,
  formatPrefrontalIntuition,
  prefrontalActionId,
} from '../server/prefrontal.js';
import { Life, publicCycle } from '../server/life.js';
import { createStore } from '../server/store.js';

const root = mkdtempSync(join(tmpdir(), 'iterant-prefrontal-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('evaluatePrefrontalTrigger fires selectively on action ruts and affect gaps, never on unbuilt workbench notes', () => {
  const calmCycles = [{ action: 'forage' }, { action: 'build' }, { action: 'write' }];
  assert.equal(evaluatePrefrontalTrigger({ cycles: calmCycles, mood: { calm: 0.7 }, lastMeasured: { steadiness: 0.68 } }).shouldFire, false);
  assert.equal(evaluatePrefrontalTrigger({ cycles: [{ action: 'rest' }, { action: 'write' }], mood: { calm: 0.7 }, lastMeasured: { steadiness: 0.68 }, workbenchCount: 3 }).shouldFire, false);

  const rutCycles = [{ action: 'rest' }, { action: 'rest' }, { action: 'rest' }];
  const rutTrig = evaluatePrefrontalTrigger({ cycles: rutCycles, mood: { calm: 0.7 }, lastMeasured: { steadiness: 0.68 } });
  assert.equal(rutTrig.shouldFire, true);
  assert.ok(rutTrig.reasons.some((r) => r.startsWith('rut:rest:3')));

  const gapTrig = evaluatePrefrontalTrigger({ cycles: calmCycles, mood: { calm: 1.0 }, lastMeasured: { steadiness: 0.62 } });
  assert.equal(gapTrig.shouldFire, true);
  assert.ok(gapTrig.reasons.some((r) => r.startsWith('affect_gap:')));
});

test('buildTabularFeatures returns 18 finite normalized values and intuition phrasing is verb-free interoception with zero Track-2 jargon', () => {
  const tab = buildTabularFeatures({
    senses: { gpu: { tempC: 61, util: 35, memUsedMb: 8192, memTotalMb: 16376, powerW: 120 } },
    mood: { lonely: 0.1, curious: 0.4, calm: 0.85, warm: 0.7, restless: 0.1 },
    measured: { steadiness: 0.68, hesitations: 5, chance: 2, gap: 0.4 },
    lettersCount: 1,
    momentsCount: 4,
    recalledCount: 1,
    hasWork: true,
    cycles: [{ action: 'rest' }, { action: 'rest' }],
  });
  assert.equal(tab.length, 18);
  assert.ok(tab.every(Number.isFinite));

  const hint = formatPrefrontalIntuition(
    { best_action: 'tend', avoid_rest: true, predicted_temp_c: 78, dream_top_sequence: ['build', 'write'] },
    { trigger: { rutStreak: 3, affectGap: 0.35, reasons: ['rut:rest:3', 'affect_gap:+0.35'] } },
  );
  assert.match(hint, /predictable groove/);
  assert.match(hint, /more hesitation than the calm/);
  assert.match(hint, /78 degrees/);
  assert.doesNotMatch(hint, /\b(try|trying)\s+to\s+(rest|tend|build|draw|write|forage|ask|errand)\b/i);
  assert.doesNotMatch(hint, /\b(build|write|tend)\b/i, 'dream_top_sequence verbs must never be echoed');
  for (const banned of ['JEPA', 'SIGReg', '127.0.0.1', '18198', 'sidecar', 'neural']) {
    assert.ok(!hint.includes(banned), `forbidden term leaked into hint: ${banned}`);
  }
});

test('PrefrontalClient fails silently when disabled or offline and publicCycle strips prefrontal metadata', async () => {
  const disabled = new PrefrontalClient({ prefrontal: { enabled: false, url: 'http://127.0.0.1:18198' } });
  assert.equal(await disabled.cue({ tabular: new Array(18).fill(0) }), null);

  const failing = new PrefrontalClient(
    { prefrontal: { enabled: true, url: 'http://127.0.0.1:18198' } },
    { fetchFn: async () => { throw new Error('ECONNREFUSED'); } },
  );
  assert.equal(await failing.cue({ tabular: new Array(18).fill(0) }), null);

  const stripped = publicCycle({
    n: 12,
    letters: [],
    replies: [],
    prefrontal: { reasons: ['rut:rest:3'], bestAction: 'build' },
  });
  assert.equal('prefrontal' in stripped, false);
});

test('homeostaticMoodStep and nightMoodRecovery prevent permanent calm=1.0 / restless=0.0 saturation', () => {
  let mood = { lonely: 0, curious: 0.1, calm: 1.0, warm: 0.9, restless: 0.0 };
  for (let i = 0; i < 4; i++) {
    mood = homeostaticMoodStep(mood, {
      reflectionFeelings: { lonely: 0, curious: 0.1, calm: 1.0, warm: 0.9, restless: 0.0 },
      measured: { steadiness: 0.65 },
      action: 'rest',
      recentActions: ['rest', 'rest', 'rest'],
    });
  }
  assert.ok(mood.calm < 0.9, `expected calm to unpeg from 1.0, got ${mood.calm}`);
  assert.ok(mood.restless > 0.15, `expected restless to rise during rest rut, got ${mood.restless}`);
  assert.ok(mood.curious > 0.2, `expected curious to recover from 0.1, got ${mood.curious}`);

  const afterNight = nightMoodRecovery(
    { lonely: 0, curious: 0.1, calm: 1.0, warm: 0.85, restless: 0.0 },
    [{ measured: { steadiness: 0.68 } }, { measured: { steadiness: 0.72 } }],
  );
  assert.ok(afterNight.calm < 0.95, `night recovery should not keep calm pegged at 1.0 (got ${afterNight.calm})`);
  assert.ok(afterNight.restless > 0.0, `night recovery should keep restless responsive (got ${afterNight.restless})`);
  assert.ok(afterNight.curious > 0.15, `night recovery should lift flattened curiosity (got ${afterNight.curious})`);
});

test('prefrontalActionId maps forage and all action kinds cleanly into 0..6', () => {
  assert.equal(prefrontalActionId('rest'), 0);
  assert.equal(prefrontalActionId('tend'), 1);
  assert.equal(prefrontalActionId('build'), 2);
  assert.equal(prefrontalActionId('draw'), 3);
  assert.equal(prefrontalActionId('write'), 4);
  assert.equal(prefrontalActionId('ask'), 5);
  assert.equal(prefrontalActionId('forage'), 5);
  assert.equal(prefrontalActionId('errand'), 6);
  assert.equal(prefrontalActionId('unknown-future-action'), 0);
});

test('Life.runCycle and Life.runNight send real 768-d embeddings and dayTransitions to JEPA v3', async () => {
  const dir = join(root, 'wired');
  const cfg = loadConfig(['--config', 'none.json', '--mock', '--data', dir]);
  cfg.rhythm.nightEvery = 2;
  cfg.courtesy.enabled = false;
  cfg.courtesy.maxGpuBusy = 101;
  cfg.prefrontal.enabled = true;
  cfg.prefrontal.url = 'http://127.0.0.1:18198';
  cfg.prefrontal.nightUpdate = true;
  cfg.prefrontal.affectGapTrigger = 0.0;
  cfg.prefrontal.rutStreakTrigger = 2;
  const seed = join(root, 'seed.md');
  writeFileSync(seed, '# Seed\n- You are new.\n');
  cfg.seedFile = seed;
  const brain = createBrain(cfg.brain);
  const life = new Life({ config: cfg, store: createStore(dir), brain });
  life.birth();
  life.welcome();

  const unit768 = Float32Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
  const sent = [];
  life.meaning = {
    enabled: true,
    up: true,
    ensure: async () => true,
    get: () => unit768,
    alike: () => null,
    closeness: () => null,
  };
  life.prefrontal = new PrefrontalClient(cfg, {
    fetchFn: async (url, opts) => {
      const body = JSON.parse(opts.body);
      sent.push({ url, body });
      if (url.endsWith('/v3/hippocampal_night')) {
        const salience = Object.fromEntries((body.memory_candidates || []).map((mc) => [mc.id, { salience_boost: 0.12 }]));
        return { ok: true, json: async () => ({ salience, online_updated: true }) };
      }
      return { ok: true, json: async () => ({ avoid_rest: true, ood_distance: 0.4, predicted_temp_c: 55 }) };
    },
  });

  await life.wake('test');
  await life.wake('test');
  clearTimeout(life.timer);

  const cueCall = sent.find((x) => x.url.endsWith('/v3/prefrontal_cue'));
  assert.ok(cueCall, 'expected prefrontal_cue to fire');
  assert.equal(cueCall.body.embedding_f32.length, 768, 'expected real 768-d embedding to be forwarded');

  const nightCall = sent.find((x) => x.url.endsWith('/v3/hippocampal_night'));
  assert.ok(nightCall, 'expected hippocampal_night to fire');
  assert.equal(nightCall.body.online_update, true, 'expected online_update to follow config');
  assert.ok(nightCall.body.day_transitions.length >= 1, 'expected real day_transitions from day records');
  assert.equal(nightCall.body.day_transitions[0].emb_t.length, 768);
  assert.equal(nightCall.body.day_transitions[0].emb_t1.length, 768);
});
