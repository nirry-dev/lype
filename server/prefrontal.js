// Opt-in local loopback prefrontal intuition & 3D spatial ranking client.
// Strictly disabled by default (`cfg.prefrontal.enabled === false`), fails silently (`null`) when offline,
// never persists URLs/IPs/internal metrics in exported public records, and emits plain Track-1-safe hints only.

export const PREFRONTAL_ACTIONS = ['rest', 'tend', 'build', 'draw', 'write', 'ask', 'errand'];

/**
 * Deterministic 18-d normalized tabular feature vector aligned with the local world-model checkpoint schema:
 * [tempC/100, util/100, memUsedFrac, powerW/300, lonely, curious, calm, warm, restless,
 *  steadiness, hesitations/25, chance/15, gap, letters/2, moments/20, recalled/3, hasWork, streak/10]
 */
export function buildTabularFeatures({ senses = null, mood = {}, measured = null, lettersCount = 0, momentsCount = 0, recalledCount = 0, hasWork = false, cycles = [] } = {}) {
  const gpu = senses?.gpu || {};
  const memTotal = Math.max(1, Number(gpu.memTotalMb) || 16376);
  let streak = 0;
  if (cycles.length) {
    const last = cycles.at(-1).action;
    for (let i = cycles.length - 1; i >= 0 && cycles[i].action === last; i--) streak++;
  }
  return [
    clampNum((Number(gpu.tempC) || 50) / 100, 0, 1.5),
    clampNum((Number(gpu.util) || 0) / 100, 0, 1),
    clampNum((Number(gpu.memUsedMb) || 0) / memTotal, 0, 1),
    clampNum((Number(gpu.powerW) || 30) / 300, 0, 2),
    clampNum(Number(mood.lonely) || 0, 0, 1),
    clampNum(Number(mood.curious) || 0, 0, 1),
    clampNum(Number(mood.calm) || 0.5, 0, 1),
    clampNum(Number(mood.warm) || 0, 0, 1),
    clampNum(Number(mood.restless) || 0, 0, 1),
    clampNum(Number(measured?.steadiness) || 0.65, 0, 1),
    clampNum((Number(measured?.hesitations) || 0) / 25, 0, 3),
    clampNum((Number(measured?.chance) || 0) / 15, 0, 3),
    clampNum(Number(measured?.gap) || 0, -1, 1),
    Math.min(1, lettersCount / 2),
    Math.min(1, momentsCount / 20),
    Math.min(1, recalledCount / 3),
    hasWork ? 1 : 0,
    Math.min(1, streak / 10),
  ];
}

