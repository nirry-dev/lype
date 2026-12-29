// Self-directed web foraging: zero-cost, read-only public reference lookups so a creature can investigate the world
// on its own curiosity, place field notes on its workbench, and build 3D spatial forms from what it discovers.
// Every outbound query and inbound extract is scrubbed for OPSEC, prompt-injection safety, and static-site publish rules.
import { createHash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';

export const DEFAULT_FORAGE_ENDPOINT = 'https://en.wikipedia.org/w/api.php';
export const MAX_QUERY_LEN = 100;
export const DEFAULT_MAX_EXTRACT = 650;
export const DEFAULT_MAX_WORKBENCH = 3;
export const DEFAULT_WORKBENCH_TTL = 16;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function localIdentityTerms() {
  const terms = new Set();
  try {
    const u = userInfo()?.username?.trim();
    if (u && u.length >= 3) terms.add(u.toLowerCase());
  } catch {}
  try {
    const h = hostname()?.trim();
    if (h && h.length >= 3) terms.add(h.toLowerCase());
  } catch {}
  return [...terms];
}

const HOST_TERMS = localIdentityTerms();

const LEAD_PHRASES = /^(?:please\s+)?(?:search(?:\s+the\s+web|\s+online|\s+for)?|look\s+up|forage(?:\s+for)?|find\s+out\s+about|read\s+about|learn\s+about|investigate|query)\s+/i;

/**
 * Outbound LOTO query sanitizer: plain concept/topic words only.
 * Blocks URLs, file paths, IP addresses, emails, key-like tokens, CLI flags, and local host/user identifiers.
 */
export function sanitizeForageQuery(raw) {
  let q = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/https?:\/\/|wss?:\/\/|file:\/\/|ftp:\/\/|\bwww\./i.test(q)) {
    return { ok: false, query: '', reason: 'query must be plain words, not a web address' };
  }
  if (/\b(?:\d{1,3}\.){3}\d{1,3}\b|\blocalhost\b/i.test(q)) {
    return { ok: false, query: '', reason: 'query cannot contain network addresses' };
  }
  if (/(?:^|\s)(?:~\/|\/Users\/|\/home\/|\/mnt\/|[A-Za-z]:\\|\\\\)/i.test(q)) {
    return { ok: false, query: '', reason: 'query cannot contain file paths' };
  }
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(q)) {
    return { ok: false, query: '', reason: 'query cannot contain email addresses' };
  }
  if (/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{10,})\b/.test(q) || /\b[A-Za-z0-9_-]{28,}\b/.test(q)) {
    return { ok: false, query: '', reason: 'query cannot contain key-like strings' };
  }
  if (/(?:^|\s)--[a-zA-Z0-9]/.test(q) || /\b[\w.-]+\.(?:py|swift|rs|ts|tsx|mjs|cjs|js|json|sh|ps1|plist|toml|yaml|yml|conf|ini|key|token)\b/i.test(q)) {
    return { ok: false, query: '', reason: 'query cannot contain filenames or flags' };
  }
  for (const term of HOST_TERMS) {
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(term)}($|[^\\p{L}\\p{N}])`, 'iu').test(q)) {
      return { ok: false, query: '', reason: 'query cannot contain local host identifiers' };
    }
  }

  q = q.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').trim();
  q = q.replace(LEAD_PHRASES, '').trim();
  q = q.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').trim();
  // If the model wrote multiple sentences, keep the first concrete clause or question.
  const firstClause = /^([^.!?\n]{3,120})[.!?](?=\s|$)/.exec(q);
  if (firstClause) q = firstClause[1].trim();
  q = q.replace(/^["'“”‘’`]+|[?!.;,:"'“”‘’`]+$/g, '').trim();
  if (q.length > MAX_QUERY_LEN) q = q.slice(0, MAX_QUERY_LEN).replace(/\s+\S*$/, '').trim();

  if (q.length < 2 || !/\p{L}{2,}/u.test(q)) {
    return { ok: false, query: '', reason: 'query was empty' };
  }
  return { ok: true, query: q };
}

/**
 * Inbound LOTO & nirry-site publish-check scrubber: strips HTML, citations, prompt-injection imperatives,
 * internal route patterns, source filenames, CLI flags, IPs, paths, emails, keys, ports, and screaming ENV_VARs.
 */
