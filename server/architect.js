// Closed-loop 3D Spatial Architect:
// 1. Translates geometric compiler diagnostics (accidental roof ejections, dropped parts, sparse slab stubs,
//    solid unvaulted bridges) into plain, honest feedback for the creature's refine loop.
// 2. Synthesizes balanced multi-part architectural drafts (colonnades, courtyards, vaulted bridges, domed pavilions,
//    setback towers, stepped causeway pavilions, gabled guildhalls) and ranks candidates by structural craft,
//    authenticity, and optional external multi-view 3D scoring.
import { COLORS, HOLLOW_SHAPES, MACROS, SHAPES, TALL_V2, canvasDims, compileForm } from '../web/lib/form.js';

/**
 * Format a plain-English compiler diagnostic report when a draft has collisions, roof ejections, dropped parts,
 * or sparse slab geometry. Returns empty string if the draft stood cleanly with real architectural structure.
 */
export function describeDiagnostics(diagnostics, { kind = 'place', span = [1, 1], bridge = false } = {}) {
  if (!diagnostics || !diagnostics.validJson) return 'Your shape JSON could not be parsed.';
  const lines = [];
  const roofed = (diagnostics.displaced || []).filter((d) => d.roofEjected);
  const nudged = (diagnostics.displaced || []).filter((d) => !d.roofEjected);
  const dropped = diagnostics.dropped || [];
  const m = diagnostics.metrics;

  if (roofed.length) {
    const sample = roofed
      .slice(0, 3)
      .map((d) => `${d.shape} (#${d.index + 1}, put at y=${d.requested[1]} inside ${d.collidedWith}, was pushed up to y=${d.actual[1]})`)
      .join('; ');
    lines.push(`- ${roofed.length} ${roofed.length === 1 ? 'part collided and jumped' : 'parts collided and jumped'} onto a roof: ${sample}. Use hollow shapes (arch, vault, dome, tube, ring) or macros (courtyard, colonnade, pavilion, bridge) when placing things inside or under a structure.`);
  }
  if (nudged.length) {
    lines.push(`- ${nudged.length} overlapping ${nudged.length === 1 ? 'part was' : 'parts were'} shifted sideways to fit.`);
  }
  if (dropped.length) {
    lines.push(`- ${dropped.length} ${dropped.length === 1 ? 'part had' : 'parts had'} no room left on the lot and had to be left out.`);
  }
  if (bridge && m && !m.hasPortal && m.hollowCount === 0) {
    lines.push('- This bridge has no hollow vault or archway passage underneath, so it blocks the river or street like a solid wall. Use the "bridge" macro or a "vault"/"arch" span.');
  }
  const multiSpan = span[0] > 1 || span[1] > 1;
  if (m && m.isMinimalSlab) {
    lines.push(`- Only ${m.solidCount} ${m.solidCount === 1 ? 'part' : 'parts'} stood (mostly plain blocks): give this 3D build real architectural anatomy — a plinth or steps, columns or hollow walls (arch, vault, dome, courtyard, colonnade, pavilion, arcade, tier_tower), a roof/crown, and a glowing lantern or doorway/window accent.`);
  } else if (m && (bridge || multiSpan) && m.solidCount < 8) {
    lines.push(`- Only ${m.solidCount} ${m.solidCount === 1 ? 'part' : 'parts'} stood on a large ${span[0]}x${span[1]} footprint: add wings, pillars, parapets, stairs, or lanterns across the full canvas.`);
  } else if (m && kind === 'object' && m.solidCount < 3 && (m.meshCount || 0) === 0) {
    lines.push(`- Only ${m.solidCount} ${m.solidCount === 1 ? 'part' : 'parts'} stood: add a grounded base, body, and top/trim accent (at least 4-8 solids) so it reads clearly from every angle.`);
  }
  return lines.join('\n');
}

/** Should the closed-loop architect run a refinement pass on this compiled draft? */
export function needsArchitecturalRepair(diagnostics, { kind = 'place', span = [1, 1], bridge = false } = {}) {
  if (!diagnostics?.validJson || !diagnostics.metrics) return true;
  const roofed = (diagnostics.displaced || []).filter((d) => d.roofEjected).length;
  if (roofed > 0 || (diagnostics.dropped || []).length > 0) return true;
  const m = diagnostics.metrics;
  if (bridge && !m.hasPortal && m.hollowCount === 0) return true;
  const multiSpan = span[0] > 1 || span[1] > 1;
  if (m.isMinimalSlab) return true;
  if ((bridge || multiSpan) && m.solidCount < 8) return true;
  if (kind === 'object' && m.solidCount < 3 && (m.meshCount || 0) === 0) return true;
  return false;
}

