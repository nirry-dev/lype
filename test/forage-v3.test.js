// Pillar 4 tests: Concept distillation for noisy 9B queries, disambiguation rejection,
// history title deduplication, and multi-hop follow-up leads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  commitForageNote,
  distillForageQuery,
  ensureForageState,
  extractFollowUpLeads,
  forageWorld,
  sanitizeForageQuery,
} from '../server/forage.js';

test('distillForageQuery strips 9B prose wrappers, drops (disambiguation), and rejects bare meta queries', () => {
  assert.equal(distillForageQuery('disambiguation').ok, false);
  assert.equal(distillForageQuery('Wikipedia').ok, false);
  assert.equal(sanitizeForageQuery('Wedge (disambiguation)').query, 'Wedge');
  const longQuery = distillForageQuery('I want to search the public reference archive for how curved Roman Stone Aqueducts carry water across deep valleys.');
  assert.equal(longQuery.ok, true);
  assert.ok(longQuery.query.split(/\s+/).length <= 6, `expected condensed <=6 words, got: ${longQuery.query}`);
  assert.match(longQuery.query, /Roman|Stone|Aqueducts/);
});

test('forageWorld skips history duplicate titles and disambiguation stubs using pageprops', async () => {
  const payload = {
    query: {
      pages: [
        { index: 1, title: 'Wedge', description: 'Simple machine', extract: 'A wedge is a triangular shaped tool and portable inclined plane.', pageprops: {} },
        { index: 2, title: 'Wedge (name)', description: 'Disambiguation page', extract: 'Wedge may refer to several people.', pageprops: { disambiguation: '' } },
        { index: 3, title: 'Voussoir', description: 'Wedge-shaped masonry stone', extract: 'A voussoir is a wedge-shaped stone unit used to construct a semicircular arch or barrel vault.' },
      ],
    },
  };
  const found = await forageWorld('Wedge', {
    cfg: { forage: { endpoint: 'https://en.wikipedia.org/w/api.php' } },
    excludeTitles: ['Wedge'],
    fetchFn: async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  assert.equal(found.ok, true);
  assert.equal(found.title, 'Voussoir', 'skipped duplicate Wedge and disambiguation stub');
  assert.ok(Array.isArray(found.leads) && found.leads.length >= 1);
});

test('commitForageNote records multi-hop leads and followUpOf links across curiosity chains', () => {
  const state = {};
  ensureForageState(state);
  const firstLeads = extractFollowUpLeads('Stone arch bridge', 'An arch bridge relies on Roman Concrete and heavy masonry abutments to hold compression.');
  assert.ok(firstLeads.length >= 1);
  const n1 = commitForageNote(
    state,
    { query: 'stone arch bridge', title: 'Stone arch bridge', extract: 'An arch bridge relies on Roman Concrete and heavy masonry abutments.', leads: firstLeads, url: 'https://en.wikipedia.org/wiki/Stone_arch_bridge', sha256: 'abc' },
    { cycle: 1 },
  );
  const n2 = commitForageNote(
    state,
    { query: firstLeads[0], title: firstLeads[0], extract: 'Hydraulic cement bound volcanic ash into durable harbor piers.', leads: ['pozzolana'], url: 'https://en.wikipedia.org/wiki/Roman_concrete', sha256: 'def' },
    { cycle: 3 },
  );
  assert.equal(n2.followUpOf, n1.id);
});