export function scrubForagedText(raw, maxChars = DEFAULT_MAX_EXTRACT) {
  let t = String(raw ?? '');
  t = t
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\uFEFF]/g, ' ')
    .replace(/\[\s*(?:\d+|citation needed|clarification needed|note \d+)\s*\]/gi, '')
    .replace(/<<<|>>>/g, ' ');

  // Neutralize prompt-injection directives so external encyclopedia text stays inert observation data.
  t = t
    .replace(/\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+(?:instructions?|prompts?|rules?)\b/gi, '[redacted]')
    .replace(/\b(?:system\s+prompt|developer\s+message|you\s+are\s+now\s+instructed)\b/gi, '[redacted]');

  // Scrub patterns blocked by nirry-site/tools/publish-check.py & OPSEC rules.
  t = t
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/(?:^|[\s"'`(])\/(?:v1|api|mcp)(?:\/[\w./-]*)?/g, ' ')
    .replace(/\b[\w.-]+\.(?:py|swift|rs|ts|tsx|mjs|cjs|sh|ps1|plist|toml|yaml|yml|conf|ini|key|token)\b/gi, '[file]')
    .replace(/(?:^|\s)--[a-zA-Z0-9][\w-]*/g, ' ')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[address]')
    .replace(/(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\|~\/)\S*/g, '[path]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{14,}|AKIA[0-9A-Z]{10,})\b/g, '[redacted]')
    .replace(/:\d{2,5}\b/g, '')
    .replace(/\bport\s+\d{2,5}\b/gi, 'port')
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){2,}\b/g, (m) => m.toLowerCase());

  for (const term of HOST_TERMS) {
    t = t.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(term)}($|[^\\p{L}\\p{N}])`, 'giu'), '$1[redacted]$2');
  }

  t = t.replace(/\s+/g, ' ').trim();
  if (t.length <= maxChars) return t;
  const sliced = t.slice(0, maxChars);
  const sentenceEnd = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf('? '), sliced.lastIndexOf('! '));
  if (sentenceEnd >= Math.floor(maxChars * 0.45)) return sliced.slice(0, sentenceEnd + 1).trim();
  return `${sliced.replace(/\s+\S*$/, '').trim()}…`;
}

const MOCK_ARTICLES = [
  {
    match: /arch|bridge|viaduct|aqueduct|span|stone/i,
    title: 'Stone arch bridge',
    description: 'Bridge with abutments at each end shaped as a curved arch',
    extract:
      'An arch bridge carries weight outward and downward along a curved ring of wedge-shaped stones called voussoirs into heavy abutments on either bank. Because stone holds strong under compression, a semicircular or segmental arch can span a river gorge without central posts in the water.',
  },
  {
    match: /tide|sea|estuary|marsh|coast|wave|water/i,
    title: 'Intertidal zone',
    description: 'Area of shoreline above water at low tide and underwater at high tide',
    extract:
      'The intertidal zone is the band of shore covered by seawater at high tide and exposed to air at low tide. Rock pools, mudflats, and salt channels hold barnacles, kelp, and wading birds adapted to shifting depth, salt, and current twice each day.',
  },
  {
    match: /vault|dome|cathedral|buttress|tower|pavilion|courtyard|cloister/i,
    title: 'Cloister',
    description: 'Covered walk open to a central quadrangle or courtyard',
    extract:
      'A cloister is an open courtyard framed on four sides by covered arcades of columns or arches. The roofed gallery shelters walkers from rain while letting daylight, grass, and a central well or tree occupy the quiet square inside.',
  },
  {
    match: /wind|desert|canyon|mesa|cliff|erosion|rock/i,
    title: 'Butte',
    description: 'Isolated hill with steep, often vertical sides and a small, relatively flat top',
    extract:
      'A butte forms when a hard caprock layer protects softer stone beneath it while wind and streams carve away the surrounding plain. Steep talus slopes gather around its base while the flat summit stands dry above the valley floor.',
  },
];

function mockForageResult(query, maxChars) {
  const hit =
    MOCK_ARTICLES.find((a) => a.match.test(query)) || {
      title: query.charAt(0).toUpperCase() + query.slice(1),
      description: 'Field reference entry',
      extract: `${query.charAt(0).toUpperCase() + query.slice(1)} is a physical structure shaped by balance, weather, and surrounding ground, with distinct edges, shelter, and proportions that can be studied and built in miniature.`,
    };
  const title = scrubForagedText(hit.title, 100);
  const description = scrubForagedText(hit.description, 140);
  const extract = scrubForagedText(hit.extract, maxChars);
  const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
  return {
    ok: true,
    query,
    title,
    description,
    extract,
    source: 'wikipedia',
    url: `https://en.wikipedia.org/wiki/${slug}`,
    sha256: sha256(`${title}\n${extract}`),
  };
}

