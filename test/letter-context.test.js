// Invented letters and a local stub. No socket, sensors, model or viewer needed.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../server/config.js';
import { Life } from '../server/life.js';
import { createStore } from '../server/store.js';
import { letters } from '../server/views.js';

const asked = 'Is it raining? Is the stone wet yet? Please te…';
const answer = { from: 'Reader', person: 'visitor', text: 'The stone is dry.', question: 'q29' };
const start = Date.UTC(2020, 0, 1);
const iso = (ms) => new Date(ms).toISOString();
const senses = { weekday: 'Monday', time: '12:00', partOfDay: 'afternoon', date: 'June 1', gpu: null };

function fixture(t, mode = 'off') {
  const dir = mkdtempSync(join(tmpdir(), 'letter-context-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = loadConfig(['--config', join(dir, 'none.json'), '--mock', '--data', dir]);
  config.moderation.mode = mode;
  config.seedFile = join(dir, 'seed.md');
  writeFileSync(config.seedFile, '- A test.\n');
  const prompts = {};
  const brain = {
    label: 'stub',
    async complete({ kind, user }) {
      prompts[kind] = user;
      return { text: kind === 'act' ? JSON.stringify({ action: 'ask', content: 'Is it windy?' }) : '{}' };
    },
  };
  const store = createStore(dir);
  const life = new Life({ config, store, brain });
  life.birth();
  life.state.cycle = 29;
  life.state.questions = [{ id: 'q29', cycle: 29, text: asked, at: iso(start), open: true }];
  life.saveState();
  return { life, prompts, reload: () => new Life({ config, store, brain }) };
}

test('the full saved wording accompanies a held answer when later read, even after the original row disappears', async (t) => {
  const { life, prompts, reload } = fixture(t, 'keeper');
  const receipt = life.addLetter({ ...answer, questionText: 'Not the question.' });
  assert.equal(receipt.question, answer.question);
  assert.equal(receipt.questionText, asked);
  assert.equal(receipt.status, 'held');
  assert.deepEqual(letters(life), []);
  assert.equal(letters(life, answer.person)[0].questionText, asked);
  life.state.questions = [];
  life.saveState();
  const later = reload();
  assert.equal(later.decide(receipt.id, 'allow').ok, true);
  const cycle = await later.runCycle(senses);
  assert.equal(cycle.letters[0].question, 'q29');
  assert.ok(prompts.think.includes('It answers a question you asked: "' + asked + '"'));
  assert.ok(prompts.think.includes(answer.text));
  assert.ok(!prompts.think.includes('Not the question.'));
  assert.equal(letters(later)[0].questionText, asked);
});

test('the fourth question closes the oldest, but a letter queued in its open interval keeps that context', async (t) => {
  const { life, reload, prompts } = fixture(t);
  for (const n of [30, 31]) life.state.questions.push({ id: 'q' + n, cycle: n, text: 'Another?', at: iso(start + n), open: true });
  life.state.cycle = 31;
  const cycle = await life.runCycle(senses);
  const later = reload();
  const old = later.state.questions[0];
  assert.equal(old.open, false);
  assert.equal(old.closedAt, cycle.endedAt);
  assert.equal(later.state.questions.filter((q) => q.open).length, 3);
  const receipt = later.addLetter({ ...answer, queuedAt: start + 100 });
  assert.equal(receipt.question, answer.question);
  assert.equal(receipt.questionText, asked);
  assert.equal(old.open, false);
  old.text = 'A different text.';
  await later.runCycle(senses);
  assert.ok(prompts.think.includes(asked));
  assert.ok(!prompts.think.includes(old.text));
});

test('the open interval includes its start and excludes its end, without reopening a stale or unknown question', (t) => {
  const { life } = fixture(t);
  const q = life.state.questions[0];
  const close = start + 100;
  assert.equal(life.addLetter({ ...answer, queuedAt: start - 1 }).question, null, 'ID reused after the letter was queued');
  assert.equal(life.addLetter({ ...answer, queuedAt: start }).question, q.id);
  assert.equal(life.addLetter({ ...answer, question: 'q90' }).question, null);
  const plain = life.addLetter({ ...answer, question: null, questionText: asked });
  assert.equal(plain.question, null);
  assert.equal(plain.questionText, null);
  Object.assign(q, { open: false, closedAt: iso(close) });
  assert.equal(life.addLetter({ ...answer, queuedAt: close - 1 }).question, q.id);
  for (const queuedAt of [null, start - 1, close, close + 1, NaN, '1', Date.now() + 60000]) {
    const receipt = life.addLetter({ ...answer, queuedAt });
    assert.equal(receipt.question, null);
    assert.equal(receipt.questionText, null);
    assert.equal(receipt.text, answer.text);
  }
  delete q.closedAt;
  assert.equal(life.addLetter({ ...answer, queuedAt: start }).question, null, 'unknown historical closing time');
  assert.equal(q.open, false);
});

test('a queued letter cannot bind to a question with no reliable opening date', (t) => {
  const { life } = fixture(t);
  const q = life.state.questions[0];
  delete q.at;
  assert.equal(life.addLetter({ ...answer, queuedAt: start }).question, null);
  assert.equal(life.addLetter(answer).question, q.id, 'a direct answer can still use an open legacy ID');
});

test('legacy ID-only letters still resolve on read, and writing back keeps the conversation instead', async (t) => {
  const { life, prompts } = fixture(t);
  const first = life.addLetter(answer);
  delete life.letters[0].questionText;
  life.state.questions[0].open = false;
  await life.runCycle(senses);
  assert.ok(prompts.think.includes(asked));
  life.letters[0].reply = { text: 'Thanks.', cycle: 30 };
  const back = life.addLetter({ ...answer, question: 'q30', inReplyTo: first.id });
  assert.equal(back.inReplyTo, first.id);
  assert.equal(back.question, null);
  assert.equal(back.questionText, null);
});