function clampNum(v, lo, hi) {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

/** Compute current trailing streak length of identical actions (especially `rest` ruts). */
export function trailingActionStreak(cycles = [], onlyAction = null) {
  if (!cycles.length) return { action: null, streak: 0 };
  const last = cycles.at(-1).action;
  if (onlyAction && last !== onlyAction) return { action: last, streak: 0 };
  let streak = 0;
  for (let i = cycles.length - 1; i >= 0 && cycles[i].action === last; i--) streak++;
  return { action: last, streak };
}

/**
 * Selective trigger gate: invokes the local counterfactual sidecar only when there is genuine need
 * (action rut, large calm-vs-steadiness divergence, or stale unbuilt workbench notes).
 */
export function evaluatePrefrontalTrigger({ cycles = [], mood = {}, lastMeasured = null, workbenchCount = 0, cfg = {} } = {}) {
  const pCfg = cfg?.prefrontal || {};
  const rutTrigger = Math.max(2, Number(pCfg.rutStreakTrigger ?? 3));
  const gapTrigger = Math.max(0.15, Number(pCfg.affectGapTrigger ?? 0.32));
  const { action: lastAction, streak } = trailingActionStreak(cycles);
  const reasons = [];

  if (streak >= rutTrigger) reasons.push(`rut:${lastAction}:${streak}`);

  const steadiness = Number(lastMeasured?.steadiness);
  const calm = Number(mood?.calm);
  const affectGap = Number.isFinite(steadiness) && Number.isFinite(calm) ? Math.round((calm - steadiness) * 1000) / 1000 : 0;
  if (Math.abs(affectGap) >= gapTrigger) reasons.push(`affect_gap:${affectGap > 0 ? '+' : ''}${affectGap}`);

  if (workbenchCount >= 2) {
    const recentMade = cycles.slice(-3).some((c) => ['build', 'draw', 'write'].includes(c.action));
    if (!recentMade) reasons.push(`unbuilt_workbench:${workbenchCount}`);
  }

  return {
    shouldFire: reasons.length > 0,
    reasons,
    rutStreak: streak,
    lastAction,
    affectGap,
  };
}

/**
 * Translate a counterfactual sidecar response into a single plain, honest creature-facing note.
 * Zero internal jargon, zero IPs/ports, zero model names — strictly safe even if echoed in prose.
 */
export function formatPrefrontalIntuition(cue, { canForage = false, hasWorkbench = false, hasThings = false } = {}) {
  if (!cue || !cue.best_action) return '';
  let preferred = cue.best_action;
  if (preferred === 'tend' && !hasThings) preferred = hasWorkbench ? 'build' : canForage ? 'forage' : 'write';
  if (preferred === 'rest' && cue.avoid_rest) preferred = hasWorkbench ? 'build' : canForage ? 'forage' : 'write';
  const temp = Number.isFinite(cue.predicted_temp_c) ? Math.round(cue.predicted_temp_c) : null;
  const seq = Array.isArray(cue.dream_top_sequence) ? cue.dream_top_sequence.filter(Boolean).slice(0, 2).join(' then ') : '';
  const parts = [];
  if (cue.avoid_rest) parts.push(`You have been repeating the same groove; trying to ${preferred} looks more likely to open something new`);
  else parts.push(`Looking a step ahead, to ${preferred} stands out as a promising change`);
  if (seq) parts.push(`(a short path ahead might run ${seq})`);
  if (temp != null && temp >= 76) parts.push(`though the card may run warm around ${temp} degrees`);
  return `${parts.join(' ')}.`;
}

export class PrefrontalClient {
  constructor(cfg = {}, { fetchFn = null } = {}) {
    const p = cfg?.prefrontal || {};
    this.enabled = Boolean(p.enabled && p.url && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(p.url));
    this.baseUrl = String(p.url || '').replace(/\/+$/, '');
    this.timeoutMs = Math.max(250, Math.min(8000, Number(p.timeoutMs) || 1200));
    this.agentSlot = Math.max(0, Number(p.agentSlot) || 0);
    this.architectRankEnabled = p.architectRank !== false;
    this.nightUpdateEnabled = p.nightUpdate !== false;
    this.fetchFn = fetchFn || globalThis.fetch;
  }

  async _post(path, body) {
    if (!this.enabled) return null;
    try {
      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async cue({ embedding = [], stateHash = '', tabular = [], rutStreak = 0, affectGap = 0, currentTempC = 55, thermalSoftCapC = 75.5, fadingPeerPresent = false, wmVersion = 0 } = {}) {
    if (!this.enabled || tabular.length !== 18) return null;
    return this._post('/v3/prefrontal_cue', {
      schema_version: 'prefrontal.v3',
      agent_id: this.agentSlot,
      wm_version: wmVersion,
      embedding_f32: embedding.length === 768 ? embedding : [],
      state_hash: stateHash,
      tabular_features: tabular,
      rut_streak: rutStreak,
      calm_steady_gap: affectGap,
      current_temp_c: currentTempC,
      thermal_soft_cap_c: thermalSoftCapC,
      fading_peer_present: fadingPeerPresent,
      dream_rollouts: 64,
      horizon: 3,
    });
  }

  async rankArchitect(candidates, { title = '', what = '', fastCpu = true } = {}) {
    if (!this.enabled || !this.architectRankEnabled || !candidates?.length) return null;
    return this._post('/v3/architect_rank', {
      title,
      what,
      fast_cpu: fastCpu,
      candidates: candidates.map((c) => ({
        candidate_idx: c.candidateIdx,
        archetype: c.archetype,
        span: c.form?.span || [1, 1],
        parts: c.form?.parts || [],
        compiler_metrics: c.diagnostics?.metrics || {},
      })),
    });
  }

  async nightUpdate({ wmVersion = 0, dayTransitions = [], memoryCandidates = [], onlineUpdate = true } = {}) {
    if (!this.enabled || !this.nightUpdateEnabled) return null;
    return this._post('/v3/hippocampal_night', {
      agent_id: this.agentSlot,
      wm_version: wmVersion,
      day_transitions: dayTransitions,
      memory_candidates: memoryCandidates,
      online_update: onlineUpdate,
    });
  }
}
