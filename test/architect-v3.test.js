// Pillar 1 tests: 3D architectural craft metrics, minimalist slab repair, site_role schema, candidate pool enrichment,
// external ranker fallback, and post-build sight critique parsing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileForm } from '../web/lib/form.js';
import {
  architectFormPrompt,
  describeDiagnostics,
  needsArchitecturalRepair,
  rankArchitecturalCandidates,
  synthesizeCandidatePool,
} from '../server/architect.js';
import * as mind from '../server/mind.js';
import { emptyWorld } from '../server/world.js';

test('evaluateFormMetrics flags 2-4 block minimalist slabs and rewards articulated multi-tier builds', () => {
  const slab = compileForm(
    {
      fine: true,
      parts: [
        { shape: 'block', x: 2, z: 2, y: 0, w: 6, d: 4, h: 2, color: 'stone', glow: false },
        { shape: 'block', x: 3, z: 3, y: 2, w: 4, d: 2, h: 1, color: 'slate', glow: false },
      ],
    },
    { fine: true, v2: true },
  );
  assert.equal(slab.diagnostics.metrics.isMinimalSlab, true);
  assert.ok(slab.diagnostics.metrics.craftScore < 0.35);
  assert.equal(needsArchitecturalRepair(slab.diagnostics, { kind: 'place', span: [1, 1] }), true);
  assert.match(describeDiagnostics(slab.diagnostics, { kind: 'place' }), /real architectural anatomy/);

  const hall = compileForm(
    {
      span: [2, 2],
      fine: true,
      parts: [
        { shape: 'courtyard', x: 1, z: 1, y: 0, w: 18, d: 18, h: 9, color: 'stone', glow: true },
        { shape: 'pavilion', x: 6, z: 6, y: 0, w: 8, d: 8, h: 12, color: 'copper', glow: true },
      ],
    },
    { span: [2, 2], fine: true, v2: true },
  );
  assert.equal(hall.diagnostics.metrics.isMinimalSlab, false);
  assert.ok(hall.diagnostics.metrics.craftScore > 0.65);
  assert.ok(hall.diagnostics.metrics.verticalLayers >= 3);
  assert.equal(needsArchitecturalRepair(hall.diagnostics, { kind: 'place', span: [2, 2] }), false);
});

test('solid bridge without hollow portal triggers repair while vaulted bridge passes cleanly', () => {
  const dam = compileForm(
    {
      span: [3, 1],
      fine: true,
      parts: [{ shape: 'block', x: 0, z: 2, y: 0, w: 30, d: 6, h: 6, color: 'stone', glow: false }],
    },
    { span: [3, 1], fine: true, v2: true },
  );
  assert.equal(needsArchitecturalRepair(dam.diagnostics, { kind: 'place', span: [3, 1], bridge: true }), true);
  assert.match(describeDiagnostics(dam.diagnostics, { kind: 'place', span: [3, 1], bridge: true }), /hollow vault or archway/);

  const bridge = compileForm(
    {
      span: [3, 1],
      fine: true,
      parts: [{ shape: 'bridge', x: 0, z: 1.5, y: 0, w: 30, d: 7, h: 9, color: 'stone', glow: true }],
    },
    { span: [3, 1], fine: true, v2: true },
  );
  assert.equal(bridge.diagnostics.metrics.hasPortal, true);
  assert.equal(needsArchitecturalRepair(bridge.diagnostics, { kind: 'place', span: [3, 1], bridge: true }), false);
});

test('buildSchema adds site_role only when v2 is enabled and readBuild parses it cleanly', () => {
  const w = emptyWorld();
  const v1Schema = mind.buildSchema(w, { city: false, v2: false });
  assert.equal('site_role' in v1Schema.properties, false);
  const v2Schema = mind.buildSchema(w, { city: false, v2: true });
  assert.deepEqual(v2Schema.properties.site_role.enum, ['lot', 'landmark', 'bridge', 'gate']);
  const parsed = mind.readBuild(JSON.stringify({ kind: 'place', plaque: 'A grand hall', near: 'the card', made_from: [], site_role: 'landmark' }));
  assert.equal(parsed.siteRole, 'landmark');
});

test('synthesizeCandidatePool rescues minimalist slabs and honors strong authored drafts', async () => {
  const slab = compileForm(
    {
      fine: true,
      parts: [
        { shape: 'block', x: 2, z: 2, y: 0, w: 6, d: 4, h: 2, color: 'clay', glow: false },
        { shape: 'block', x: 3, z: 2, y: 2, w: 4, d: 4, h: 1.5, color: 'wood', glow: false },
      ],
    },
    { fine: true, v2: true },
  );
  const pool = synthesizeCandidatePool(slab, { title: 'Grand Marsh Pavilion', what: 'A river terrace hall', kind: 'place', span: [2, 2] }, { k: 4 });
  assert.ok(pool.some((c) => c.archetype === 'authored_enriched'), 'minimal slab gets authored_enriched option');
  const ranked = await rankArchitecturalCandidates(pool, {
    externalRanker: async () => {
      throw new Error('sidecar offline');
    },
  });
  assert.equal(ranked.rankedBy, 'spatial_compiler_craft');
  assert.notEqual(ranked.winner.archetype, 'authored_llm', 'minimal 2-block slab loses to rich architectural candidate');
  assert.ok(ranked.winner.form.parts.length >= 8);

  const prompt = architectFormPrompt('The Point Bar', 'A shingle ridge', { kind: 'place', span: [1, 1] });
  assert.match(prompt, /Your spoken words are short and plain, never your architecture/);
});

test('buildSightPrompt and readBuildSight parse structured visual critique safely', () => {
  const p = mind.buildSightPrompt('The Point Bar', 'A low gravel bar', { solidCount: 3, verticalLayers: 2, hollowCount: 0 });
  assert.match(p, /3 solids/);
  const c = mind.readBuildSight(JSON.stringify({ see: 'It looks flat.', satisfied: false, fix: 'Add an arched canopy and lantern.' }));
  assert.equal(c.satisfied, false);
  assert.match(c.fix, /arched canopy/);
});