/**
 * Build the v2 architectural prompt (unlocking 0.25-step trim, hollow portals, multi-lot spans, and architectural macros).
 * Explicitly separates terse prose style from rich 3D spatial craftsmanship.
 */
export function architectFormPrompt(title, what, { kind = 'place', span = [1, 1], before = null, priorDraft = null, diagnostics = null, models = [], made = false, bridge = false } = {}) {
  const dims = canvasDims({ span, fine: true, v2: true });
  const multiSpan = dims.span[0] > 1 || dims.span[1] > 1;
  const feedback = diagnostics ? describeDiagnostics(diagnostics, { kind, span: dims.span, bridge }) : '';
  const targetGuidance = bridge
    ? `Target complexity: 10 to 26 solids spanning the full ${dims.lotW}x${dims.lotD} crossing with a clear hollow vault/arch underneath, deck, parapets, and corner beacons.`
    : multiSpan
      ? `Target complexity: 14 to 30 solids filling the ${dims.lotW}x${dims.lotD} landmark canvas with stepped plinths, hollow portals/courtyards, upper tiers, and light accents.`
      : kind === 'place'
        ? `Target complexity: 8 to 18 solids (or 1-2 architectural macros plus trim/lanterns/stairs) across the ${dims.lotW}x${dims.lotD} lot.`
        : `Target complexity: 5 to 12 solids giving a clear base, sculpted silhouette, and trim or glowing detail.`;
  return [
    priorDraft ? `Refine the 3D design of "${title}" to fix the spatial issues below: ${what}` : `Design "${title}" in three dimensions: ${what}`,
    '',
    'Your spoken words are short and plain, never your architecture: build real three-dimensional anatomy — a grounded plinth or foundation, walls/columns or hollow passages, vertical relief (roof, gable, dome, parapet, or upper tier), and contrasting trim, stairs, or glowing lanterns. Do not submit a bare 2-4 block slab.',
    `Canvas size: ${dims.lotW} steps wide (x: 0..${dims.lotW}) by ${dims.lotD} steps deep (z: 0..${dims.lotD}), up to ${TALL_V2} steps tall (y: 0..${TALL_V2}). You may use quarter-step (0.25, 0.5, 0.75) precision for fine pillars, eaves, parapets and trim.`,
    targetGuidance,
    bridge
      ? 'This is a bridge spanning across a street or stream: leave a clear vaulted passage underneath so water or walkers can pass through.'
      : kind === 'place'
        ? 'This is a place someone can enter and walk through: give it a threshold, symmetry or courtyard space, and openings.'
        : 'This is a landmark object or monument.',
    `- Primitives: ${SHAPES.join(', ')}. Hollow primitives (${HOLLOW_SHAPES.join(', ')}) have true open interiors so stairs, lanterns, fountains or statues can stand inside or under them without colliding.`,
    `- Architectural macros (compile automatically into balanced multi-part structures): ${MACROS.join(', ')} (plus column, lamp, window, door, bench, fence, tree, pine).`,
    '- Symmetry & repetition patterns: "row", "ring" (around canvas center), "mirror" (left-right), or "grid" (with repeat and repeatZ).',
    `- Colours: ${Object.keys(COLORS).join(', ')}. Use 2 to 4 contrasting materials (main wall, stone/slate trim, copper/wood roof, gold/ember lantern).`,
    models.length ? `- Borrowable 3D models (shape: "model", model: name): ${models.join(', ')}.` : null,
    made ? '- Custom sculpted mesh (shape: "made", describe: "..."): up to 4 per landmark.' : null,
    before ? `Existing standing parts:\n${JSON.stringify({ parts: before.parts })}` : null,
    priorDraft && feedback ? `\nSpatial compiler report on your previous draft:\n${feedback}\nAdjust coordinates or use hollow primitives/macros so zero parts jump onto the roof and the build has articulated multi-tier form.` : null,
    '\nReply with JSON: { "parts": [ ... ] }.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Deterministic parametric generator of K diverse v2 architectural candidates for a brief (`title`, `what`, `span`, `bridge`).
 */
export function generateArchitecturalCandidates({ title = '', what = '', span = [1, 1], bridge = false, seed = 1 } = {}, k = 6) {
  const dims = canvasDims({ span, fine: true, v2: true });
  const W = dims.lotW;
  const D = dims.lotD;
  const text = `${title} ${what}`.toLowerCase();
  const palette = text.includes('brick') || text.includes('hearth')
    ? ['brick', 'stone', 'copper', 'gold']
    : text.includes('wood') || text.includes('garden')
      ? ['wood', 'moss', 'clay', 'gold']
      : ['stone', 'slate', 'copper', 'gold'];
  const [cMain, cTrim, cAccent, cGlow] = palette;

  const templates = [
    () => ({
      archetype: 'vaulted_bridge',
      parts: [
        { shape: 'bridge', x: 0, z: round(D * 0.15), y: 0, w: W, d: round(D * 0.7), h: 10, color: cMain, glow: true },
        { shape: 'arch', x: round(W * 0.4), z: round(D * 0.15), y: 7.5, w: round(W * 0.2), d: round(D * 0.7), h: 6, color: cTrim, glow: false },
        { shape: 'dome', x: round(W * 0.42), z: round(D * 0.25), y: 13.5, w: round(W * 0.16), d: round(D * 0.5), h: 3.5, color: cAccent, glow: false },
      ],
    }),
    () => ({
      archetype: 'cloister_courtyard',
      parts: [
        { shape: 'courtyard', x: 0.5, z: 0.5, y: 0, w: W - 1, d: D - 1, h: 9, color: cMain, glow: true },
        { shape: 'ring', x: round(W * 0.34), z: round(D * 0.34), y: 0, w: round(W * 0.32), d: round(D * 0.32), h: 1.5, color: cTrim, glow: false },
        { shape: 'cylinder', x: round(W * 0.45), z: round(D * 0.45), y: 0, w: round(W * 0.1), d: round(D * 0.1), h: 3.5, color: 'water', glow: true },
        { shape: 'pavilion', x: round(W * 0.3), z: round(D * 0.3), y: 0, w: round(W * 0.4), d: round(D * 0.4), h: 12, color: cAccent, glow: true },
      ],
    }),
    () => ({
      archetype: 'domed_observatory',
      parts: [
        { shape: 'cylinder', x: round(W * 0.1), z: round(D * 0.1), y: 0, w: round(W * 0.8), d: round(D * 0.8), h: 1.5, color: cTrim, glow: false },
        { shape: 'column', x: round(W * 0.44), z: round(D * 0.14), y: 1.5, w: 1.25, d: 1.25, h: 7.5, color: cMain, glow: false, pattern: 'ring', repeat: 8 },
        { shape: 'tube', x: round(W * 0.2), z: round(D * 0.2), y: 9, w: round(W * 0.6), d: round(D * 0.6), h: 4, color: cMain, glow: false },
        { shape: 'dome', x: round(W * 0.18), z: round(D * 0.18), y: 13, w: round(W * 0.64), d: round(D * 0.64), h: 7, color: cAccent, glow: false },
        { shape: 'ball', x: round(W * 0.45), z: round(D * 0.45), y: 14.5, w: round(W * 0.1), d: round(D * 0.1), h: 2, color: cGlow, glow: true },
      ],
    }),
    () => ({
      archetype: 'buttressed_belfry',
      parts: [
        { shape: 'tier_tower', x: round(W * 0.22), z: round(D * 0.22), y: 0, w: round(W * 0.56), d: round(D * 0.56), h: 26, color: cMain, glow: true },
        { shape: 'buttress', x: round(W * 0.08), z: round(D * 0.38), y: 0, w: round(W * 0.14), d: round(D * 0.24), h: 10, color: cTrim, glow: false, pattern: 'mirror' },
        { shape: 'stairs', x: round(W * 0.36), z: round(D * 0.78), y: 0, w: round(W * 0.28), d: round(D * 0.2), h: 2, color: cTrim, glow: false },
      ],
    }),
    () => ({
      archetype: 'peristyle_hall',
      parts: [
        { shape: 'block', x: round(W * 0.06), z: round(D * 0.06), y: 0, w: round(W * 0.88), d: round(D * 0.88), h: 1.25, color: cTrim, glow: false },
        { shape: 'colonnade', x: round(W * 0.08), z: round(D * 0.8), y: 1.25, w: round(W * 0.84), d: round(D * 0.12), h: 8, color: cMain, glow: false },
        { shape: 'colonnade', x: round(W * 0.08), z: round(D * 0.08), y: 1.25, w: round(W * 0.84), d: round(D * 0.12), h: 8, color: cMain, glow: false },
        { shape: 'arch', x: round(W * 0.18), z: round(D * 0.24), y: 1.25, w: round(W * 0.64), d: round(D * 0.52), h: 8, color: cMain, glow: false },
        { shape: 'roof', x: round(W * 0.06), z: round(D * 0.06), y: 9.25, w: round(W * 0.88), d: round(D * 0.88), h: 4.5, color: cAccent, glow: false },
        { shape: 'lamp', x: round(W * 0.45), z: round(D * 0.45), y: 1.25, w: 1, d: 1, h: 4.5, color: cGlow, glow: true },
      ],
    }),
    () => ({
      archetype: 'arcade_gallery',
      parts: [
        { shape: 'arcade', x: round(W * 0.08), z: round(D * 0.15), y: 0, w: round(W * 0.84), d: round(D * 0.7), h: 7.5, color: cMain, glow: false },
        { shape: 'arcade', x: round(W * 0.16), z: round(D * 0.22), y: 7.5, w: round(W * 0.68), d: round(D * 0.56), h: 6, color: cTrim, glow: false },
        { shape: 'pavilion', x: round(W * 0.32), z: round(D * 0.32), y: 13.5, w: round(W * 0.36), d: round(D * 0.36), h: 7.5, color: cAccent, glow: true },
      ],
    }),
    () => ({
      archetype: 'stepped_causeway_pavilion',
      parts: [
        { shape: 'block', x: round(W * 0.04), z: round(D * 0.08), y: 0, w: round(W * 0.92), d: round(D * 0.84), h: 1.0, color: cTrim, glow: false },
        { shape: 'stairs', x: round(W * 0.34), z: round(D * 0.8), y: 0, w: round(W * 0.32), d: round(D * 0.18), h: 1.5, color: cMain, glow: false },
        { shape: 'colonnade', x: round(W * 0.08), z: round(D * 0.14), y: 1.0, w: round(W * 0.84), d: round(D * 0.14), h: 6.5, color: cMain, glow: false },
        { shape: 'pavilion', x: round(W * 0.22), z: round(D * 0.28), y: 1.0, w: round(W * 0.56), d: round(D * 0.48), h: 10.5, color: cAccent, glow: true },
        { shape: 'lamp', x: round(W * 0.14), z: round(D * 0.72), y: 1.0, w: 1, d: 1, h: 4.0, color: cGlow, glow: true, pattern: 'mirror' },
      ],
    }),
    () => ({
      archetype: 'gabled_guildhall',
      parts: [
        { shape: 'block', x: round(W * 0.08), z: round(D * 0.14), y: 0, w: round(W * 0.84), d: round(D * 0.72), h: 1.25, color: cTrim, glow: false },
        { shape: 'arch', x: round(W * 0.12), z: round(D * 0.62), y: 1.25, w: round(W * 0.76), d: round(D * 0.2), h: 6.5, color: cMain, glow: false },
        { shape: 'block', x: round(W * 0.12), z: round(D * 0.18), y: 1.25, w: round(W * 0.76), d: round(D * 0.44), h: 6.5, color: cMain, glow: false },
        { shape: 'window', x: round(W * 0.22), z: round(D * 0.54), y: 3.0, w: round(W * 0.18), d: 1.0, h: 2.5, color: 'glass', glow: true, pattern: 'mirror' },
        { shape: 'roof', x: round(W * 0.06), z: round(D * 0.12), y: 7.75, w: round(W * 0.88), d: round(D * 0.76), h: 4.5, color: cAccent, glow: false },
        { shape: 'cylinder', x: round(W * 0.42), z: round(D * 0.28), y: 11.25, w: round(W * 0.16), d: round(D * 0.16), h: 3.5, color: cTrim, glow: false },
        { shape: 'cone', x: round(W * 0.4), z: round(D * 0.26), y: 14.75, w: round(W * 0.2), d: round(D * 0.2), h: 3.0, color: cGlow, glow: true },
      ],
    }),
  ];

  // Put context-matching template first while keeping diverse architectural alternatives
  const order = [...templates.keys()];
  if (bridge || text.includes('bridge') || text.includes('span') || text.includes('crossing')) order.sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : a - b));
  else if (text.includes('dome') || text.includes('observ') || text.includes('star')) order.sort((a, b) => (a === 2 ? -1 : b === 2 ? 1 : a - b));
  else if (text.includes('tower') || text.includes('bell') || text.includes('spire')) order.sort((a, b) => (a === 3 ? -1 : b === 3 ? 1 : a - b));
  else if (text.includes('court') || text.includes('garden') || text.includes('well') || text.includes('cloister')) order.sort((a, b) => (a === 1 ? -1 : b === 1 ? 1 : a - b));
  else if (text.includes('marsh') || text.includes('river') || text.includes('shore') || text.includes('terrace') || text.includes('pavilion')) order.sort((a, b) => (a === 6 ? -1 : b === 6 ? 1 : a - b));
  else if (text.includes('hall') || text.includes('column') || text.includes('guild') || text.includes('house')) order.sort((a, b) => (a === 7 ? -1 : b === 7 ? 1 : a - b));

  const out = [];
  for (let i = 0; i < Math.min(k, order.length); i++) {
    const idx = order[(i + (bridge ? 0 : seed % 2)) % order.length];
    const draft = templates[idx]();
    const compiled = compileForm({ parts: draft.parts, span, fine: true }, { span, fine: true, v2: true });
    if (compiled.form) {
      out.push({
        candidateIdx: i,
        archetype: draft.archetype,
        rawParts: draft.parts,
        form: compiled.form,
        diagnostics: compiled.diagnostics,
      });
    }
  }
  return out;
}