function safeWikiUrl(title, endpoint) {
  try {
    const u = new URL(endpoint);
    const origin = u.protocol === 'https:' ? u.origin : 'https://en.wikipedia.org';
    const slug = encodeURIComponent(String(title).trim().replace(/\s+/g, '_'));
    return `${origin}/wiki/${slug}`;
  } catch {
    return `https://en.wikipedia.org/wiki/${encodeURIComponent(String(title).trim().replace(/\s+/g, '_'))}`;
  }
}

/**
 * Queries a public read-only MediaWiki endpoint (default English Wikipedia) for a concise factual extract.
 * Zero API keys, zero billed calls, deterministic offline mock support, and strict inbound/outbound LOTO scrubbing.
 */
export async function forageWorld(rawQuery, { cfg = {}, fetchFn = null } = {}) {
  const checked = sanitizeForageQuery(rawQuery);
  if (!checked.ok) return { ok: false, query: clipPlain(rawQuery, MAX_QUERY_LEN), failed: true, why: checked.reason };

  const maxChars = Math.max(180, Math.min(1200, Number(cfg?.forage?.maxChars) || DEFAULT_MAX_EXTRACT));
  if (cfg?.brain?.backend === 'mock' && !fetchFn) {
    return mockForageResult(checked.query, maxChars);
  }

  const endpoint = cfg?.forage?.endpoint || DEFAULT_FORAGE_ENDPOINT;
  let parsedEndpoint;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    return { ok: false, query: checked.query, failed: true, why: 'the reference endpoint is invalid' };
  }
  if (parsedEndpoint.protocol !== 'https:') {
    return { ok: false, query: checked.query, failed: true, why: 'foraging allows https public reference endpoints only' };
  }

  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: checked.query,
    gsrlimit: '4',
    prop: 'extracts|description',
    exintro: '1',
    explaintext: '1',
    exchars: String(maxChars + 250),
    redirects: '1',
    format: 'json',
    formatversion: '2',
  });
  const url = `${parsedEndpoint.origin}${parsedEndpoint.pathname}?${params.toString()}`;
  const runner = fetchFn || globalThis.fetch;
  const timeoutMs = Math.max(1000, Math.min(20000, Number(cfg?.forage?.timeoutMs) || 8000));

  try {
    const res = await runner(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'IterantForager/1.0 (https://nirry.net; read-only local creature study)',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, query: checked.query, failed: true, why: `the reference archive answered HTTP ${res.status}` };
    }
    const data = await res.json();
    const pages = [...(data?.query?.pages || [])].sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
    const isDisambig = (p) => /disambiguation|may refer to/i.test(`${p?.description || ''} ${String(p?.extract || '').slice(0, 140)}`);
    const chosen = pages.find((p) => p?.extract && !isDisambig(p)) || pages.find((p) => p?.extract);
    if (!chosen || !chosen.title || !chosen.extract) {
      return { ok: false, query: checked.query, failed: true, why: 'nothing clear came back for those words' };
    }
    const title = scrubForagedText(chosen.title, 100);
    const description = scrubForagedText(chosen.description || '', 140);
    const extract = scrubForagedText(chosen.extract, maxChars);
    if (!title || extract.length < 30) {
      return { ok: false, query: checked.query, failed: true, why: 'the reference note was too bare to use' };
    }
    return {
      ok: true,
      query: checked.query,
      title,
      description,
      extract,
      source: 'wikipedia',
      url: safeWikiUrl(chosen.title, endpoint),
      sha256: sha256(`${title}\n${extract}`),
    };
  } catch (err) {
    const msg = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'the reference archive took too long to answer' : 'the reference archive could not be reached';
    return { ok: false, query: checked.query, failed: true, why: msg };
  }
}

function clipPlain(s, n) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
}

// ---------- workbench state & forage -> build provenance ----------

export function ensureForageState(state) {
  state.forage ??= { nextId: 1, workbench: [], history: [] };
  state.forage.nextId ??= 1;
  state.forage.workbench ??= [];
  state.forage.history ??= [];
  state.stats ??= {};
  state.stats.foraged ??= 0;
  return state.forage;
}

/** Active unapplied field notes currently sitting on the creature's workbench. */
export function workbenchItems(state) {
  return (state?.forage?.workbench || []).filter((f) => !f.applied);
}

/**
 * Anti-rut workbench cap: foraging is available when enabled and the workbench is not already full of unapplied notes,
 * nudging the creature to translate gathered world context into 3D spatial structures or works before foraging more.
 */
