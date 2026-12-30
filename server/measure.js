// What its words show that it does not say. Its model reports how likely each word it wrote was, and which words it
// nearly wrote instead (llama.cpp's logprobs). From that: how sure it was of its own thoughts, where it hesitated, and
// the word it almost said. These are measurements, not feelings; they are set beside what it says it feels, and it is
// shown the gap at night.

const WORD = /\p{L}/u;
const MAX_ALMOST = 6;
// Small words are close calls all the time and say nothing about what it nearly thought.
const SMALL = new Set(['the', 'and', 'but', 'for', 'nor', 'yet', 'with', 'that', 'this', 'these', 'those', 'have', 'has', 'had', 'was', 'were', 'are', 'its', "it's", 'it’s', 'not', 'you', 'your', 'from', 'into', 'onto', 'then', 'than', 'there', 'their', 'they', 'them', 'what', 'when', 'which', 'who', 'how', 'all', 'any', 'can', 'could', 'would', 'should', 'will', 'just', 'only', 'also', 'very', 'about', 'like', 'some', 'one', 'out', 'off', 'over', 'still', 'even', 'been', 'being', 'does', 'did', 'too', 'more', 'most', 'own', 'such', 'our', 'his', 'her', 'because']);
const content = (word) => word.length >= 3 && !SMALL.has(word);

/** A word-start token: it opens with a space (or begins the text) and has letters in it. */
const wordStart = (tok, first) => (first || /^\s/.test(tok)) && WORD.test(tok);
const bare = (tok) => tok.trim().toLowerCase();

/**
 * Measures one stretch of its writing from its tokens ([{ token, logprob, top: [{ token, logprob }] }]).
 * steadiness: how likely, on average, each word it wrote was (0..1). almost: the closest calls between two words that
 * mean something (both likely, neither a small word), each the word it wrote, which occurrence of that word it was, the
 * word it nearly wrote, and both probabilities. chance: how often it wrote a word its model found unlikely while a far
 * likelier one was there (its words are drawn by chance, weighted by likelihood). Null without tokens.
 */