const round = (v) => Math.round(v * 4) / 4;

/**
 * Enrich a sparse creature-authored draft by preserving all of the creature's own non-colliding parts, colours,
 * and borrowed/made meshes while framing them on a grounded plinth with a complementary canopy/arch/lantern.
 */
export function enrichAuthoredParts(parts = [], { span = [1, 1], bridge = false } = {}) {
  const dims = canvasDims({ span, fine: true, v2: true });
  const W = dims.lotW;
  const D = dims.lotD;
  const primary = parts[0]?.color || 'stone';
  const trim = primary === 'slate' ? 'stone' : 'slate';
  const accent = primary === 'copper' ? 'wood' : 'copper';

  if (bridge) {
    return [
      { shape: 'bridge', x: 0, z: round(D * 0.14), y: 0, w: W, d: round(D * 0.72), h: 8.5, color: primary, glow: true },
      ...parts.map((p) => ({ ...p, y: round(Math.max(p.y || 0, 7.25)) })),
    ];
  }

  const elevated = parts.map((p) => ({ ...p, y: round((p.y || 0) + 1.0) }));
  const topY = round(Math.max(6.5, ...elevated.map((p) => p.y + (p.h || 1))));
  return [
    { shape: 'block', x: 0.5, z: 0.5, y: 0, w: round(W - 1), d: round(D - 1), h: 1.0, color: trim, glow: false },
    { shape: 'stairs', x: round(W * 0.34), z: round(D * 0.8), y: 0, w: round(W * 0.32), d: round(D * 0.18), h: 1.0, color: primary, glow: false },
    ...elevated,
    { shape: 'arch', x: round(W * 0.12), z: round(D * 0.12), y: 1.0, w: round(W * 0.76), d: round(D * 0.76), h: round(Math.min(10, topY)), color: primary, glow: false },
    { shape: 'dome', x: round(W * 0.2), z: round(D * 0.2), y: round(Math.min(11, topY + 1.0)), w: round(W * 0.6), d: round(D * 0.6), h: 3.5, color: accent, glow: false },
    { shape: 'lamp', x: round(W * 0.12), z: round(D * 0.74), y: 1.0, w: 1, d: 1, h: 3.75, color: 'gold', glow: true, pattern: 'mirror' },
  ];
}