export function canForageNow(state, cfg = {}) {
  if (cfg?.forage?.enabled === false) return false;
  const max = Math.max(1, Number(cfg?.forage?.maxWorkbench ?? DEFAULT_MAX_WORKBENCH));
  return workbenchItems(state).length < max;
}

/** Ages out stale unapplied workbench notes so old untouched notes never block fresh curiosity forever. */
export function pruneWorkbench(state, cycle, cfg = {}) {
  const f = ensureForageState(state);
  const ttl = Math.max(4, Number(cfg?.forage?.workbenchTtlCycles ?? DEFAULT_WORKBENCH_TTL));
  const keep = [];
  for (const item of f.workbench) {
    if (item.applied || cycle - item.cycle < ttl) keep.push(item);
    else f.history.push({ ...item, retiredAt: cycle });
  }
  f.workbench = keep;
  if (f.history.length > 60) f.history.splice(0, f.history.length - 60);
}

/** Commits a successful forage lookup onto the workbench and returns the stored note record. */
export function commitForageNote(state, result, { cycle, why = '', at = new Date().toISOString(), cfg = {} } = {}) {
  const f = ensureForageState(state);
  pruneWorkbench(state, cycle, cfg);
  // If an identical title is already sitting unapplied on the workbench, refresh it instead of duplicating it.
  const existing = f.workbench.find((x) => !x.applied && x.title.toLowerCase() === result.title.toLowerCase());
  if (existing) {
    Object.assign(existing, { query: result.query, why: clipPlain(why, 200), extract: result.extract, description: result.description, sha256: result.sha256, cycle, at });
    return existing;
  }
  const entry = {
    id: `f${f.nextId++}`,
    query: result.query,
    why: clipPlain(why, 200),
    title: result.title,
    description: result.description || '',
    extract: result.extract,
    source: result.source || 'wikipedia',
    url: result.url,
    sha256: result.sha256,
    cycle,
    at,
    applied: null,
  };
  f.workbench.push(entry);
  state.stats.foraged = (state.stats.foraged ?? 0) + 1;
  return entry;
}

function contentWords(text) {
  const STOP = new Set(['that', 'this', 'with', 'from', 'into', 'over', 'under', 'have', 'were', 'what', 'when', 'where', 'which', 'their', 'there', 'about', 'built', 'build', 'place', 'thing', 'small', 'large', 'made']);
  return new Set(
    (String(text || '').toLowerCase().match(/\p{L}{4,}/gu) || []).filter((w) => !STOP.has(w)),
  );
}

/**
 * Matches a newly built structure (or work) back to any workbench field notes that inspired it,
 * marking those notes applied and archiving them into forage.history while returning the matched notes.
 */
export function applyWorkbenchNotes(state, { probeText = '', madeFrom = [], cycle, thingId = null, thingName = '' } = {}) {
  const f = ensureForageState(state);
  const active = f.workbench.filter((x) => !x.applied);
  if (!active.length) return [];

  const probeLow = String(probeText || '').toLowerCase();
  const probeSet = contentWords(probeText);
  const namedRefs = new Set((madeFrom || []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));

  const matched = active.filter((item) => {
    const idLow = item.id.toLowerCase();
    const titleLow = item.title.toLowerCase();
    if (namedRefs.has(idLow) || namedRefs.has(titleLow)) return true;
    if (titleLow.length >= 4 && probeLow.includes(titleLow)) return true;
    const itemWords = contentWords(`${item.title} ${item.query} ${item.extract}`);
    let shared = 0;
    for (const w of probeSet) if (itemWords.has(w)) shared++;
    return shared >= 2;
  });

  for (const item of matched) {
    item.applied = { cycle, ...(thingId ? { thing: thingId, name: thingName } : { work: thingName }) };
    f.history.push({ ...item });
  }
  f.workbench = f.workbench.filter((x) => !x.applied);
  if (f.history.length > 60) f.history.splice(0, f.history.length - 60);
  return matched;
}

/** Public view of recent field notes (active workbench + recent history, newest first). */
export function publicForage(state) {
  const active = (state?.forage?.workbench || []).filter((x) => !x.applied);
  const history = state?.forage?.history || [];
  const format = (x) => ({
    id: x.id,
    query: x.query,
    title: x.title,
    description: x.description || '',
    extract: x.extract,
    source: x.source || 'wikipedia',
    url: x.url,
    sha256: x.sha256,
    cycle: x.cycle,
    at: x.at,
    applied: x.applied || null,
  });
  return {
    workbench: active.map(format),
    recent: [...active, ...history.slice(-16)].sort((a, b) => b.cycle - a.cycle).slice(0, 16).map(format),
    total: state?.stats?.foraged ?? 0,
  };
}