export function measure(tokens) {
  if (!tokens?.length) return null;
  let text = '';
  const said = [];
  const almost = [];
  let chance = 0;
  for (const [i, t] of tokens.entries()) {
    const start = text.length;
    text += t.token;
    if (!wordStart(t.token, i === 0)) continue;
    const p = Math.exp(t.logprob);
    said.push(p);
    // The best alternative that is a different word, not another way of spelling the same one.
    const alt = (t.top || [])
      .filter((x) => x.token !== t.token && wordStart(x.token, i === 0) && bare(x.token).length >= 3 && !bare(t.token).startsWith(bare(x.token)) && !bare(x.token).startsWith(bare(t.token)))
      .sort((a, b) => b.logprob - a.logprob)[0];
    if (!alt) continue;
    const q = Math.exp(alt.logprob);
    if (p < 0.1 && q > 0.5) chance++;
    if (p < 0.12 || q < 0.12 || q < p * 0.5) continue;
    // The whole word it wrote (a token can be just the start of one), and which time that word appears so far.
    const word = (/^\s*([\p{L}\p{M}'’-]+)/u.exec(text.slice(start) + (tokens[i + 1]?.token ?? '')) || [])[1] || bare(t.token);
    const nth = [...text.slice(0, start).matchAll(new RegExp(`(^|[^\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu'))].length;
    if (!content(word.toLowerCase()) || !content(bare(alt.token))) continue;
    almost.push({ said: word, nth, almost: alt.token.trim(), p: round(p), q: round(q) });
  }
  if (!said.length) return null;
  // Closest first: the two words it was most nearly torn between.
  const close = (a) => Math.min(a.p, a.q) / Math.max(a.p, a.q);
  almost.sort((a, b) => close(b) - close(a));
  return {
    words: said.length,
    steadiness: round(said.reduce((a, b) => a + b, 0) / said.length),
    hesitations: almost.length,
    chance,
    almost: almost.slice(0, MAX_ALMOST),
  };
}

const round = (x) => Math.round(x * 1000) / 1000;

/** The share of earlier values below this one (0..1), or null with too little history to say. */
export function rank(value, earlier) {
  const past = earlier.filter(Number.isFinite);
  if (!Number.isFinite(value) || past.length < 3) return null;
  return round(past.filter((x) => x < value).length / past.length);
}

/**
 * Its self-report beside its measurement, both against its own history: how calm it said it was compared with what it
 * usually says, and how steady its words were compared with how they usually are. A gap of 0.5 or more is worth telling it.
 */
export function compare(cycle, history) {
  const steadier = rank(cycle.measured?.steadiness, history.map((c) => c.steady));
  const calmer = rank(cycle.feelings?.calm, history.map((c) => c.saidCalm));
  if (steadier == null || calmer == null) return { steadier, calmer, gap: null };
  return { steadier, calmer, gap: round(calmer - steadier) };
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const clamp01 = (x) => clamp(Number.isFinite(x) ? x : 0.5, 0, 1);

/**
 * Logprob-coupled homeostatic affect update after each cycle:
 * - Preserves letter-loneliness dynamics and bounded +/-0.25 reflection deltas.
 * - Adjusts effective targets *before* applying the bounded step so repeated raw `calm: 1.0, restless: 0.0, curious: 0.1`
 *   reflection outputs cannot snap mood back to a flat fixed point when token steadiness is lower or during rest ruts.
 */
export function homeostaticMoodStep(mood, { reflectionFeelings = {}, lettersCount = 0, gpuUtil = 0, measured = null, action = 'rest', recentActions = [] } = {}) {
  const next = { ...mood };
  next.lonely = clamp01(lettersCount ? next.lonely - 0.18 * lettersCount : next.lonely + 0.05);
  if (gpuUtil > 50) next.calm = clamp01(next.calm - 0.05);

  let restStreak = action === 'rest' ? 1 : 0;
  if (action === 'rest') {
    for (let i = recentActions.length - 1; i >= 0 && recentActions[i] === 'rest'; i--) restStreak++;
  }

  const raw = (f) => (Number.isFinite(reflectionFeelings[f]) ? reflectionFeelings[f] : next[f]);
  const rawCalm = raw('calm');
  const rawRestless = raw('restless');
  const rawCurious = raw('curious');

  let calmTarget = rawCalm;
  if (measured && Number.isFinite(measured.steadiness) && rawCalm > measured.steadiness + 0.12) {
    calmTarget = 0.4 * rawCalm + 0.6 * (measured.steadiness + 0.1);
  }
  if (restStreak >= 2) {
    calmTarget -= Math.min(0.1, 0.03 * restStreak);
  }

  const uncFloor = measured && Number.isFinite(measured.steadiness) ? Math.max(0, (0.78 - measured.steadiness) * 0.55) : 0;
  const rutFloor = restStreak >= 2 ? Math.min(0.32, 0.12 + (restStreak - 2) * 0.06) : 0;
  const restlessTarget = ['build', 'tend', 'forage', 'draw', 'write'].includes(action)
    ? Math.max(0, rawRestless - 0.05)
    : Math.max(rawRestless, uncFloor + rutFloor);

  let curiousTarget = rawCurious;
  if (restStreak >= 2) {
    curiousTarget = Math.max(rawCurious, Math.min(0.42, 0.22 + (restStreak - 2) * 0.05));
  } else if (action === 'forage' || action === 'build') {
    curiousTarget = Math.max(rawCurious, Math.min(0.55, next.curious + 0.06));
  }

  const effTargets = {
    lonely: raw('lonely'),
    warm: raw('warm'),
    calm: clamp01(calmTarget),
    restless: clamp01(restlessTarget),
    curious: clamp01(curiousTarget),
  };

  for (const f of ['lonely', 'curious', 'calm', 'warm', 'restless']) {
    next[f] = clamp01(next[f] + clamp(effTargets[f] - next[f], -0.25, 0.25));
  }

  for (const f of Object.keys(next)) next[f] = Math.round(next[f] * 1000) / 1000;
  return next;
}

/**
 * Homeostatic night-time affect recovery replacing unconditional `calm += 0.15; restless -= 0.15` pegging.
 * Pulls calm toward a steadiness-calibrated resting equilibrium, restores restless slightly above 0,
 * and revives curiosity gently if flattened below 0.30.
 */
export function nightMoodRecovery(mood, details = []) {
  const next = { ...mood };
  const steadies = details.map((d) => d?.measured?.steadiness).filter(Number.isFinite);
  const meanSteady = steadies.length ? steadies.reduce((a, b) => a + b, 0) / steadies.length : 0.72;
  const calmTarget = clamp(0.68 + 0.2 * meanSteady, 0.68, 0.88);
  const calmDelta = clamp((calmTarget - next.calm) * 0.55, -0.1, 0.12);
  next.calm = clamp01(next.calm + calmDelta);

  const restTarget = 0.14;
  const restDelta = clamp((restTarget - next.restless) * 0.5, -0.12, 0.08);
  next.restless = clamp01(next.restless + restDelta);

  if (next.curious < 0.3) next.curious = clamp01(next.curious + Math.min(0.12, (0.45 - next.curious) * 0.45));
  for (const f of Object.keys(next)) next[f] = Math.round(next[f] * 1000) / 1000;
  return next;
}