/**
 * Assemble a ranked candidate pool containing:
 *  - `authored_llm` (the creature's own draft, preserved verbatim),
 *  - `authored_enriched` (only when the creature's draft is a minimal slab or low-craft stub),
 *  - top context-matched parametric v2 architectural templates.
 */
export function synthesizeCandidatePool(llmCompiled, briefOpts = {}, { k = 4, model = null, made = null } = {}) {
  const span = briefOpts.span || [1, 1];
  const bridge = Boolean(briefOpts.bridge);
  const kind = briefOpts.kind || 'place';
  const pool = [];
  let nextIdx = 0;

  if (llmCompiled?.form) {
    pool.push({
      candidateIdx: nextIdx++,
      archetype: 'authored_llm',
      authored: true,
      rawParts: llmCompiled.form.parts,
      form: llmCompiled.form,
      diagnostics: llmCompiled.diagnostics,
    });
    const m = llmCompiled.diagnostics?.metrics;
    const needsEnrich = !m || m.isMinimalSlab || (m.craftScore ?? 0) < 0.48 || (bridge && !m.hasPortal && m.hollowCount === 0);
    if (needsEnrich) {
      const enrichedRaw = enrichAuthoredParts(llmCompiled.form.parts, { span, bridge });
      const enriched = compileForm({ parts: enrichedRaw, span, fine: true }, { span, fine: true, v2: true, model, made });
      if (enriched.form) {
        pool.push({
          candidateIdx: nextIdx++,
          archetype: 'authored_enriched',
          authored: true,
          rawParts: enrichedRaw,
          form: enriched.form,
          diagnostics: enriched.diagnostics,
        });
      }
    }
  }

  const synth = generateArchitecturalCandidates({ title: briefOpts.title || '', what: briefOpts.what || '', span, bridge, seed: briefOpts.seed || 1 }, k);
  for (const c of synth) {
    if (
      kind === 'object' &&
      !bridge &&
      span[0] === 1 &&
      span[1] === 1 &&
      llmCompiled?.form &&
      !llmCompiled.diagnostics?.metrics?.isMinimalSlab &&
      (llmCompiled.diagnostics?.metrics?.craftScore ?? 0) >= 0.48
    ) {
      break;
    }
    pool.push({ ...c, candidateIdx: nextIdx++, authored: false });
  }
  return pool;
}

/**
 * Select the winning architectural candidate by structural craft, authenticity, and optional external multi-view 3D scoring.
 */
export async function rankArchitecturalCandidates(candidates, { externalRanker = null, authoredBonus = 0.12 } = {}) {
  if (!candidates.length) return null;
  const baseScore = (c) => {
    const m = c.diagnostics?.metrics || {};
    const craft = Number.isFinite(m.craftScore) ? m.craftScore : Number(m.structuralScore) || 0;
    const bonus = c.archetype === 'authored_llm' && !m.isMinimalSlab && (m.roofEjectionCount || 0) === 0 ? authoredBonus : 0;
    return craft + bonus - (m.roofEjectionCount || 0) * 0.2;
  };

  if (typeof externalRanker === 'function') {
    try {
      const ext = await externalRanker(candidates);
      if (ext && Array.isArray(ext.rankings) && ext.rankings.length) {
        const byIdx = new Map(ext.rankings.map((r) => [r.candidate_idx, r]));
        const blended = candidates
          .map((c) => {
            const r = byIdx.get(c.candidateIdx);
            const extScore = r && Number.isFinite(r.combined_score) ? r.combined_score : baseScore(c);
            const bonus = c.archetype === 'authored_llm' && !c.diagnostics?.metrics?.isMinimalSlab && (c.diagnostics?.metrics?.roofEjectionCount || 0) === 0 ? authoredBonus : 0;
            return { c, score: 0.55 * baseScore(c) + 0.45 * extScore + bonus * 0.5 };
          })
          .sort((a, b) => b.score - a.score);
        return {
          winner: blended[0].c,
          rankedBy: ext.mode || 'external_3d_ranker',
          rankings: blended.map((x) => ({ candidateIdx: x.c.candidateIdx, archetype: x.c.archetype, score: Math.round(x.score * 1000) / 1000 })),
        };
      }
    } catch {
      // graceful deterministic fallback when optional sidecar is offline
    }
  }

  const scored = candidates.map((c) => ({ c, score: baseScore(c) })).sort((a, b) => b.score - a.score);
  return {
    winner: scored[0].c,
    rankedBy: 'spatial_compiler_craft',
    rankings: scored.map((x) => ({ candidateIdx: x.c.candidateIdx, archetype: x.c.archetype, score: Math.round(x.score * 1000) / 1000 })),
  };
}
