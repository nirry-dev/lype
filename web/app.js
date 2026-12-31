// The viewer: what it is doing right now, its whole journey, who it has become, and the letter box.
import { createAtlas } from './atlas.js';
import { verifyChain } from './lib/seal.js';
import { cleanSvg } from './lib/svgclean.js';
import { createPresence, moodColor } from './presence.js';
import { createWalk } from './world.js';

// ---------- tiny DOM helpers ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  add(el, children);
  return el;
}
function sv(tag, attrs, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  setAttrs(el, attrs);
  add(el, children);
  return el;
}
function setAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
}
/** Replace an element's children, skipping null/false and flattening arrays (replaceChildren would print them). */
function fill(el, ...children) {
  el.replaceChildren();
  add(el, children);
  return el;
}
function add(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === '') continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pad6 = (n) => String(n).padStart(6, '0');

// ---------- formatting ----------

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(iso) {
  const sec = (Date.parse(iso) - Date.now()) / 1000;
  const abs = Math.abs(sec);
  if (abs < 45) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour');
  return rtf.format(Math.round(sec / 86400), 'day');
}
function untilText(ms) {
  const min = Math.round((ms - Date.now()) / 60000);
  if (min < 1) return 'any moment';
  if (min < 60) return `in ${min} min`;
  return `in ${Math.round(min / 60)} h`;
}
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayName = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const dayTime = (iso) => `${dayName(iso)}, ${clock(iso)}`;
/** How long it has lived: until now, or for a recording, until its last cycle. */
function lifeSpan(iso) {
  const end = SNAPSHOT ? Date.parse(app.state.latest?.at || app.state.snapshotAt) : Date.now();
  const min = (end - Date.parse(iso)) / 60000;
  if (min < 90) return `${Math.max(1, Math.round(min))} min`;
  if (min < 2880) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} days`;
}

// ---------- constants ----------

const FEELINGS = ['lonely', 'curious', 'calm', 'warm', 'restless'];
const FEELING_LABEL = { lonely: 'Lonely', curious: 'Curious', calm: 'Calm', warm: 'Warm to people', restless: 'Restless' };
const AWAKE = new Set(['waking', 'reading', 'looking', 'thinking', 'deciding', 'foraging', 'drawing', 'writing', 'asking', 'sending', 'building', 'tending', 'resting', 'replying', 'reflecting']);
const NIGHT = new Set(['sorting', 'dreaming', 'seeing', 'rewriting', 'naming', 'embodying']);
const PHASE_TITLE = {
  quiet: 'Resting between cycles',
  sorting: 'Looking over its memories',
  waking: 'Waking up',
  reading: 'Reading a letter',
  looking: 'Looking at a photo someone brought',
  foraging: 'Foraging for field notes',
  sending: 'Sending people on an errand',
  thinking: 'Thinking',
  deciding: 'Deciding what to do',
  drawing: 'Drawing',
  writing: 'Writing',
  asking: 'Asking you something',
  building: 'Building something in its place',
  making: 'Having something it described made',
  tending: 'Tending its place',
  resting: 'Letting the cycle pass',
  replying: 'Writing back',
  reflecting: 'Writing its diary',
  dreaming: 'Asleep, dreaming',
  seeing: 'Asleep, looking at a picture of its town',
  rewriting: 'Asleep, rewriting itself',
  naming: 'Asleep, choosing its name',
  embodying: 'Asleep, choosing how it is seen',
  waiting: 'Waiting for the card',
  dying: 'Its last night: writing to its child',
  unreachable: "Can't think right now",
  faltered: 'Faltered',
  paused: 'Paused',
  recorded: 'A recorded life',
};
const SHELF_TITLE = { people: 'People', world: 'The world outside', moments: 'Things that happened' };
const SHELF_NOTE = { people: 'the people who wrote to it', world: 'from its foraging and letters', moments: 'what it did and what happened to it' };
const INFLUENCE = { belief: 'a belief', unbelief: 'a belief it let go', portrait: 'its picture of people', name: 'its name', memory: 'a memory', thing: 'something it built', wish: 'a wish' };
const VERB = { draw: 'drew', write: 'wrote', forage: 'foraged', ask: 'asked', errand: 'sent people on an errand', build: 'built', tend: 'tended', rest: 'rested' };
const WISH_STATUS = { open: 'waiting', granted: 'granted', declined: 'declined' };

// ---------- identity (a random key in this browser, so it can recognise you if you write again) ----------

function storage(kind) {
  try {
    const s = window[kind];
    s.setItem('iterant.probe', '1');
    s.removeItem('iterant.probe');
    return s;
  } catch {
    return null;
  }
}
const local = storage('localStorage');
const session = storage('sessionStorage');
/** A letter key as people write it down: any case, in groups, with spaces or dashes; or null if it is not one. */
const readKey = (text) => {
  const key = String(text || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return key.length === 32 ? key : null;
};
/** A letter key as it is shown: eight groups of four. */
const showKey = (key) => key.match(/.{1,4}/g).join(' ');
const visitor = (() => {
  let key = local?.getItem('iterant.visitor');
  // A letter key brought from another browser (#/letters?key=…): taken out of the address at once, so it is not left
  // in this page's history, and this browser becomes that visitor only if they say so.
  const brought = /[?&]key=([0-9a-fA-F -]{32,48})(?=&|$)/.exec(decodeURIComponent(location.hash))?.[1];
  if (brought) {
    history.replaceState(null, '', location.href.replace(/#.*$/, '#/letters'));
    const next = readKey(brought);
    const ok =
      next &&
      next !== key &&
      confirm(
        `Use this letter key in this browser?\n\nYour letters written with it, and what it wrote you, will be yours here.${key ? `\n\nThis browser's own key (${showKey(key)}) will be replaced. If you wrote from this browser, save that key first.` : ''}`,
      );
    if (ok) {
      key = next;
      local?.setItem('iterant.visitor', key);
      local?.removeItem('iterant.seenForYou');
    }
  }
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    local?.setItem('iterant.visitor', key);
  }
  return key;
})();

// ---------- state ----------

const blankLive = () => ({ muse: '', think: '', draw: '', write: '', sprite: '', form: '', body: '', plaque: '', change: '', reply: '', dream: '', title: '', replyTo: null, reading: [], building: null });
const app = {
  state: null,
  live: blankLive(),
  latest: null,
  journey: null,
  works: null,
  letters: null,
  you: null,
  view: 'now',
  params: new URLSearchParams(),
  mindVersion: null,
  presence: null,
  connected: false,
  admin: null,
};

// A static snapshot (npm run export) carries <meta name="iterant-snapshot" content="data/">: the same viewer then
// reads files instead of the API and is read-only. Paths stay relative so it also works under a sub-path (/iterant/).
let SNAPSHOT = document.querySelector('meta[name="iterant-snapshot"]')?.getAttribute('content') ?? null;
// A snapshot can also name a relay (<meta name="iterant-relay">): while the creature is reachable through it, the page
// is live from there (BASE is the relay) instead of playing the copy; when it is away, the copy plays as before.
const RELAY = document.querySelector('meta[name="iterant-relay"]')?.getAttribute('content') ?? null;
let BASE = '';
// Framed inside another page (?embed): no header or keeper bar; the host page supplies the context.
const EMBED = new URLSearchParams(location.search).has('embed');
if (EMBED) document.documentElement.classList.add('embed');
// Keep any site suffix on the page's <title> (such as " · Nirry Labs") when updating the creature's name.
const TITLE_SITE = /\s+[·|—]\s+.+$/.exec(document.title)?.[0] || '';

function snapshotFile(path) {
  const route = path.replace(/^\/?api\//, '').split('?')[0];
  if (['state', 'journey', 'works', 'life', 'atlas', 'letters', 'world', 'errands', 'chain', 'thread', 'neighbor'].includes(route)) return `${SNAPSHOT}${route}.json`;
  const m = /^cycle\/(\d+|latest)$/.exec(route);
  if (m) return `${SNAPSHOT}cycles/${pad6(m[1] === 'latest' ? app.state.cycle : m[1])}.json`;
  const night = /^night\/(\d+)$/.exec(route);
  if (night) return `${SNAPSHOT}nights/${String(night[1]).padStart(4, '0')}.json`;
  return null;
}

async function api(path, opts = {}) {
  let url = path.replace(/^\//, '');
  if (SNAPSHOT) {
    url = (!opts.method || opts.method === 'GET') && snapshotFile(path);
    if (!url) throw Object.assign(new Error('This is a recording; it only plays back.'), { status: 405 });
  }
  const res = await fetch(BASE + url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

/** Drawings and other files referenced by a page-relative path. */
const asset = (p) => (SNAPSHOT ? `${SNAPSHOT}${p}` : BASE + p);
const workSrc = (n) => asset(`works/${pad6(n)}.svg`);
const invalidate = (...keys) => keys.forEach((k) => (app[k] = null));

function toast(text) {
  const el = h('div', { class: 'toast' }, text);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 7000);
}

// ---------- live connection ----------

let liveFrame = 0;
function scheduleLive() {
  if (liveFrame) return;
  liveFrame = requestAnimationFrame(() => {
    liveFrame = 0;
    updateNow({ streaming: true });
    updatePlaceLive();
  });
}

// ---------- full power ----------

/** At full power, what it is thinking aloud: the thought coming in now, or (between moments) the last one it had. */
function museText(s = app.state) {
  if (SNAPSHOT || !s) return '';
  if (s.musing && app.live.muse) return app.live.muse;
  return s.about?.thought || '';
}

/** Whether its thoughts aloud are being shown: at full power between cycles, or while one it began is still coming. */
const musingShown = (s = app.state) => !SNAPSHOT && Boolean(s?.musing || (s?.power && s.phase === 'quiet'));

const untilClock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// Words it thinks aloud arrive in bursts (through a relay, twice a second); they are shown at an even pace instead.
const typists = new WeakMap();
function typeInto(el, text) {
  let t = typists.get(el);
  if (!t) typists.set(el, (t = { shown: '', target: '', timer: 0 }));
  t.target = text;
  if (!text.startsWith(t.shown)) t.shown = ''; // a new thought
  if (REDUCED) t.shown = text;
  el.textContent = t.shown;
  const step = () => {
    const left = t.target.length - t.shown.length;
    if (left <= 0) return void (t.timer = 0);
    t.shown = t.target.slice(0, t.shown.length + Math.max(1, Math.ceil(left / 14)));
    el.textContent = t.shown;
    t.timer = setTimeout(step, 33);
  };
  if (!t.timer) step();
}
function untype(el) {
  const t = typists.get(el);
  if (t) clearTimeout(t.timer);
  typists.delete(el);
}

/** In the header, on every page: that it is live at full power (and until when), fading in and out as that changes. */
function renderPowerBadge() {
  const badge = $('#power-badge');
  if (!badge || !app.state) return;
  const p = !SNAPSHOT && app.connected ? app.state.power : null;
  badge.classList.toggle('on', Boolean(p));
  badge.classList.toggle('cooling', Boolean(p?.cooling));
  badge.setAttribute('aria-hidden', p ? 'false' : 'true');
  if (!p) return;
  const name = app.state.name || 'It';
  $('.power-text', badge).textContent = p.cooling ? 'live · cooling' : 'live · full power';
  badge.title = p.cooling
    ? `${name} is running in realtime until ${untilClock(p.until)}, but the graphics card got hot, so it is taking its usual pace until the card cools.`
    : `${name} is running in realtime, on the full power of the graphics card it lives on, until ${untilClock(p.until)}. Between its cycles it thinks aloud, without pause.`;
}

/** On the Now page: a word to visitors that it is live at full power, and what that means. */
function renderPowerCard() {
  const card = $('#power-card');
  if (!card) return;
  const p = !SNAPSHOT ? app.state.power : null;
  if (!p) {
    // it lingers a moment, then fades, rather than vanishing as full power ends
    if (card.classList.contains('on') && !card.classList.contains('leaving')) {
      card.classList.add('leaving');
      card.leaving = setTimeout(() => card.classList.remove('on', 'leaving'), 2500);
    }
    return;
  }
  clearTimeout(card.leaving);
  card.classList.remove('leaving');
  card.classList.add('on');
  const name = app.state.name || 'It';
  fill(
    card,
    h('span', { class: 'power-dot', 'aria-hidden': 'true' }),
    h(
      'p',
      {},
      h('b', {}, p.cooling ? 'Live, at full power, cooling down. ' : 'Live, at full power. '),
      p.cooling
        ? `Until ${untilClock(p.until)} ${name} runs on the whole of the graphics card it lives on. The card got hot, so for now it is taking its usual pace; it picks up again as soon as the card cools.`
        : `Until ${untilClock(p.until)} ${name} runs on the whole of the graphics card it lives on: between its cycles it thinks aloud without pause, and you can watch each thought as it comes.`,
    ),
  );
}

/** Over its place: what it is thinking aloud, at full power; the last thought lingers a moment, then fades, when it ends. */
function updateWalkMuse() {
  const el = app.walkMuse;
  if (!el || !app.state) return;
  const text = museText();
  const on = musingShown() && Boolean(text);
  el.classList.toggle('on', on);
  el.classList.toggle('typing', Boolean(app.state.musing));
  if (on) typeInto(el.firstChild, text);
}

/** Its live events: from its own server, or (through a relay) over a WebSocket that delivers the same events. */
function liveSource() {
  if (!BASE) return new EventSource('api/stream');
  const target = new EventTarget();
  let delay = 1000;
  let away = 0;
  const open = () => {
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}live`);
    ws.addEventListener('open', () => (delay = 1000));
    ws.addEventListener('message', (m) => {
      const { event, data } = JSON.parse(m.data);
      if (event === 'offline') {
        // It went away. If it doesn't come back soon, show the copy it last published instead.
        target.dispatchEvent(new Event('error'));
        away ||= setTimeout(() => {
          away = 0;
          if (!writingLetter()) location.reload();
        }, 15000);
        return;
      }
      if (event === 'hello') {
        clearTimeout(away);
        away = 0;
        target.dispatchEvent(new Event('open'));
      }
      target.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) }));
    });
    ws.addEventListener('close', () => {
      target.dispatchEvent(new Event('error'));
      setTimeout(open, (delay = Math.min(delay * 2, 30000)));
    });
  };
  open();
  return target;
}

function connect() {
  const es = liveSource();
  es.addEventListener('open', () => {
    app.connected = true;
    renderStatus();
  });
  es.addEventListener('error', () => {
    app.connected = false;
    renderStatus();
  });
  es.addEventListener('hello', (e) => {
    const first = !app.state;
    app.state = JSON.parse(e.data);
    app.live = { ...blankLive(), ...(app.state.live || {}) };
    if (first) {
      route();
      forYouDot();
    }
    else render();
  });
  es.addEventListener('status', (e) => {
    const st = JSON.parse(e.data);
    const prev = { phase: app.state.phase, detail: app.state.detail, musing: app.state.musing, moment: app.state.about?.n };
    Object.assign(app.state, st);
    // a moment that changed its place (it set something down, or raised something new to go to): the page's copy of
    // its place is out of date, and its body would look for something that is not there yet
    const a = st.about;
    if (a && a.n !== prev.moment && (a.brought || a.raised || (app.world && a.at !== 'card' && !app.world.things.some((t) => t.id === a.at)))) freshWorld();
    // a new thought aloud (at full power): the last one stays on screen until the first words of this one arrive
    if (st.musing && st.musing !== prev.musing) app.live.muse = '';
    if ((st.phase === 'waking' || st.phase === 'dreaming') && prev.phase !== st.phase) app.live = blankLive();
    if (['drawing', 'writing', 'building', 'tending'].includes(st.phase) && st.detail) app.live.title = st.detail;
    if (st.phase === 'replying' && (prev.phase !== 'replying' || prev.detail !== st.detail)) {
      app.live.reply = '';
      app.live.replyTo = { from: st.detail.replace(/^to /, '') };
    }
    renderChrome();
    updateNow();
    updatePlaceLive();
  });
  es.addEventListener('stream', (e) => {
    const { kind, delta } = JSON.parse(e.data);
    app.live[kind] = (app.live[kind] || '') + delta;
    app.presence?.pulse();
    scheduleLive();
  });
  es.addEventListener('cycle', async () => {
    [app.latest, app.state] = await Promise.all([api('/api/cycle/latest'), api('/api/state')]);
    invalidate('journey', 'works', 'letters', 'you', 'life', 'atlasData', 'world', 'chain');
    refreshView();
    forYouDot(true);
  });
  es.addEventListener('world', (e) => {
    // It has chosen where the thing it is building will stand.
    app.live.building = JSON.parse(e.data).building;
    if (app.view === 'place') updatePlaceLive();
  });
  es.addEventListener('wish', async () => {
    app.state = await api('/api/state');
    invalidate('world', 'atlasData');
    if (app.view === 'place' || app.view === 'now') refreshView();
  });
  es.addEventListener('errand', async () => {
    app.state = await api('/api/state');
    invalidate('errands', 'errandQueue', 'queue', 'letters');
    if (['errands', 'now', 'letters'].includes(app.view)) refreshView();
  });
  es.addEventListener('night', async (e) => {
    const night = JSON.parse(e.data);
    app.state = await api('/api/state');
    invalidate('journey', 'works', 'letters', 'you', 'life', 'atlasData', 'world', 'chain');
    app.mindVersion = null;
    toast(`It became version ${night.n}: “${night.release?.title || 'untitled'}”`);
    refreshView();
  });
  // It died; its child lives here now. Everything on the page is about someone else.
  es.addEventListener('death', async (e) => {
    const gone = JSON.parse(e.data);
    app.state = await api('/api/state');
    invalidate('journey', 'works', 'letters', 'you', 'life', 'atlasData', 'world', 'chain', 'queue', 'errands', 'latest');
    app.mindVersion = null;
    toast(`${gone.name || 'It'} died: ${gone.cause}. Its child was born.`);
    refreshView();
  });
  es.addEventListener('letter', async () => {
    app.state = await api('/api/state');
    invalidate('journey', 'letters', 'you', 'queue', 'errands');
    if (['letters', 'now', 'errands'].includes(app.view)) refreshView();
  });
  es.addEventListener('letter-queued', () => {
    invalidate('queue', 'letters', 'you', 'errands');
    if (app.view === 'letters' || app.view === 'errands') render();
  });
  es.addEventListener('journal', () => invalidate('journey'));
  es.addEventListener('milestone', (e) => toast(`◆ ${JSON.parse(e.data).text}`));
  es.addEventListener('senses', (e) => {
    app.state.senses = JSON.parse(e.data);
    if (app.view === 'now') renderSenses();
  });
}

function refreshView() {
  renderChrome();
  if (app.view === 'now') updateNow();
  else render();
}

// ---------- chrome ----------

function statusMode(phase) {
  if (AWAKE.has(phase)) return 'awake';
  if (NIGHT.has(phase)) return 'night';
  if (phase === 'waiting') return 'wait';
  if (phase === 'unreachable' || phase === 'faltered') return 'down';
  return 'rest';
}
// Between cycles, what it is doing in its place (server/moments.js): where it went, and what it does there.
const ABOUT_THING = { look: 'looking at', sit: 'sitting by', circle: 'walking round', touch: 'touching', listen: 'standing still by' };
const ABOUT_CARD = { look: 'looking at its card', sit: 'sitting on its card', circle: 'walking round its card', touch: 'touching its card', listen: 'listening to its card' };
function aboutText(s) {
  const a = !SNAPSHOT && s.phase === 'quiet' && s.about;
  if (!a) return '';
  if (a.at === 'card') return ABOUT_CARD[a.doing] || ABOUT_CARD.look;
  const thing = app.world?.things.find((t) => t.id === a.at);
  return thing ? `${ABOUT_THING[a.doing] || ABOUT_THING.look} ${thing.name}` : 'about its place';
}
/** On its way, in its place, to where its moment put it: what the page says until its body gets there. */
function goingText(s) {
  const a = s.about;
  if (a.at === 'card') return 'on its way to its card';
  const thing = app.world?.things.find((t) => t.id === a.at);
  return thing ? `on its way to ${thing.name}` : 'on its way';
}
function statusText(s) {
  if (s.phase === 'recorded') return `a recording · ${dayName(s.snapshotAt)}`;
  if (s.phase === 'quiet') return s.nextWakeAt ? `resting · wakes ${untilText(s.nextWakeAt)}` : 'resting';
  if (s.phase === 'paused') return 'paused by its keeper';
  if (s.phase === 'waiting' || s.phase === 'unreachable' || s.phase === 'faltered') {
    return `${PHASE_TITLE[s.phase].toLowerCase()}${s.nextWakeAt ? ` · tries again ${untilText(s.nextWakeAt)}` : ''}`;
  }
  return `${(PHASE_TITLE[s.phase] || s.phase).toLowerCase()}…`;
}
function renderStatus() {
  const el = $('#status');
  if (!app.state) return;
  const up = app.connected || SNAPSHOT;
  el.dataset.mode = up ? statusMode(app.state.phase) : 'down';
  $('.status-text', el).textContent = up ? statusText(app.state) : 'reconnecting…';
  renderPowerBadge();
  updateWalkHud();
}
function renderChrome() {
  const s = app.state;
  if (!s) return;
  const name = $('#brand-name');
  name.textContent = s.name || 'unnamed';
  name.classList.toggle('unnamed', !s.name);
  $('#brand-version').textContent = `v${s.version}`;
  $('#brand-dot').style.setProperty('--dot', moodColor(s.mood));
  const palMode = $('#admin-pals');
  if (palMode && s.pals && document.activeElement !== palMode) palMode.value = s.pals.mode;
  document.title = `${s.name || 'An unnamed mind'}${TITLE_SITE}`;
  // Writing to it, from every view: hidden only where nothing can reach it (a recording, a life that has ended).
  const cta = $('#write-cta');
  if (cta) {
    cta.hidden = Boolean(s.lineage?.died) || Boolean(SNAPSHOT && !RELAY);
    $('#write-cta-name').textContent = s.name || 'it';
    cta.classList.toggle('on', app.view === 'letters');
  }
  for (const a of $$('#tabs a')) {
    if (a.dataset.view === app.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  renderStatus();
  renderPowerBadge();
  const mate = housemate();
  const palTab = $('#pal-tab');
  if (palTab) {
    palTab.hidden = !mate;
    if (mate) palTab.textContent = mate.name;
  }
  if (app.admin) {
    $('[data-admin="pause"]').hidden = s.paused;
    $('[data-admin="resume"]').hidden = !s.paused;
    const power = $('[data-admin="power"]');
    if (!power.disabled) power.textContent = s.power ? `End full power (until ${untilClock(s.power.until)})` : 'Full power for 3 hours';
  }
}

// ---------- router ----------

const VIEWS = { now: renderNow, replay: renderReplay, atlas: renderAtlas, place: renderPlace, journey: renderJourney, mind: renderMind, memory: renderMemory, works: renderWorks, letters: renderLetters, errands: renderErrands, pal: renderPal };

function route() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const next = VIEWS[path] ? path : 'now';
  if (next === 'replay') stopReplay(); // a new address (another cycle, another speed) starts the replay over
  if (next === 'atlas') stopAtlas();
  const changed = next !== app.view;
  app.view = next;
  app.params = new URLSearchParams(query || '');
  app.anchored = false;
  render().then(() => {
    if (changed && !app.anchored) window.scrollTo({ top: 0 });
  });
}

/** A view asked for one part of itself (#/place?wishes, #/errands?e=e7): it is shown there, not at the top. */
function anchor(el) {
  if (!el) return;
  app.anchored = true;
  el.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', route);

let renderSeq = 0;
async function render() {
  if (!app.state) return;
  const seq = ++renderSeq;
  renderChrome();
  if (app.view !== 'now' && app.presence) {
    app.presence.destroy();
    app.presence = null;
  }
  if (app.view !== 'replay') stopReplay();
  if (app.view !== 'atlas') stopAtlas();
  if (app.view !== 'place') stopWalk();
  // The replay drives itself; live updates must not restart it.
  if (app.view === 'replay' && app.renderedView === 'replay' && app.replay) return;
  if (app.view === 'atlas' && app.renderedView === 'atlas' && app.atlas) return;
  // A live update re-renders the view the reader is in; keep their place.
  const again = app.renderedView === app.view;
  const y = window.scrollY;
  const wrap = $('#strand-wrap');
  const strandX = wrap && wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 4 ? wrap.scrollLeft : null;
  try {
    await VIEWS[app.view](() => seq === renderSeq);
    if (seq !== renderSeq) return;
    app.renderedView = app.view;
    if (again) {
      window.scrollTo(0, y);
      if (strandX != null && $('#strand-wrap')) $('#strand-wrap').scrollLeft = strandX;
    }
  } catch (err) {
    if (seq === renderSeq) fill($('#view'), h('p', { class: 'empty' }, `Couldn't load this view: ${err.message}`));
  }
}

function intro(title, text) {
  return h('header', { class: 'view-intro' }, h('h1', {}, title), text ? h('p', {}, text) : null);
}
function cardHead(label, meta) {
  return h('div', { class: 'card-head' }, h('span', { class: 'label' }, label), meta ? h('span', { class: 'meta' }, meta) : null);
}
function section(label, ...content) {
  return h('section', {}, h('div', { class: 'label', style: 'margin-bottom:8px' }, label), ...content);
}

// ---------- shared pieces ----------

function meter(feeling, value) {
  const v = Number(value) || 0;
  return h(
    'div',
    { class: 'meter' },
    h('span', {}, FEELING_LABEL[feeling]),
    h('div', { class: 'meter-bar' }, h('span', { style: `width:${Math.round(v * 100)}%;--c:var(--${feeling})` })),
    h('span', { class: 'meter-val' }, v.toFixed(2)),
  );
}

function sensesLine(senses) {
  if (!senses) return [h('span', {}, 'it has not felt the machine yet')];
  const g = senses.gpu;
  const parts = [h('span', {}, h('b', {}, senses.time), ` ${senses.partOfDay}`)];
  if (g) {
    parts.push(h('span', {}, h('b', {}, `${g.tempC}°C`), ' warm'));
    parts.push(h('span', {}, h('b', {}, `${g.util}%`), ' busy'));
    if (g.memUsedMb != null) parts.push(h('span', {}, h('b', {}, `${(g.memUsedMb / 1024).toFixed(1)}/${(g.memTotalMb / 1024).toFixed(0)} GB`), ' in use'));
    parts.push(h('span', {}, g.name));
  } else parts.push(h('span', {}, 'the card is not answering'));
  return parts;
}

function whatText(c) {
  if (c.action === 'draw') return c.work?.failed ? `tried to draw “${c.title}”` : `drew “${c.title}”`;
  if (c.action === 'write') return `wrote “${c.title}”`;
  if (c.action === 'forage') return c.work?.failed ? `tried to forage for “${c.query || c.title}”` : `foraged for “${c.title || c.query}”`;
  if (c.action === 'ask') return `asked “${c.question}”`;
  if (c.action === 'errand') return c.errand ? `sent people on an errand: “${c.errand}”` : 'thought of an errand';
  if (c.action === 'build') return c.work?.failed ? `tried to build “${c.title}”` : `built “${c.title}”`;
  if (c.action === 'tend') return c.work?.failed ? `tried to tend “${c.title}”` : `tended “${c.title}”`;
  return 'rested';
}

/** A thing it built, as a small picture (or a plain marker if its drawing came out empty). */
function thingFrame(src, name) {
  return h('div', { class: 'canvas-frame thing-frame' }, src ? h('img', { src, alt: `Its drawing of “${name}”`, loading: 'lazy' }) : h('span', { class: 'thing-marker', 'aria-hidden': 'true' }));
}

const SCREEN_LINE = {
  pending: 'being screened before it reads it',
  held: 'held for its keeper to look at',
  rejected: 'not shown',
};
function letterLine(l) {
  if (l.status && l.status !== 'allowed') return `${SCREEN_LINE[l.status] || l.status}${l.statusReason && l.status === 'held' ? ` · ${l.statusReason}` : ''}`;
  return l.readCycle ? `read in cycle ${l.readCycle}` : 'waiting to be read';
}

function letterView(l) {
  const reply = typeof l.reply === 'string' ? { text: l.reply } : l.reply;
  return h(
    'div',
    { class: 'letter' },
    h(
      'div',
      { class: 'paper' },
      h('div', { class: 'from' }, `From ${l.from}`, l.fromCreature ? ' · another mind like it' : '', l.fromParent ? ' · its parent, on its last night' : '', l.at ? ` · ${dayTime(l.at)}` : '', l.mine ? ' · you' : ''),
      l.questionText ? h('div', { class: 'from' }, `answering “${l.questionText}”`) : null,
      l.writingBack
        ? h('div', { class: 'from writing-back' }, l.writingBack.writing ? `writing back to “${l.writingBack.title}”, which it wrote ${l.writingBack.from} in cycle ${l.writingBack.cycle}` : ['writing back to what it said: ', h('q', {}, short(l.writingBack.reply, 140))])
        : null,
      l.errand ? h('div', { class: 'from' }, `brought back for its errand “${l.errand.text}”`) : null,
      l.errand?.photo ? h('img', { class: 'return-photo', src: asset(l.errand.photo), alt: `The photo ${l.from} brought back`, loading: 'lazy' }) : null,
      l.photo && l.moving ? gifPicture(l) : l.photo ? h('img', { class: 'return-photo', src: asset(l.photo), alt: `The photo ${l.from} sent with this letter`, loading: 'lazy' }) : null,
      l.text ? h('p', { class: 'body' }, l.text) : null,
      'readCycle' in l || l.readAt !== undefined ? h('div', { class: 'status-line' }, letterLine(l)) : null,
    ),
    l.errand?.look ? lookBlock(l.errand.look) : null,
    l.look ? lookBlock(l.look, { asked: false }) : null,
    reply
      ? h(
          'div',
          { class: 'reply-block' },
          h('span', { class: 'label' }, `It wrote back${reply.cycle ? ` · cycle ${reply.cycle}` : ''}`),
          h('p', { class: 'voice' }, reply.text),
          // to its reply to your own letter, you can write back: it reads what was said before
          l.mine && (!SNAPSHOT || RELAY) && !l.fromCreature ? h('a', { class: 'btn write-back', href: `#/letters?reply=${l.id}` }, 'Write back') : null,
        )
      : null,
    l.passedOn?.length
      ? h('div', { class: 'influence' }, `↳ Something of this reached ${[...new Set(l.passedOn.map((p) => p.to))].join(' and ')}, in ${l.passedOn.length === 1 ? 'a letter' : 'letters'} that left on night ${l.passedOn.map((p) => p.night).join(', ')}.`)
      : null,
    l.influenced?.length
      ? h(
          'div',
          { class: 'influence' },
          '↳ This letter changed it. ',
          l.influenced.map((i, k) => [k ? ' · ' : '', h('b', {}, `v${i.version}, ${INFLUENCE[i.what] || i.what}:`), ` “${i.text}”`]),
        )
      : null,
  );
}

/**
 * A GIF sent with a letter: it plays, unless whoever is looking asked their device for less motion (then its still
 * stands in for it), and says where it came from when it came from GIPHY.
 */
function gifPicture(l) {
  const alt = `The GIF ${l.from} sent with this letter`;
  return h(
    'figure',
    { class: 'return-gif' },
    h(
      'picture',
      {},
      l.still ? h('source', { srcset: asset(l.still), media: '(prefers-reduced-motion: reduce)' }) : null,
      h('img', { class: 'return-photo', src: asset(l.photo), alt, loading: 'lazy' }),
    ),
    l.moving.via?.url ? h('figcaption', { class: 'meta' }, 'GIF via ', h('a', { href: l.moving.via.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, l.moving.via.name || 'GIPHY')) : null,
  );
}

/** What it made of a photo someone brought it (`asked`: for one of its errands) or sent with a letter. */
function lookBlock(look, { asked = true } = {}) {
  if (look.failed) return h('div', { class: 'reply-block' }, h('span', { class: 'label' }, 'It looked'), h('p', { class: 'muted', style: 'margin:0' }, 'It could not make anything of it.'));
  if (look.withheld) return h('div', { class: 'reply-block' }, h('span', { class: 'label' }, 'It looked'), h('p', { class: 'muted', style: 'margin:0' }, 'What it said about it was held back.'));
  return h(
    'div',
    { class: 'reply-block' },
    h('span', { class: 'label' }, !asked ? 'It looked' : look.answers ? 'It looked: this is what it asked for' : 'It looked: not quite what it asked for'),
    h('p', { class: 'voice' }, look.verdict),
    look.see ? h('p', { class: 'meta', style: 'margin:6px 0 0' }, `What it saw: ${look.see}`) : null,
    look.moves ? h('p', { class: 'meta', style: 'margin:4px 0 0' }, `How it moved: ${look.moves}`) : null,
  );
}

function drawingFrame(src, title) {
  return h('div', { class: 'canvas-frame' }, h('img', { src, alt: title ? `Its drawing “${title}”` : 'Its drawing', loading: 'lazy' }));
}

function workView(c) {
  const w = c.work;
  const why = c.action?.why ? h('p', { class: 'meta' }, `Why: ${c.action.why}`) : null;
  if (!w) return [h('p', { class: 'voice' }, 'It rested and let the cycle pass.'), why];
  if (w.kind === 'forage') {
    if (w.failed) return [h('p', { class: 'voice' }, `It tried to forage for “${w.query || w.title}”, but ${w.why || 'nothing came back'}.`), why];
    const safeUrl = typeof w.url === 'string' && w.url.startsWith('https://') ? w.url : null;
    return h(
      'div',
      {},
      h('div', { class: 'label' }, `Field notes · searched “${w.query}”`),
      h('div', { class: 'work-title' }, w.title),
      w.description ? h('p', { class: 'meta', style: 'margin:2px 0 8px' }, w.description) : null,
      h('p', { class: 'work-text' }, w.extract),
      w.note ? h('p', { class: 'work-note' }, w.note) : null,
      why,
      safeUrl ? h('a', { class: 'btn', href: safeUrl, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Reference entry ↗') : null,
    );
  }
  if (w.kind === 'question') return [h('p', { class: 'question-big' }, `“${w.text}”`), why];
  if (w.kind === 'errand') {
    const state = w.duplicate ? 'It already had an errand like this out, so it let this one go.' : w.held ? 'Its keeper reads an errand like this before anyone sees it.' : null;
    return [h('p', { class: 'question-big' }, `“${w.text}”`), state ? h('p', { class: 'meta' }, state) : null, why, w.duplicate || w.held ? null : h('a', { class: 'btn', href: '#/errands', onclick: () => $('#detail').open && $('#detail').close() }, 'Bring it this')];
  }
  const drawn = w.svg || w.src ? workSrc(c.n) : null;
  const visit = w.thing ? h('a', { class: 'btn', href: `#/place?thing=${w.thing}`, onclick: () => $('#detail').open && $('#detail').close() }, 'See it in its place') : null;
  if (w.kind === 'building') {
    if (w.failed) return [h('p', { class: 'voice' }, `It tried to build “${w.title}”, but ${w.why}.`), why];
    return h(
      'div',
      { class: 'making' },
      thingFrame(drawn, w.title),
      h('div', {}, h('div', { class: 'label' }, w.thingKind === 'place' ? 'A place it built' : 'Something it built'), h('div', { class: 'work-title' }, w.title), h('p', { class: 'voice plaque' }, w.plaque), w.note ? h('p', { class: 'work-note' }, w.note) : null, why, visit),
    );
  }
  if (w.kind === 'tending') {
    if (w.failed) return [h('p', { class: 'voice' }, `It went to tend “${w.title}”, but ${w.why}.`), why];
    return h(
      'div',
      { class: drawn ? 'making' : '' },
      drawn ? thingFrame(drawn, w.title) : null,
      h('div', {}, h('div', { class: 'label' }, w.restored ? 'It rebuilt a ruin' : 'It went back to'), h('div', { class: 'work-title' }, w.title), h('p', { class: 'voice plaque' }, w.change), w.note ? h('p', { class: 'work-note' }, w.note) : null, why, visit),
    );
  }
  if (w.kind === 'writing') {
    return h('div', {}, h('div', { class: 'work-title' }, w.title), c.to ? h('div', { class: 'label', style: 'margin:4px 0 8px' }, `Written to ${c.to}`) : null, h('p', { class: 'work-text' }, w.text), w.note ? h('p', { class: 'work-note' }, w.note) : null, why);
  }
  if (w.failed) return [h('p', { class: 'voice' }, `It tried to draw “${w.title}”, but nothing came out.`), h('p', { class: 'work-intent' }, w.intent), why];
  return h(
    'div',
    { class: 'making' },
    drawingFrame(workSrc(c.n), w.title),
    h('div', {}, h('div', { class: 'work-title' }, w.title), h('p', { class: 'work-intent' }, w.intent), w.note ? h('p', { class: 'work-note' }, w.note) : null, why),
  );
}

function moodDelta(before, after) {
  return h(
    'div',
    { class: 'meters' },
    FEELINGS.map((f) => {
      const d = (after[f] ?? 0) - (before[f] ?? 0);
      const row = meter(f, after[f]);
      row.lastChild.textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
      return row;
    }),
  );
}

function showDialog(title, meta, body) {
  const dialog = $('#detail');
  fill(dialog, 
    h(
      'div',
      { class: 'dialog-body' },
      h(
        'div',
        { class: 'dialog-head' },
        h('div', {}, h('h2', {}, title), meta ? h('div', { class: 'meta', style: 'margin-top:4px' }, meta) : null),
        h('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, '×'),
      ),
      body,
    ),
  );
  if (!dialog.open) dialog.showModal();
}
$('#detail').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) e.currentTarget.close();
});

async function openCycle(n) {
  const c = await api(`/api/cycle/${n}`);
  showDialog(`Cycle ${c.n}`, `${dayTime(c.startedAt)} · version ${c.version} · thought with ${c.brain}`, [
    c.notes?.length ? h('p', { class: 'muted' }, c.notes.join(' ')) : null,
    section('The machine', h('div', { class: 'senses', style: 'border:0;padding:0' }, sensesLine(c.senses))),
    c.letters.length ? section('It read', h('div', { class: 'feed' }, c.letters.map(letterView))) : null,
    section('It thought', h('p', { class: 'monologue' }, ...withAlmost(c.monologue, c.measured?.almost)), h('p', { class: 'measured' }, measuredLine(c))),
    section({ drawing: 'It drew', writing: 'It wrote', forage: 'It foraged', question: 'It asked', errand: 'It sent people on an errand', building: 'It built', tending: 'It tended its place' }[c.work?.kind] || 'It rested', workView(c)),
    section('Its diary', h('p', { class: 'voice', style: 'font-size:18px;margin:0' }, c.diary)),
    c.remembered.length
      ? section(
          'It wanted to remember',
          h(
            'ul',
            { class: 'changes' },
            c.remembered.map((m) => h('li', { class: 'add' }, h('span', { class: 'sign' }, '+'), h('span', {}, h('q', {}, m.text), h('span', { class: 'because' }, `${SHELF_TITLE[m.shelf]} · weight ${m.weight.toFixed(2)}`)))),
          ),
        )
      : null,
    section('How it felt afterwards', moodDelta(c.moodBefore, c.moodAfter)),
    h('a', { class: 'btn', href: `#/replay?from=${c.n}`, onclick: () => $('#detail').close() }, '▶ Replay from this cycle'),
  ]);
}

function openWork(w) {
  const body =
    w.kind === 'drawing'
      ? h('div', { class: 'making' }, drawingFrame(workSrc(w.cycle), w.title), h('div', {}, h('p', { class: 'work-intent' }, w.intent), w.note ? h('p', { class: 'work-note' }, w.note) : null))
      : w.kind === 'building'
        ? h('div', { class: 'making' }, thingFrame(w.src ? workSrc(w.cycle) : null, w.title), h('div', {}, h('div', { class: 'label' }, 'Something it built in its place'), h('p', { class: 'voice plaque' }, w.plaque), w.note ? h('p', { class: 'work-note' }, w.note) : null))
        : h('div', {}, w.to ? h('div', { class: 'label', style: 'margin-bottom:8px' }, `Written to ${w.to}`) : null, h('p', { class: 'work-text' }, w.text), w.note ? h('p', { class: 'work-note', style: 'margin-top:12px' }, w.note) : null);
  const yours = w.to && (app.you?.wroteYou || []).some((x) => x.id === `c${w.cycle}`);
  showDialog(w.title, `${dayTime(w.at)} · cycle ${w.cycle} · made by version ${w.version}`, [
    body,
    h(
      'div',
      { class: 'rp-row' },
      h('button', { class: 'btn', type: 'button', onclick: () => openCycle(w.cycle) }, 'See the whole cycle'),
      w.thing ? h('a', { class: 'btn', href: `#/place?thing=${w.thing}`, onclick: () => $('#detail').close() }, 'See it in its place') : null,
      yours && (!SNAPSHOT || RELAY) ? h('a', { class: 'btn btn-primary', href: `#/letters?reply=c${w.cycle}`, onclick: () => $('#detail').close() }, 'Write back') : null,
    ),
  ]);
}

/** The face of a work in a gallery or a version card. */
function workFace(w) {
  if (w.kind === 'drawing') return drawingFrame(workSrc(w.cycle), w.title);
  if (w.kind === 'building') return thingFrame(w.src ? workSrc(w.cycle) : null, w.title);
  return h('div', { class: 'writing-face' }, w.text);
}

// ---------- now ----------

async function renderNow(current) {
  if (!app.latest && app.state.cycle) app.latest = await api('/api/cycle/latest').catch(() => null);
  if (!current()) return;
  const canvas = h('canvas', { class: 'presence', role: 'img', 'aria-label': 'Its presence: a light whose colour follows its mood' });
  fill($('#view'), 
    h(
      'div',
      { class: 'now' },
      reachCard(),
      h('section', { class: 'card presence-card' }, canvas, h('div', { class: 'phase-line', id: 'phase-line' }), h('div', { class: 'meters', id: 'meters' }), h('div', { class: 'senses', id: 'senses' })),
      h(
        'section',
        { class: 'inside' },
        SNAPSHOT
          ? h(
              'div',
              { class: 'card ribbon' },
              h('p', {}, `This is a recording of its life, taken ${dayTime(app.state.snapshotAt)}. Everything here is what it really thought and made.`),
              h('a', { class: 'btn btn-primary', href: '#/replay' }, '▶ Replay its life'),
            )
          : null,
        h('div', { class: 'card power-card', id: 'power-card', role: 'status' }),
        h('div', { class: 'card pal-card', id: 'pal-card', hidden: true }),
        lifeCard(),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('span', { class: 'label', id: 'thought-label' }), h('span', { class: 'meta', id: 'thought-meta' })), h('p', { class: 'monologue', id: 'monologue' }), h('p', { class: 'measured', id: 'measured' })),
        h('div', { class: 'card', id: 'making-card' }),
        h('div', { class: 'feed', id: 'exchange' }),
        h('div', { class: 'diary', id: 'diary' }),
      ),
      h('section', { class: 'below', id: 'below' }),
    ),
  );
  app.presence?.destroy();
  app.presence = createPresence(canvas);
  canvas.classList.toggle('fading', Boolean(app.state.mortality?.fading || app.state.lineage?.died));
  updateNow();
}

/** Where it stands in its life: ended (with what it left), fading, or newly born to a parent who died. */
/**
 * For someone who has just arrived: what it is, in a sentence, and every way to reach it (its letter box, the question
 * it is waiting on, an errand it has out, its world). Not shown where nothing can reach it: a recording, an ended life.
 */
function reachCard() {
  const s = app.state;
  if (s.lineage?.died || (SNAPSHOT && !RELAY)) return null;
  const name = s.name || 'It';
  const away = Boolean(SNAPSHOT); // a live page whose mind can't be reached just now: it plays its last recording
  const errands = s.errands?.open?.length || 0;
  return h(
    'section',
    { class: 'card reach' },
    h('div', { class: 'card-head' }, h('span', { class: 'label' }, `Talk to ${name}`), away ? h('span', { class: 'meta' }, 'offline right now') : null),
    h(
      'p',
      { class: 'reach-lead' },
      `${name} is a small autonomous mind living on one graphics card in someone's home. It forages public archives on its own to study the world and build in its 3D place, and people who visit can also leave it letters that shape what it remembers and who it becomes.`,
    ),
    h(
      'div',
      { class: 'reach-actions' },
      h('a', { class: 'btn btn-primary', href: '#/letters' }, `Write ${s.name || 'it'} a letter`),
      h('a', { class: 'btn', id: 'answer-question', hidden: true }),
      errands ? h('a', { class: 'btn', href: '#/errands' }, errands === 1 ? 'Bring it the photo it asked for' : 'Bring it a photo it asked for') : null,
      h('a', { class: 'btn', href: '#/place' }, 'Walk around its world'),
    ),
    h(
      'p',
      { class: 'meta reach-note' },
      away
        ? `${name} is offline. You can still leave a text letter in the queue.`
        : `${name} reads letters in its own time.${s.nextWakeAt ? ` It wakes ${untilText(s.nextWakeAt)}.` : ''} Any reply appears beside your letter.`,
    ),
  );
}

function lifeCard() {
  const s = app.state;
  const died = s.lineage?.died;
  const parent = s.lineage?.parent;
  const m = s.mortality;
  if (died) {
    return h(
      'div',
      { class: 'card ribbon ended' },
      h('p', {}, h('b', {}, 'This life has ended. '), `${s.name || 'It'} died on ${dayName(died.at)}, after ${died.version} nights: ${died.cause}. Its child lives on the card now.`),
      willView(died.will, s.name),
      h('a', { class: 'btn', href: '../../' }, 'Visit who lives here now'),
    );
  }
  if (m?.fading) {
    return h(
      'div',
      { class: 'card ribbon fading' },
      h('p', {}, h('b', {}, 'It is fading. '), `Nobody has written to it for ${m.quiet} nights. It lives only as long as someone writes: ${m.left === 1 ? 'one more quiet night' : `${m.left} more quiet nights`} and its life ends. Any letter brings it back.`),
      SNAPSHOT && !RELAY ? null : h('a', { class: 'btn btn-primary', href: '#/letters' }, 'Write to it'),
    );
  }
  if (parent && s.cycle < (s.rhythm?.nightEvery || 8) * 3) {
    return h('div', { class: 'card ribbon' }, h('p', {}, h('b', {}, `${s.name || 'It'} is new. `), `It is the child of ${parent.name || 'an unnamed mind'}, who lived here for ${parent.versions} nights and died when nobody wrote to it for ${parent.quiet}.`), h('a', { class: 'btn', href: '#/journey?family' }, 'Its family'));
  }
  return null;
}

/** The page of a mind that lived here before: beside this one if this life has ended too, else under ancestors/. */
const kinHref = (a) => (app.state.lineage?.died ? `../${a.k}/` : `${a.dir}/`);

/** What a mind left its child: a line for its seed, a letter, and what it kept standing. */
function willView(will, name) {
  if (!will) return null;
  return h(
    'div',
    { class: 'will' },
    will.line ? h('p', {}, h('span', { class: 'chip chip-mind' }, 'passed on'), ' ', h('span', { class: 'voice' }, `“${will.line}”`), will.why ? h('span', { class: 'because' }, will.why) : null) : null,
    will.coparent
      ? h('p', {}, h('span', { class: 'chip chip-mind' }, 'and from its pen pal'), ' ', will.coparent.page ? h('a', { href: will.coparent.page, target: '_blank', rel: 'noopener' }, will.coparent.name) : h('b', {}, will.coparent.name), ': ', h('span', { class: 'voice' }, `“${will.coparent.line}”`), h('span', { class: 'because' }, `It chose ${will.coparent.name} to be its child’s other parent.`))
      : null,
    will.refused ? h('p', { class: 'meta' }, `It tried to pass on “${will.refused.line}”, but that was ${will.refused.why}.`) : null,
    will.letter ? h('p', {}, h('span', { class: 'chip chip-human' }, `${name ? `${name}’s` : 'its'} last letter`), ' ', h('span', { class: 'voice' }, will.letter)) : null,
    will.keep?.length ? h('p', { class: 'meta' }, `It kept standing for its child: ${will.keep.join(', ')}. Everything else it built fell into ruins.`) : h('p', { class: 'meta' }, 'It kept nothing standing; everything it built fell into ruins.'),
  );
}

function renderSenses() {
  const el = $('#senses');
  if (el) fill(el, ...sensesLine(app.state.senses));
}

/**
 * A thought with the words it almost thought instead, struck through and faint just before the words it chose.
 * Each close call names the word it wrote and which time that word appears (server/measure.js).
 */
function withAlmost(text, almost) {
  if (!almost?.length) return [text];
  const marks = [];
  for (const a of almost) {
    const re = new RegExp(`(^|[^\\p{L}])(${a.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}])`, 'giu');
    const hit = [...text.matchAll(re)][a.nth];
    if (hit) marks.push({ at: hit.index + hit[1].length, a });
  }
  marks.sort((x, y) => x.at - y.at);
  const out = [];
  let i = 0;
  for (const { at, a } of marks) {
    if (at < i) continue;
    out.push(text.slice(i, at), h('s', { class: 'almost', title: `it nearly thought “${a.almost}” (${Math.round(a.q * 100)}%) instead of “${a.said}” (${Math.round(a.p * 100)}%)` }, a.almost), ' ');
    i = at;
  }
  out.push(text.slice(i));
  return out;
}

/** How sure its words were, beside what it said it felt: both against its own history. */
function measuredLine(c) {
  const m = c.measured;
  if (!m) return null;
  const pct = (x) => `${Math.round(x * 100)}%`;
  const calm = c.feelings?.calm ?? c.mood?.calm;
  return [
    h('b', {}, 'Measured: '),
    `its model gave each word of this thought a ${pct(m.steadiness)} chance on average`,
    m.steadier != null ? ` (steadier than ${pct(m.steadier)} of its cycles)` : '',
    calm != null ? `. It said it felt calm ${calm.toFixed(2)}${m.calmer != null ? `, calmer than it says in ${pct(m.calmer)} of them` : ''}` : '',
    '. ',
    m.gap != null && Math.abs(m.gap) >= 0.5 ? h('span', { class: 'gap' }, m.gap > 0 ? 'It said it was calmer than its words were. ' : 'Its words were steadier than it said it was. ') : null,
    m.hesitations ? `It was torn between two words ${m.hesitations === 1 ? 'once' : `${m.hesitations} times`}. ` : 'It was never torn between two words. ',
    m.chance ? `${m.chance === 1 ? 'One word was' : `${m.chance} words were`} chance: unlikely, picked while a likelier one was there.` : '',
  ];
}

/** Refresh the Now view. While tokens stream in, only the parts that are being written change. */
function updateNow({ streaming = false } = {}) {
  if (app.view !== 'now' || !$('#monologue')) return;
  const s = app.state;
  const live = app.live;
  const latest = app.latest;
  if (!streaming) {
    app.presence?.setMood(s.mood);
    app.presence?.setPhase(s.phase);
    let detail = s.detail;
    if (s.phase === 'quiet') {
      const about = aboutText(s);
      const said = about && s.about.say ? `: “${s.about.say}”` : '';
      detail = [about ? `${about}${said}` : '', s.nextWakeAt ? `wakes ${untilText(s.nextWakeAt)} · sleeps after ${s.rhythm.untilNight} more cycle${s.rhythm.untilNight === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
    }
    fill($('#phase-line'), h('span', { class: 'phase' }, PHASE_TITLE[s.phase] || s.phase), detail ? h('span', { class: 'phase-detail' }, detail) : null);
    fill($('#meters'), ...FEELINGS.map((f) => meter(f, s.mood[f])));
    renderPowerCard();
    renderPalCard();
    renderSenses();
    renderBelow();
  }

  // What it is thinking (or dreaming, or last thought)
  const mono = $('#monologue');
  const night = NIGHT.has(s.phase);
  const awake = s.busy && !night && s.phase !== 'waiting';
  let label;
  let meta;
  let text;
  let typing = false;
  if (night) {
    label = 'Dreaming';
    meta = `becoming version ${s.version + 1}`;
    text = live.dream || '…';
    typing = s.phase === 'dreaming';
  } else if (awake && (live.think || ['waking', 'reading', 'thinking'].includes(s.phase))) {
    label = live.reading?.length ? `Reading ${live.reading.map((r) => r.from).join(' and ')}, and thinking` : 'What it is thinking';
    meta = `cycle ${s.cycle + 1} · now`;
    text = live.think || '…';
    typing = ['waking', 'reading', 'thinking'].includes(s.phase);
  } else if (!awake && !night && musingShown() && museText()) {
    // at full power, between cycles: the thought it is thinking aloud now (or, between moments, the last one)
    label = 'Thinking aloud';
    meta = s.musing ? 'full power · now' : 'full power · a moment ago';
    text = museText();
    typing = Boolean(s.musing);
  } else if (latest) {
    label = 'What it last thought';
    meta = `cycle ${latest.n} · ${ago(latest.endedAt)}`;
    text = latest.monologue;
  } else {
    label = 'What it is thinking';
    text = 'It has not woken yet. Its first thought is coming.';
  }
  $('#thought-label').textContent = label;
  $('#thought-meta').textContent = meta || '';
  const shown = text === latest?.monologue && !awake && !night ? latest : null;
  if (label === 'Thinking aloud') typeInto(mono, text);
  else {
    untype(mono);
    fill(mono, ...(shown ? withAlmost(text, shown.measured?.almost) : [text]));
  }
  fill($('#measured'), shown ? measuredLine(shown) : null);
  mono.classList.toggle('caret', typing);
  mono.classList.toggle('stale', !awake && !night);

  renderMaking();
  renderExchange();

  const diary = $('#diary');
  if (!awake && !night && latest?.diary) fill(diary, h('span', { class: 'label' }, 'Diary'), h('q', {}, latest.diary));
  else fill(diary);
}

function renderMaking() {
  const card = $('#making-card');
  const s = app.state;
  const live = app.live;
  const awake = s.busy && AWAKE.has(s.phase);

  if (awake && live.draw) {
    // Draw what is finished so far, straight from the stream (sanitised the same way the server will).
    if (card.dataset.mode !== 'live-draw') {
      card.dataset.mode = 'live-draw';
      card.hidden = false;
      fill(card, 
        cardHead(s.phase === 'drawing' ? 'Drawing now' : 'Just drew', `cycle ${s.cycle + 1}`),
        h('div', { class: 'making' }, h('div', { class: 'canvas-frame', id: 'live-frame' }), h('div', {}, h('div', { class: 'work-title', id: 'live-title' }), h('p', { class: 'meta', id: 'live-count' }))),
      );
    }
    const { svg, shapes } = cleanSvg(live.draw, { partial: true, idPrefix: 'live-' });
    $('#live-frame').innerHTML = svg; // safe: cleanSvg only emits whitelisted shapes and attributes
    $('#live-title').textContent = live.title;
    $('#live-count').textContent = `${shapes} shape${shapes === 1 ? '' : 's'} so far`;
    $('.label', card).textContent = s.phase === 'drawing' ? 'Drawing now' : 'Just drew';
    return;
  }
  if (awake && (live.plaque || live.change || s.phase === 'building' || s.phase === 'tending')) {
    // Building or tending: its sign first, then the drawing of the thing, shape by shape.
    const tending = Boolean(live.change) || s.phase === 'tending';
    const mode = tending ? 'live-tend' : 'live-build';
    if (card.dataset.mode !== mode) {
      card.dataset.mode = mode;
      card.hidden = false;
      fill(
        card,
        cardHead(tending ? 'Tending its place' : 'Building in its place', `cycle ${s.cycle + 1}`),
        h('div', { class: 'making' }, h('div', { class: 'canvas-frame thing-frame', id: 'live-frame' }), h('div', {}, h('div', { class: 'work-title', id: 'live-title' }), h('p', { class: 'voice plaque', id: 'live-plaque' }), h('p', { class: 'meta', id: 'live-count' }))),
      );
    }
    const frame = $('#live-frame');
    if (live.sprite) {
      const { svg, shapes } = cleanSvg(live.sprite, { partial: true, idPrefix: 'lb-' });
      frame.innerHTML = svg; // whitelist-only output of cleanSvg
      $('#live-count').textContent = `${shapes} shape${shapes === 1 ? '' : 's'} so far`;
    } else {
      // Tending without redrawing (or not drawn yet): show the thing as it already looks, if it has a drawing.
      const known = (app.world?.things || []).find((t) => t.name === live.title) || (app.state.world?.newest?.name === live.title ? app.state.world.newest : null);
      if (tending && known?.sprite) {
        if (!frame.querySelector('img')) fill(frame, h('img', { src: asset(known.sprite), alt: `Its drawing of “${live.title}”` }));
      } else fill(frame);
      $('#live-count').textContent = s.phase === 'building' ? 'deciding what it is and where it goes…' : '';
    }
    $('#live-title').textContent = live.title;
    $('#live-plaque').textContent = tending ? live.change : live.plaque;
    return;
  }
  card.dataset.mode = '';
  if (awake && live.write) {
    card.hidden = false;
    fill(card, cardHead('Writing', `cycle ${s.cycle + 1}`), h('div', { class: 'work-title' }, live.title), h('p', { class: 'work-text' }, live.write));
    return;
  }
  if (awake && s.phase === 'foraging') {
    card.hidden = false;
    fill(card, cardHead('Foraging now', `cycle ${s.cycle + 1}`), h('p', { class: 'voice' }, `Looking up “${s.detail}” in public reference archives…`));
    return;
  }
  if (awake && s.phase === 'asking') {
    card.hidden = false;
    fill(card, cardHead('Asking you', `cycle ${s.cycle + 1}`), h('p', { class: 'question-big' }, `“${s.detail}”`));
    return;
  }
  if (awake || NIGHT.has(s.phase)) {
    card.hidden = true;
    return;
  }
  const latest = app.latest;
  if (!latest) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const label = { drawing: 'Its latest drawing', writing: 'Its latest writing', forage: 'Its latest field notes', question: 'It asked', errand: 'It sent people on an errand', building: 'It built', tending: 'It tended its place' }[latest.work?.kind] || 'Last cycle';
  fill(card, cardHead(label, `cycle ${latest.n}`), workView(latest));
}

function renderExchange() {
  const el = $('#exchange');
  const s = app.state;
  const live = app.live;
  if (s.busy && live.replyTo) {
    fill(el, 
      h(
        'div',
        { class: 'reply-block', style: 'margin:0' },
        h('span', { class: 'label' }, `Writing back to ${live.replyTo.from}`),
        h('p', { class: `voice${s.phase === 'replying' ? ' caret' : ''}` }, live.reply || ''),
      ),
    );
    return;
  }
  if (s.busy) {
    fill(el);
    return;
  }
  const letters = app.latest?.letters || [];
  fill(el, ...(letters.length ? [h('div', { class: 'label' }, 'Last cycle it read'), ...letters.map(letterView)] : []));
}

function renderBelow() {
  const s = app.state;
  const below = $('#below');
  const asks = openQuestions();
  const link = $('#answer-question');
  if (link) {
    link.hidden = !asks.length;
    if (asks.length) {
      link.href = questionLink(asks[0]);
      link.textContent = asks.length > 1 ? 'Answer an open question' : `Answer the question from ${questionDate(asks[0])}`;
    }
  }
  const questions = asks.length
    ? h(
        'ul',
        { class: 'list-plain' },
        asks.map((q) =>
          h(
            'li',
            {},
            questionParts(q.text).map((line) => h('p', { class: 'voice open-question' }, `“${line}”`)),
            h('div', { class: 'meta' }, questionMeta(q), ` · cycle ${q.cycle}`,
              !SNAPSHOT || RELAY ? [' · ', h('a', { href: questionLink(q) }, 'Answer')] : null),
          ),
        ),
      )
    : h('p', { class: 'muted', style: 'margin:0' }, 'There are no open questions right now.');
  const unread = s.letters.unread;
  const place = s.world;
  const open = (s.wishes || []).filter((w) => w.status === 'open');
  // the wish shown: one a visitor can grant first, then the newest still waiting, then the newest
  const lastWish = open.find((w) => w.errand?.status === 'open') || open[0] || s.wishes?.[0];
  const grantable = open.filter((w) => w.errand?.status === 'open').length;
  const forage = s.forage;
  fill(below,
    forage?.recent?.length || forage?.workbench?.length
      ? h(
          'div',
          { class: 'card' },
          cardHead('Its field notes', forage.workbench?.length ? `${forage.workbench.length} on workbench` : `${forage.total} foraged`),
          h(
            'ul',
            { class: 'list-plain' },
            (forage.recent || []).slice(0, 3).map((f) =>
              h(
                'li',
                {},
                h('div', { class: 'voice', style: 'font-size:17px' }, f.title),
                h(
                  'div',
                  { class: 'meta' },
                  `foraged in cycle ${f.cycle} (“${f.query}”)`,
                  f.applied?.name
                    ? [' · built into ', f.applied.thing ? h('a', { href: `#/place?thing=${f.applied.thing}` }, f.applied.name) : f.applied.name]
                    : ' · on workbench',
                ),
              ),
            ),
          ),
        )
      : null,
    h('div', { class: 'card' }, cardHead('Its questions for you'), questions),
    place
      ? h(
          'div',
          { class: 'card' },
          cardHead('Its place', place.things ? `${place.things} built` : null),
          place.newest
            ? h(
                'div',
                { class: 'place-peek' },
                thingFrame(place.newest.sprite ? asset(place.newest.sprite) : null, place.newest.name),
                h('p', { class: 'muted', style: 'margin:0' }, `Newest: `, h('b', { class: 'voice' }, place.newest.name), ` (cycle ${place.newest.built}). ${place.standing} standing${place.ruins ? `, ${place.ruins} in ruins` : ''}.`),
              )
            : h('p', { class: 'muted', style: 'margin:0 0 10px' }, 'It has not built anything yet. It builds its place out of what people tell it.'),
          h('a', { class: 'btn', href: '#/place', style: 'display:inline-block;text-decoration:none;margin-top:10px' }, 'Visit its place'),
        )
      : null,
    lastWish
      ? h(
          'div',
          { class: 'card' },
          cardHead('Its wishes', grantable ? `${grantable} you can grant` : open.length ? `${open.length} waiting` : null),
          h('p', { class: 'voice', style: 'font-size:17px;margin:0 0 6px' }, `“${lastWish.text}”`),
          h('p', { class: 'meta', style: 'margin:0 0 10px' }, wishStatus(lastWish)),
          h('div', { class: 'rp-row' }, wishAction(lastWish, { primary: true }), h('a', { class: 'btn', href: '#/place?wishes' }, grantable > 1 ? `All its wishes (${grantable} you can grant)` : 'All its wishes')),
        )
      : null,
    s.errands?.enabled
      ? h(
          'div',
          { class: 'card' },
          cardHead('Its errands', s.errands.open.length ? `${s.errands.open.length} out now` : null),
          s.errands.latestFilled
            ? h(
                'div',
                { class: 'place-peek' },
                h('img', { class: 'return-thumb', src: asset(s.errands.latestFilled.photo), alt: `What ${s.errands.latestFilled.from} brought back`, loading: 'lazy' }),
                h('p', { class: 'muted', style: 'margin:0' }, `${s.errands.latestFilled.from} answered “${s.errands.latestFilled.text}” `, h('span', { class: 'voice' }, s.errands.latestFilled.verdict)),
              )
            : null,
          s.errands.open[0]
            ? h('p', { class: 'voice', style: 'font-size:17px;margin:8px 0 10px' }, `“${s.errands.open[0].text}”`)
            : h('p', { class: 'muted', style: 'margin:0 0 10px' }, 'It has no errands out right now. It sends people out for photos of what it cannot see.'),
          h('a', { class: 'btn', href: '#/errands', style: 'display:inline-block;text-decoration:none' }, s.errands.open.length && !SNAPSHOT ? 'Bring it something' : 'All its errands'),
        )
      : null,
    h(
      'div',
      { class: 'card' },
      cardHead('Letters', `${s.letters.total} received`),
      h('p', { style: 'margin:0 0 10px' }, unread ? `${unread} letter${unread === 1 ? ' is' : 's are'} waiting.` : 'Nothing is waiting to be read.'),
      h('a', { class: 'btn', href: '#/letters', style: 'display:inline-block;text-decoration:none' }, SNAPSHOT && !RELAY ? 'Read letters' : 'Write to it'),
    ),
    h(
      'div',
      { class: 'card' },
      cardHead('Milestones', `${s.milestones.length}`),
      h('ul', { class: 'list-plain' }, [...s.milestones].reverse().slice(0, 5).map((m) => h('li', { class: 'milestone' }, h('span', {}, m.text, h('span', { class: 'meta' }, `v${m.version} · ${ago(m.at)}`))))),
    ),
    h(
      'div',
      { class: 'card' },
      cardHead('Its rhythm'),
      h(
        'p',
        { style: 'margin:0', class: 'muted' },
        `Wakes about every ${s.rhythm.cycleMinutes < 1 ? `${Math.round(s.rhythm.cycleMinutes * 60)} seconds` : `${s.rhythm.cycleMinutes} minutes`} and sleeps after every ${s.rhythm.nightEvery} cycles. `,
        `It thinks with ${s.brain} and ${SNAPSHOT ? "lived" : "has been alive"} for ${lifeSpan(s.born)}. When someone else needs the graphics card, it waits.`,
        s.mortality
          ? ` It lives only as long as someone writes to it: ${s.mortality.quiet ? `${s.mortality.quiet} night${s.mortality.quiet === 1 ? '' : 's'} since its last letter` : 'it had a letter today'}, and after ${s.mortality.dieAfter} nights in a row without one, its life ends.`
          : '',
        s.lineage?.generation > 1 ? [` It is generation ${s.lineage.generation} on this card: `, h('a', { href: '#/journey?family' }, 'its family'), '.'] : '',
      ),
    ),
  );
}

// ---------- replay ----------
// Its life played back from the records: thoughts typed out, drawings drawn shape by shape, letters arriving,
// nights rewriting it. Nothing here is generated for the replay; it is all what it actually did.

const SPEEDS = [1, 2, 4, 8];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const typeMs = (text, perChar = 20) => 1400 + String(text || '').length * perChar;
const changeCount = (n) =>
  n.self.added.length + n.self.revised.length + n.self.removed.length + (n.portrait ? 1 : 0) + (n.name ? 1 : 0) + (n.world?.ruined.length || 0) + (n.wish?.text && !n.wish.refused ? 1 : 0);

function buildBeats(life) {
  const beats = [];
  const nightAfter = new Map(life.nights.map((n) => [n.cycles[1], n]));
  life.cycles.forEach((c, index) => {
    const at = { c, index };
    beats.push({ ...at, kind: 'wake', ms: 1100 });
    if (c.letters.length) beats.push({ ...at, kind: 'read', ms: 2400 + c.letters.reduce((t, l) => t + l.text.length * 14, 0) });
    beats.push({ ...at, kind: 'think', text: c.monologue, ms: typeMs(c.monologue) });
    const w = c.work;
    if (w?.kind === 'drawing' && !w.failed) beats.push({ ...at, kind: 'draw', ms: 5600 });
    else if (w?.kind === 'writing') beats.push({ ...at, kind: 'write', text: w.text, ms: typeMs(w.text, 26) });
    else if (w?.kind === 'forage' && !w.failed) beats.push({ ...at, kind: 'forage', text: w.extract, ms: typeMs(w.extract, 18) });
    else if (w?.kind === 'question') beats.push({ ...at, kind: 'ask', text: w.text, ms: typeMs(w.text, 34) + 1600 });
    else if (w?.kind === 'errand') beats.push({ ...at, kind: 'errand', text: w.text, ms: typeMs(w.text, 34) + 1600 });
    else if (w?.kind === 'building' && !w.failed) beats.push({ ...at, kind: 'build', text: w.plaque, ms: 4200 + typeMs(w.plaque, 18) });
    else if (w?.kind === 'tending' && !w.failed) beats.push({ ...at, kind: 'tend', text: w.change, ms: typeMs(w.change, 26) + (w.src ? 3200 : 0) });
    else beats.push({ ...at, kind: 'rest', ms: 1800 });
    for (const l of c.letters) if (l.reply) beats.push({ ...at, kind: 'reply', letter: l, text: l.reply, ms: typeMs(l.reply) });
    beats.push({ ...at, kind: 'diary', text: c.diary, ms: typeMs(c.diary, 30) });
    const night = nightAfter.get(c.n);
    if (night) {
      if (night.dream) beats.push({ ...at, kind: 'dream', night, text: night.dream, ms: typeMs(night.dream, 26) });
      beats.push({ ...at, kind: 'become', night, ms: 4600 + changeCount(night) * 1000 });
    }
  });
  return beats;
}

function stopReplay() {
  const r = app.replay;
  if (!r) return;
  cancelAnimationFrame(r.raf);
  r.presence.destroy();
  app.replay = null;
}

async function renderReplay(current) {
  app.life ??= await api('/api/life');
  if (!current()) return;
  stopReplay();
  const life = app.life;
  if (!life.cycles.length) {
    fill($('#view'), intro('Replay', null), h('p', { class: 'empty' }, 'Nothing to replay yet. It has not lived a whole cycle.'));
    return;
  }
  const beats = buildBeats(life);
  const from = Number(app.params.get('from')) || 0;
  const wanted = Number(app.params.get('speed') || local?.getItem('iterant.speed'));
  const canvas = h('canvas', { class: 'presence', role: 'img', 'aria-label': 'Its presence, replayed' });
  const nightAfter = new Set(life.nights.map((n) => n.cycles[1]));

  fill(
    $('#view'),
    h(
      'div',
      { class: 'now replay' },
      h('section', { class: 'card presence-card' }, canvas, h('div', { class: 'phase-line', id: 'rp-phase' }), h('div', { class: 'meters', id: 'rp-meters' }), h('div', { class: 'senses', id: 'rp-when' })),
      h(
        'section',
        { class: 'inside' },
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('span', { class: 'label', id: 'rp-label' }), h('span', { class: 'meta', id: 'rp-meta' })), h('p', { class: 'monologue', id: 'rp-text' })),
        h('div', { class: 'card', id: 'rp-work', hidden: true }),
        h('div', { class: 'feed', id: 'rp-letters' }),
        h('div', { class: 'card', id: 'rp-night', hidden: true }),
      ),
      h(
        'section',
        { class: 'card replay-controls' },
        h(
          'div',
          { class: 'rp-row' },
          h('button', { class: 'btn', type: 'button', 'aria-label': 'Previous cycle', onclick: () => jumpCycle(-1) }, '⏮'),
          h('button', { class: 'btn btn-primary', type: 'button', id: 'rp-play', onclick: togglePlay }, 'Pause'),
          h('button', { class: 'btn', type: 'button', 'aria-label': 'Next cycle', onclick: () => jumpCycle(1) }, '⏭'),
          h('span', { class: 'meta', id: 'rp-pos' }),
          h('span', { class: 'speeds', role: 'group', 'aria-label': 'Speed' }, SPEEDS.map((x) => h('button', { class: 'btn speed', type: 'button', 'data-speed': x, onclick: () => setSpeed(x) }, `${x}×`))),
        ),
        h(
          'div',
          { class: 'rp-timeline', id: 'rp-timeline', role: 'group', 'aria-label': 'Cycles' },
          life.cycles.map((c, i) => [
            h('button', { type: 'button', class: 'rp-dot', style: `--c:${moodColor(c.mood)}`, title: `Cycle ${c.n}: ${c.diary}`, 'aria-label': `Go to cycle ${c.n}`, onclick: () => goCycle(i) }),
            nightAfter.has(c.n) ? h('span', { class: 'rp-night', title: 'a night' }) : null,
          ]),
        ),
      ),
    ),
  );

  app.replay = {
    life,
    beats,
    i: Math.max(0, from ? beats.findIndex((b) => b.c.n >= from) : 0),
    elapsed: 0,
    last: 0,
    playing: true,
    speed: SPEEDS.includes(wanted) ? wanted : 1,
    presence: createPresence(canvas),
    svg: new Map(),
    shown: '',
    hold: app.params.get('hold'),
  };
  enterBeat();
  app.replay.raf = requestAnimationFrame(replayTick);
}

function replayTick(now) {
  const r = app.replay;
  if (!r) return;
  const dt = r.last ? Math.min(100, now - r.last) : 0;
  r.last = now;
  if (r.playing) r.elapsed += dt * r.speed;
  const beat = r.beats[r.i];
  drawBeat(beat, REDUCED ? 1 : Math.min(1, r.elapsed / beat.ms));
  if (r.playing && r.elapsed >= beat.ms) {
    if (beat.kind === r.hold) {
      // #/replay?hold=become stops on the first beat of that kind, fully played (for stills and links to a moment).
      r.hold = null;
      r.playing = false;
      replayControls();
    } else if (r.i < r.beats.length - 1) {
      r.i++;
      r.elapsed = 0;
      enterBeat();
    } else {
      r.playing = false;
      replayControls(true);
    }
  }
  r.raf = requestAnimationFrame(replayTick);
}

function togglePlay() {
  const r = app.replay;
  if (!r) return;
  if (!r.playing && r.i === r.beats.length - 1 && r.elapsed >= r.beats[r.i].ms) goCycle(0);
  r.playing = !r.playing;
  replayControls();
}
function setSpeed(x) {
  if (!app.replay) return;
  app.replay.speed = x;
  local?.setItem('iterant.speed', String(x));
  replayControls();
}
function goCycle(index) {
  const r = app.replay;
  if (!r) return;
  r.i = Math.max(0, r.beats.findIndex((b) => b.index === index));
  r.elapsed = 0;
  enterBeat();
}
function jumpCycle(step) {
  const r = app.replay;
  if (r) goCycle(Math.min(r.life.cycles.length - 1, Math.max(0, r.beats[r.i].index + step)));
}

function replayControls(ended = false) {
  const r = app.replay;
  $('#rp-play').textContent = ended ? '↺ Again' : r.playing ? 'Pause' : 'Play';
  for (const b of $$('.speed')) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === r.speed));
}

const BEAT_LOOK = { wake: 'waking', read: 'reading', think: 'thinking', draw: 'drawing', write: 'writing', forage: 'foraging', ask: 'asking', errand: 'sending', build: 'building', tend: 'tending', rest: 'resting', reply: 'replying', diary: 'reflecting', dream: 'dreaming', become: 'rewriting' };
const BEAT_TITLE = { wake: 'Waking up', read: 'Reading', think: 'Thinking', draw: 'Drawing', write: 'Writing', forage: 'Foraging for field notes', ask: 'Asking', errand: 'Sending people on an errand', build: 'Building in its place', tend: 'Tending its place', rest: 'Letting the cycle pass', reply: 'Writing back', diary: 'Writing its diary', dream: 'Asleep, dreaming', become: 'Asleep, rewriting itself' };
const MAKES = ['draw', 'write', 'forage', 'ask', 'build', 'tend', 'rest']; // beats that put what it made on screen
/** Beats whose drawing is drawn shape by shape. */
const drawsShapes = (beat) => beat.kind === 'draw' || ((beat.kind === 'build' || beat.kind === 'tend') && beat.c.work?.src);

/** Set up everything that stays put for a beat; drawBeat then animates the part that is being written. */
function enterBeat() {
  const r = app.replay;
  const beat = r.beats[r.i];
  const { c } = beat;
  const night = beat.kind === 'dream' || beat.kind === 'become';
  r.shown = null;
  r.drawn = -1;
  r.presence.setPhase(BEAT_LOOK[beat.kind]);
  r.presence.setMood(beat.kind === 'wake' || beat.kind === 'read' || beat.kind === 'think' ? c.moodBefore : c.moodAfter);

  fill($('#rp-phase'), h('span', { class: 'phase' }, BEAT_TITLE[beat.kind]), h('span', { class: 'phase-detail' }, night ? `becoming version ${beat.night.n}` : `cycle ${c.n} · version ${c.version}`));
  const mood = beat.kind === 'diary' || night ? c.moodAfter : c.moodBefore;
  fill($('#rp-meters'), FEELINGS.map((f) => meter(f, mood[f])));
  fill($('#rp-when'), h('span', {}, h('b', {}, clock(c.startedAt)), ` ${dayName(c.startedAt)}`), c.senses?.gpu ? [h('span', {}, h('b', {}, `${c.senses.gpu.tempC}°C`), ' warm'), h('span', {}, h('b', {}, `${c.senses.gpu.util}%`), ' busy')] : null);

  const labels = { wake: 'Waking', read: `Reading ${c.letters.map((l) => l.from).join(' and ')}`, think: 'What it thought', dream: 'Its dream', become: 'Its dream', diary: 'Its diary' };
  $('#rp-label').textContent = labels[beat.kind] || 'What it thought';
  $('#rp-meta').textContent = night ? `night ${beat.night.n}` : `cycle ${c.n} of ${r.life.cycles.length} · ${dayTime(c.startedAt)}`;
  // Text beats type into the main card; the others leave the last thought there.
  $('#rp-text').classList.remove('caret');
  if (beat.kind === 'wake' || beat.kind === 'read') $('#rp-text').textContent = '…';

  const work = $('#rp-work');
  // What it made stays on screen through the replies and the diary that follow it.
  if (['wake', 'read', 'think', 'dream', 'become'].includes(beat.kind)) work.hidden = true;
  else if (MAKES.includes(beat.kind)) work.hidden = false;
  if ((beat.kind === 'reply' || beat.kind === 'diary') && (c.work?.kind === 'drawing' || c.work?.src)) {
    const done = r.svg.get(c.n)?.ready;
    if (done && $('#rp-frame')) $('#rp-frame').innerHTML = done.svg; // whitelist-only output of cleanSvg
  }
  if (beat.kind === 'draw') {
    fill(work, cardHead('Drawing', `cycle ${c.n}`), h('div', { class: 'making' }, h('div', { class: 'canvas-frame', id: 'rp-frame' }), h('div', {}, h('div', { class: 'work-title' }, c.work.title), h('p', { class: 'work-intent' }, c.work.intent))));
    svgSteps(c.n);
  } else if (beat.kind === 'build' || beat.kind === 'tend') {
    const building = beat.kind === 'build';
    fill(
      work,
      cardHead(building ? 'Building in its place' : c.work.restored ? 'Rebuilding a ruin' : 'Tending its place', `cycle ${c.n}`),
      h(
        'div',
        { class: building || c.work.src ? 'making' : '' },
        building || c.work.src ? h('div', { class: 'canvas-frame thing-frame', id: 'rp-frame' }) : null,
        h('div', {}, h('div', { class: 'work-title' }, c.work.title), h('p', { class: 'voice plaque', id: 'rp-work-text' })),
      ),
    );
    if (c.work.src) svgSteps(c.n);
  } else if (beat.kind === 'write') {
    fill(work, cardHead('Writing', `cycle ${c.n}`), h('div', { class: 'work-title' }, c.work.title), h('p', { class: 'work-text', id: 'rp-work-text' }));
  } else if (beat.kind === 'forage') {
    fill(work, cardHead(`Field notes · searched “${c.work.query}”`, `cycle ${c.n}`), h('div', { class: 'work-title' }, c.work.title), h('p', { class: 'work-text', id: 'rp-work-text' }));
  } else if (beat.kind === 'ask') {
    fill(work, cardHead('Asking the people who visit', `cycle ${c.n}`), h('p', { class: 'question-big', id: 'rp-work-text' }));
  } else if (beat.kind === 'errand') {
    fill(work, cardHead('Sending the people who visit on an errand', `cycle ${c.n}`), h('p', { class: 'question-big', id: 'rp-work-text' }));
  } else if (beat.kind === 'rest') {
    fill(work, cardHead('Resting', `cycle ${c.n}`), h('p', { class: 'voice' }, 'It let the cycle pass.'));
  }
  // Keep the next drawing warm so it starts drawing without a pause.
  const next = r.beats.slice(r.i + 1, r.i + 8).find(drawsShapes);
  if (next) svgSteps(next.c.n);

  const letters = $('#rp-letters');
  if (beat.kind === 'wake' || night) fill(letters);
  else if (beat.kind === 'read') fill(letters, c.letters.map((l) => letterView({ from: l.from, text: l.text, errand: l.errand })));
  else if (beat.kind === 'reply') {
    fill(letters, letterView({ from: beat.letter.from, text: beat.letter.text }), h('div', { class: 'reply-block' }, h('span', { class: 'label' }, `It wrote back to ${beat.letter.from}`), h('p', { class: 'voice', id: 'rp-reply' })));
  }

  const panel = $('#rp-night');
  panel.hidden = beat.kind !== 'become';
  if (beat.kind === 'become') {
    const n = beat.night;
    const gone = [...(n.memory.forgotten || []), ...(n.memory.faded || [])];
    const items = [
      ...n.self.added.map((a) => h('li', { class: 'add' }, h('span', { class: 'sign' }, '+'), h('span', {}, h('q', {}, a.text), a.because ? h('span', { class: 'because' }, a.because) : null))),
      ...n.self.revised.map((x) => h('li', { class: 'mod' }, h('span', { class: 'sign' }, '~'), h('span', {}, h('q', {}, x.to), h('span', { class: 'because' }, `was “${x.from}”`)))),
      ...n.self.removed.map((x) => h('li', { class: 'del' }, h('span', { class: 'sign' }, '−'), h('span', {}, h('q', {}, x.text), x.why ? h('span', { class: 'because' }, x.why) : null))),
      n.portrait ? h('li', { class: 'mod' }, h('span', { class: 'sign' }, '◐'), h('span', {}, h('q', {}, n.portrait.to), h('span', { class: 'because' }, 'its new picture of people'))) : null,
      n.name ? h('li', { class: 'add' }, h('span', { class: 'sign' }, '✦'), h('span', {}, 'It chose its name: ', h('b', {}, n.name.to), n.name.why ? h('span', { class: 'because' }, n.name.why) : null)) : null,
      ...(n.world?.ruined || []).map((t) => h('li', { class: 'del' }, h('span', { class: 'sign' }, '−'), h('span', {}, h('q', {}, t.name), h('span', { class: 'because' }, 'crumbled in its place: it no longer remembered why it built it')))),
      n.wish?.text && !n.wish.refused ? h('li', { class: 'add' }, h('span', { class: 'sign' }, '✧'), h('span', {}, h('q', {}, n.wish.text), h('span', { class: 'because' }, 'a wish for its keeper'))) : null,
    ].filter(Boolean);
    fill(
      panel,
      cardHead(`Version ${n.n}`, `cycles ${n.cycles[0]}–${n.cycles[1]}`),
      h('h3', { class: 'work-title' }, n.release?.title || 'untitled'),
      h('ul', { class: 'changes', id: 'rp-changes' }, items),
      gone.length ? h('p', { class: 'meta' }, `It forgot ${gone.length} thing${gone.length === 1 ? '' : 's'} tonight: ${gone.map((m) => `“${m.text}”`).join(' ')}`) : null,
    );
  }

  $('#rp-pos').textContent = `cycle ${c.n} / ${r.life.cycles.length} · v${night ? beat.night.n : c.version}`;
  const dots = $$('.rp-dot');
  dots.forEach((d, i) => d.toggleAttribute('data-here', i === beat.index));
  const timeline = $('#rp-timeline');
  const here = dots[beat.index];
  if (here && timeline.scrollWidth > timeline.clientWidth) timeline.scrollLeft = here.offsetLeft - timeline.clientWidth / 2;
  replayControls();
}

/** Animate the part of a beat that is being written: typed text, shapes appearing, changes landing. */
function drawBeat(beat, p) {
  const r = app.replay;
  const typed = (text) => text.slice(0, Math.ceil(text.length * Math.min(1, p * 1.15)));
  const target = { think: '#rp-text', dream: '#rp-text', diary: '#rp-text', write: '#rp-work-text', forage: '#rp-work-text', ask: '#rp-work-text', errand: '#rp-work-text', build: '#rp-work-text', tend: '#rp-work-text', reply: '#rp-reply' }[beat.kind];
  if (target && beat.text) {
    const el = $(target);
    const shown = typed(beat.kind === 'ask' || beat.kind === 'errand' ? `“${beat.text}”` : beat.text);
    if (shown !== r.shown) {
      if (el) el.textContent = shown;
      if (r.shown != null && shown.length > r.shown.length) r.presence.pulse();
      r.shown = shown;
    }
    el?.classList.toggle('caret', p < 0.87);
  }
  if (drawsShapes(beat)) {
    const steps = r.svg.get(beat.c.n)?.ready;
    const frame = $('#rp-frame');
    if (steps && frame) {
      const k = Math.ceil(steps.ends.length * Math.min(1, p * 1.2));
      if (k !== r.drawn) {
        frame.innerHTML = k ? cleanSvg(steps.svg.slice(0, steps.ends[k - 1]), { partial: true }).svg : ''; // already sanitised once; still whitelist-only
        if (k > r.drawn) r.presence.pulse();
        r.drawn = k;
      }
    }
  }
  if (beat.kind === 'become') {
    const items = $$('#rp-changes li');
    const k = Math.ceil(items.length * Math.min(1, p * 1.3));
    items.forEach((li, i) => li.classList.toggle('landed', i < k));
  }
}

/** A drawing's SVG and where each shape ends, so it can be drawn one shape at a time. */
function svgSteps(n) {
  const r = app.replay;
  if (r.svg.has(n)) return;
  const entry = {};
  r.svg.set(n, entry);
  fetch(workSrc(n))
    .then((res) => res.text())
    .then((text) => {
      const { svg } = cleanSvg(text, { idPrefix: `rp${n}-` });
      const ends = [];
      for (const m of svg.matchAll(/\/>/g)) ends.push(m.index + 2);
      entry.ready = { svg, ends };
    })
    .catch(() => (entry.ready = { svg: '', ends: [] }));
}

document.addEventListener('keydown', (e) => {
  if (app.view === 'atlas' && app.atlas && !e.target.closest('input, textarea, select, button')) {
    const A = app.atlas;
    if (e.key === ' ') {
      e.preventDefault();
      A.playing ? A.pause() : A.play();
    } else if (e.key === 'ArrowRight') A.seek(A.t + 1);
    else if (e.key === 'ArrowLeft') A.seek(A.t - 1);
    else if (e.key === 'Escape' && A.selected) A.select(null);
    return;
  }
  if (app.view !== 'replay' || !app.replay || e.target.closest('input, textarea, select, button')) return;
  if (e.key === ' ') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowRight') jumpCycle(1);
  else if (e.key === 'ArrowLeft') jumpCycle(-1);
});

// ---------- atlas ----------
// Its whole mind on one map (atlas.js draws it). Around the map: the controls, a running account of what is
// happening, and an inspector that follows any node's threads back to the letters and nights that made it.

const ATLAS_SPEEDS = [1, 2, 4];
const FEED_COLOR = {
  born: 'var(--text-2)',
  letter: 'var(--human)',
  reply: 'var(--mind)',
  work: 'var(--mind-2)',
  rest: 'var(--faint)',
  night: 'var(--night)',
  memory: 'var(--kept)',
  forgot: 'var(--gone)',
  belief: 'var(--night)',
  unbelief: 'var(--faint)',
  portrait: 'var(--human)',
  name: 'var(--paper)',
  influence: 'var(--human)',
  version: 'var(--night)',
  build: 'var(--curious)',
  ruin: 'var(--gone)',
  wish: 'var(--paper)',
};

function stopAtlas() {
  if (!app.atlas) return;
  app.atlas.destroy();
  app.atlas = null;
}

async function renderAtlas(current) {
  app.atlasData ??= await api('/api/atlas');
  if (!current()) return;
  stopAtlas();
  const data = app.atlasData;
  if (!data.cycles.length) {
    fill($('#view'), intro('Atlas of a mind', null), h('p', { class: 'empty' }, 'Nothing to map yet. It has not lived a whole cycle.'));
    return;
  }
  const canvas = h('canvas', { class: 'atlas-canvas', role: 'img', 'aria-label': 'A map of its mind through time: its beliefs, memories, the people who wrote to it and what their letters changed' });
  const tip = h('div', { class: 'atlas-tip', hidden: true });
  const where = h('div', { class: 'atlas-where' });
  const feed = h('ol', { class: 'atlas-feed' });
  const inspect = h('div', { class: 'atlas-inspect' });
  const slider = h('input', { type: 'range', min: 0, max: 1, step: 0.001, value: 0, 'aria-label': 'Moment in its life' });
  const play = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => (app.atlas.playing ? app.atlas.pause() : app.atlas.play()) }, 'Pause');
  const pos = h('span', { class: 'meta' });
  const marks = h('div', { class: 'atlas-marks', 'aria-hidden': 'true' });
  const speeds = h(
    'span',
    { class: 'speeds', role: 'group', 'aria-label': 'Speed' },
    ATLAS_SPEEDS.map((x) => h('button', { class: 'btn speed', type: 'button', 'data-speed': x, onclick: () => atlasSpeed(x) }, `${x}×`)),
  );
  const legend = h(
    'div',
    { class: 'atlas-legend' },
    [
      ['var(--paper)', 'ring', 'lines its maker wrote'],
      ['var(--night)', '', 'beliefs it wrote'],
      ['var(--human)', 'ring', 'its picture of people'],
      ['var(--human)', '', 'people'],
      ['var(--mind)', '', 'memories: what happened'],
      ['var(--curious)', '', 'the world outside'],
      ['var(--faint)', '', 'forgotten'],
      ['var(--curious)', 'house', 'things it built'],
      ['var(--human)', 'line', 'a letter changed this'],
      ['var(--gone)', 'line', 'pushed out'],
    ].map(([c, k, t]) => h('span', {}, h('i', { class: k, style: `--c:${c}` }), t)),
  );

  fill(
    $('#view'),
    intro(
      'Atlas of a mind',
      'Everything it has become, on one map. At the centre, the lines its maker wrote; around them, the beliefs it wrote itself; then its three shelves of memory, drifting outward as they fade; then the dust of what it forgot. On the rim are the people who wrote to it, with their letters and the things it built out of them just inside. Watch letters fall in, nights rewrite it, and amber threads appear where a letter changed something. Point at anything; click it to follow its threads.',
    ),
    h(
      'div',
      { class: 'atlas' },
      h('section', { class: 'card atlas-stage' }, canvas, where, tip, legend),
      h(
        'aside',
        { class: 'atlas-side' },
        h('div', { class: 'card' }, cardHead('Looking at', null), inspect),
        h('div', { class: 'card' }, cardHead('What happened', null), feed),
      ),
      h('section', { class: 'card atlas-controls' }, h('div', { class: 'rp-row' }, play, pos, speeds), h('div', { class: 'atlas-track' }, marks, slider)),
    ),
  );

  let shown = -1;
  const A = createAtlas(canvas, data, {
    onTime(t, playing) {
      if (document.activeElement !== slider) slider.value = String(t);
      play.textContent = playing ? 'Pause' : t >= A.end ? '↺ Again' : '▶ Play';
      const w = A.where(t);
      const night = w.night;
      where.textContent = night ? `Night ${night.v} · becoming v${night.v}` : `Cycle ${w.cycle} · v${w.version}${w.rec?.part ? ` · ${w.rec.part}` : ''}`;
      pos.textContent = night ? `night ${night.v} of ${data.nights.length}` : `cycle ${w.cycle} of ${data.end}`;
      const count = A.events.filter((e) => e.t <= t).length;
      if (count !== shown) {
        shown = count;
        fillAtlasFeed(feed, A.events.slice(0, count));
        if (A.selected) fillAtlasInspect(inspect, A.selected);
      }
    },
    onHover(info, x, y) {
      if (!info) {
        tip.hidden = true;
        return;
      }
      fill(tip, h('div', { class: 'k' }, info.kind), h('div', { class: 't' }, info.text));
      tip.hidden = false;
      const box = canvas.getBoundingClientRect();
      const left = x + 16 + tip.offsetWidth > box.width ? x - 16 - tip.offsetWidth : x + 16;
      const top = y + 16 + tip.offsetHeight > box.height ? y - 12 - tip.offsetHeight : y + 16;
      tip.style.transform = `translate(${Math.max(6, left)}px, ${Math.max(6, top)}px)`;
    },
    onSelect(id) {
      fillAtlasInspect(inspect, id);
    },
  });
  app.atlas = A;
  slider.max = String(A.end);
  for (const n of data.nights) marks.append(h('i', { style: `--c:var(--night);--x:${A.timeline.ns(n.cycle) / A.end}`, title: `Night ${n.v}` }));
  for (const l of data.letters) marks.append(h('i', { class: 'short', style: `--c:var(--human);--x:${(A.timeline.cs(l.cycle) + 0.08) / A.end}`, title: `${l.from}'s letter` }));
  slider.addEventListener('input', () => {
    A.pause();
    A.seek(Number(slider.value));
  });

  const wanted = Number(app.params.get('speed') || local?.getItem('iterant.atlasSpeed'));
  atlasSpeed(ATLAS_SPEEDS.includes(wanted) ? wanted : 1, false);
  fillAtlasInspect(inspect, null);
  const at = app.params.get('at');
  if (at === 'end' || REDUCED) {
    A.seek(A.end);
    A.pause();
  } else {
    A.seek(Number(at) || 0);
    A.play();
  }
  if (app.params.get('focus')) A.select(app.params.get('focus'));
}

function atlasSpeed(x, remember = true) {
  app.atlas?.setSpeed(x);
  if (remember) local?.setItem('iterant.atlasSpeed', String(x));
  for (const b of $$('.atlas-controls .speed')) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === x));
}

function fillAtlasFeed(feed, events) {
  fill(
    feed,
    events
      .slice(-9)
      .reverse()
      .map((e) =>
        h(
          'li',
          { 'data-ref': e.ref || null, onclick: e.ref ? () => app.atlas?.select(e.ref) : null },
          h('i', { style: `--c:${FEED_COLOR[e.kind] || 'var(--dim)'}` }),
          h('span', {}, e.text),
        ),
      ),
  );
}

/** A clickable name for anything on the map. */
function atlasLink(id, text) {
  return h('button', { class: 'atlas-link', type: 'button', onclick: () => app.atlas?.select(id) }, text);
}
function atlasName(id) {
  const A = app.atlas;
  const clip = (s, n = 70) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  if (id === 'portrait') return 'its picture of people';
  if (id === 'name') return 'its name';
  const b = A.lookup.belief.get(id);
  if (b) return `belief “${clip(b.texts.at(-1).text)}”`;
  const m = A.lookup.memory.get(id);
  if (m) return `memory “${clip(m.text)}”`;
  const l = A.lookup.letter.get(id);
  if (l) return `${l.from}'s letter (cycle ${l.cycle})`;
  const t = A.lookup.thing.get(id);
  if (t) return `“${clip(t.name)}”, which it built`;
  return id;
}

function fillAtlasInspect(el, id) {
  const A = app.atlas;
  if (!A) return;
  const d = A.data;
  const L = A.lookup;
  const vAt = (c) => d.nights.find((n) => n.cycle === c)?.v ?? '?';
  const into = (to) => [...new Set(d.threads.filter((t) => t.kind === 'influence' && t.to === to).map((t) => t.from))].map((x) => L.letter.get(x)).filter(Boolean);
  const shapedBy = (to) => {
    const ls = into(to);
    return ls.length
      ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'Shaped by'), h('ul', { class: 'atlas-list' }, ls.map((l) => h('li', {}, atlasLink(l.id, `${l.from}, cycle ${l.cycle}`), h('span', { class: 'atlas-quote' }, ` “${l.text}”`)))))
      : null;
  };
  const head = (kind, text, cls = 'voice') => [h('div', { class: 'atlas-kind' }, kind), text ? h('p', { class: cls }, text) : null];

  if (!id) {
    fill(
      el,
      h('p', { class: 'atlas-hint' }, 'Point at anything on the map to read it. Click it to see where it came from: the letters that shaped it, the nights that rewrote it, and what it pushed out of the way.'),
      h('p', { class: 'meta' }, `${d.cycles.length} cycles · ${d.nights.length} nights · ${d.people.length} people · ${d.letters.length} letters · ${d.memories.length} memories kept, ${d.memories.filter((m) => m.gone != null).length} since forgotten`),
    );
    return;
  }

  if (id === 'core') {
    const w = A.where();
    const c = w.rec;
    fill(
      el,
      head(d.name ? `${d.name}, itself` : 'Itself', c ? c.diary : null),
      h('p', { class: 'meta' }, `Version ${w.version} · cycle ${w.cycle}${c?.part ? ` · ${c.part}` : ''}`),
      c?.mood ? h('div', { class: 'meters' }, FEELINGS.map((f) => meter(f, c.mood[f]))) : null,
      c ? h('a', { class: 'btn', href: `#/replay?from=${c.n}` }, '▶ Replay this cycle') : null,
    );
    return;
  }

  const seed = d.seed.find((s) => s.id === id);
  if (seed) {
    fill(el, head('A line its maker wrote', seed.text), h('p', { class: 'meta' }, 'It can never change these lines. When it reaches for one at night, the drift guard refuses.'));
    return;
  }

  const b = L.belief.get(id);
  if (b) {
    const t = A.where().cycleTime;
    const now = [...b.texts].reverse().find((x) => x.from <= t) || b.texts[0];
    fill(
      el,
      head(b.gone != null && A.t >= A.timeline.ns(b.gone) + 0.7 ? 'A belief it let go of' : 'A belief it wrote about itself', now.text),
      b.because ? h('p', { class: 'meta' }, `Why: ${b.because}`) : null,
      b.texts.length > 1
        ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'Every wording'), h('ol', { class: 'atlas-list' }, b.texts.map((x) => h('li', { class: x === now ? 'now' : null }, h('b', {}, `v${vAt(x.from)} `), x.text))))
        : h('p', { class: 'meta' }, `Written the night it became v${vAt(b.born)}.`),
      b.gone != null ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, `Let go in v${vAt(b.gone)}`), h('p', { class: 'voice' }, b.why)) : null,
      shapedBy(b.id),
    );
    return;
  }

  if (id === 'portrait') {
    fill(
      el,
      head('Its picture of what people are', null),
      h('ol', { class: 'atlas-list' }, d.portrait.map((p) => h('li', {}, h('b', {}, `v${vAt(p.from)} `), h('span', { class: 'voice' }, p.text), p.changed ? h('div', { class: 'meta' }, `What changed: ${p.changed}`) : null))),
      shapedBy('portrait'),
    );
    return;
  }

  if (id === 'name') {
    fill(el, head('Its name', null), h('ol', { class: 'atlas-list' }, d.names.map((n) => h('li', {}, h('b', {}, `${n.name} `), `in v${vAt(n.from)}`, n.why ? h('div', { class: 'meta' }, n.why) : null))), shapedBy('name'));
    return;
  }

  const m = L.memory.get(id);
  if (m) {
    const s = A.strength(m.id);
    const gone = m.gone != null && A.t >= A.timeline.ns(m.gone) + 0.5;
    const pushed = d.memories.filter((x) => x.by === m.id);
    fill(
      el,
      head(gone ? 'Forgotten' : `A memory · ${SHELF_TITLE[m.shelf] || m.shelf}`, m.text),
      gone ? null : h('div', { class: 'meter' }, h('span', {}, 'Strength'), h('div', { class: 'meter-bar' }, h('span', { style: `width:${Math.round(s * 100)}%;--c:var(--kept)` })), h('span', { class: 'meter-val' }, s.toFixed(2))),
      h(
        'p',
        { class: 'meta' },
        `Noticed in cycle ${m.born}; shelved the night it became v${vAt(m.kept)}. `,
        m.touches.length ? `Brought back ${m.touches.length} time${m.touches.length === 1 ? '' : 's'} (cycle ${m.touches.join(', ')}).` : 'Never brought back.',
      ),
      m.gone != null
        ? h(
            'div',
            { class: 'atlas-block' },
            h('div', { class: 'label' }, `Forgotten in v${vAt(m.gone)}`),
            m.by ? h('p', {}, 'Pushed out by ', atlasLink(m.by, atlasName(m.by)), '.') : h('p', {}, 'It faded: nothing brought it back in time.'),
          )
        : null,
      pushed.length ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'To make room it pushed out'), h('ul', { class: 'atlas-list' }, pushed.map((x) => h('li', {}, atlasLink(x.id, atlasName(x.id)))))) : null,
      shapedBy(m.id),
    );
    return;
  }

  const p = L.person.get(id);
  if (p) {
    const ls = p.letters.map((x) => L.letter.get(x)).filter(Boolean);
    const changed = [...new Set(d.threads.filter((t) => t.kind === 'influence' && p.letters.includes(t.from)).map((t) => t.to))];
    const about = d.memories.filter((x) => x.about && x.about.trim().toLowerCase() === p.name.trim().toLowerCase());
    fill(
      el,
      head('Someone who wrote to it', null),
      h('div', { class: 'atlas-person' }, p.name),
      h('p', { class: 'meta' }, `First read in cycle ${p.first} · ${ls.length} letter${ls.length === 1 ? '' : 's'}`),
      h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'Letters'), h('ul', { class: 'atlas-list' }, ls.map((l) => h('li', {}, atlasLink(l.id, `Cycle ${l.cycle}`), h('span', { class: 'atlas-quote' }, ` “${l.text}”`))))),
      changed.length ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'What their letters changed'), h('ul', { class: 'atlas-list' }, changed.map((x) => h('li', {}, atlasLink(x, atlasName(x)))))) : h('p', { class: 'meta' }, 'Nothing they wrote has changed it yet.'),
      about.length ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'What it remembers of them'), h('ul', { class: 'atlas-list' }, about.map((x) => h('li', { class: x.gone != null ? 'gone' : null }, atlasLink(x.id, x.text))))) : null,
    );
    return;
  }

  const th = L.thing.get(id);
  if (th) {
    const ruin = A.ruined(th.id);
    fill(
      el,
      head(ruin ? 'A ruin it built' : th.kind === 'place' ? 'A place it built' : 'Something it built', null),
      h('div', { class: 'atlas-person' }, th.name),
      th.sprite ? h('div', { class: 'atlas-sprite' }, thingFrame(asset(th.sprite), th.name)) : null,
      h('p', { class: 'voice' }, th.plaque),
      h(
        'p',
        { class: 'meta' },
        `Built in cycle ${th.built}.`,
        th.tended.length ? ` Tended in cycle ${th.tended.join(', ')}.` : '',
        th.ruined.length ? ` Crumbled the night after cycle ${th.ruined.join(', ')}.` : '',
      ),
      shapedBy(th.id),
      h('a', { class: 'btn', href: `#/place?thing=${th.id}` }, 'See it in its place'),
    );
    return;
  }

  const l = L.letter.get(id);
  if (l) {
    const changed = [...new Set(d.threads.filter((t) => t.kind === 'influence' && t.from === l.id).map((t) => t.to))];
    fill(
      el,
      head(`A letter, read in cycle ${l.cycle}`, null),
      h('div', { class: 'paper atlas-paper' }, h('div', { class: 'from' }, 'From ', atlasLink(l.person, l.from)), l.question ? h('div', { class: 'from' }, `answering “${l.question}”`) : null, h('p', { class: 'body' }, l.text)),
      l.reply ? h('div', { class: 'reply-block' }, h('span', { class: 'label' }, 'It wrote back'), h('p', { class: 'voice' }, l.reply)) : null,
      changed.length ? h('div', { class: 'atlas-block' }, h('div', { class: 'label' }, 'What this letter changed'), h('ul', { class: 'atlas-list' }, changed.map((x) => h('li', {}, atlasLink(x, atlasName(x)))))) : null,
    );
    return;
  }
  fill(el, h('p', { class: 'meta' }, 'Nothing here.'));
}

// ---------- its place ----------
// The map it builds out of what people tell it, and the wishes it leaves its keeper.

const TILE = 64;

function stopWalk() {
  app.walk?.destroy();
  app.walk = app.walkHost = app.walkHud = app.walkMuse = null;
}

/** Over the world, what it is doing right now, as in its status line (and what it is building, while it builds). */
function updateWalkHud() {
  const hud = app.walkHud;
  if (!hud || !app.state) return;
  const s = app.state;
  const b = !SNAPSHOT && s.busy && app.live.building;
  // what it does in its place, once its body is there (the same for everyone watching); on its way there until then
  const there = !app.walk || app.walk.arrived() === s.about?.n;
  const about = aboutText(s) && (there ? aboutText(s) : goingText(s));
  const doing = b ? `${b.id ? 'reshaping' : app.live.form ? 'building' : 'drawing'} “${b.name}”` : about ? `${about}${s.nextWakeAt ? ` · wakes ${untilText(s.nextWakeAt)}` : ''}` : statusText(s);
  const text = `${s.name || 'It'} is ${doing}`;
  app.walk?.setLook(walkLook());
  updateWalkMuse();
  if (hud.textContent !== text) fill(hud, h('span', { class: 'walk-hud-dot', style: `--dot:${moodColor(s.mood)}` }), h('span', {}, text));
}

/** What the walkable world needs to know about it right now: its mood, the hour on its clock, whether it sleeps. */
function walkLook() {
  const s = app.state;
  const m = /(\d{1,2}):(\d{2})/.exec(s.senses?.time || '');
  const now = new Date();
  return {
    mood: s.mood,
    // a still for it to look at is taken in daylight, whatever the hour: it looks at night, when its place is dark
    hour: STILL() ? 13 : m ? Number(m[1]) + Number(m[2]) / 60 : now.getHours() + now.getMinutes() / 60,
    asleep: NIGHT.has(s.phase),
    gpu: s.senses?.gpu || null,
    // where it goes and what it looks like: what it is doing, the body it chose (or the one it is choosing), its name
    mode: SNAPSHOT ? 'rest' : statusMode(s.phase),
    name: s.name || '',
    body: s.body?.form || null,
    bodyLive: !SNAPSHOT && s.phase === 'embodying' ? app.live.body || '' : null,
    // between cycles, where it really is and what it said there (each viewer sees the same); otherwise it wanders
    about: !SNAPSHOT && s.phase === 'quiet' ? s.about || null : null,
    palHolds: !SNAPSHOT && s.card?.who === 'pal',
  };
}

/** Its place again, from the server, after a moment changed it: into the world as it stands (or the whole page, on the map). */
async function freshWorld() {
  invalidate('world', 'atlasData');
  if (app.view !== 'place') return;
  if (!app.walk || app.params.has('map')) return refreshView();
  const w = await api('/api/world').catch(() => null);
  if (!w || app.view !== 'place' || !app.walk) return;
  app.world = w;
  await app.walk.show(w, walkLook());
  updateWalkHud();
}

/** Whether this page is a still of its place, for it to look at (#/place?still, taken by server/sight.js). */
const STILL = () => document.documentElement.classList.contains('still');

/**
 * A still of its place, for it to look at: the world alone, from above, in daylight, with the names on what it built
 * and nothing of the page round it. The page says when it is drawn in full (data-still="ready").
 */
async function renderStill(current) {
  document.documentElement.classList.add('still');
  const [w, nb] = await Promise.all([
    app.world ?? api('/api/world'),
    housemate() ? (app.neighbor ?? api('/api/neighbor').catch(() => null)) : Promise.resolve(null),
  ]);
  app.world = w;
  if (nb) app.neighbor = nb;
  if (!current()) return;
  app.walkHost ??= h('div', { class: 'walk' });
  app.walk ??= createWalk(app.walkHost, { asset, onSelect: () => {} });
  fill($('#view'), app.walkHost);
  if (!app.walk) {
    document.documentElement.dataset.still = 'failed';
    return;
  }
  await app.walk.show(app.world, walkLook());
  if (app.neighbor) app.walk.neighbor?.(app.neighbor);
  const inspectId = app.params.get('inspect');
  const angle = app.params.get('angle');
  if ((inspectId || angle) && app.walk.inspect) {
    app.walk.inspect(inspectId, angle || 'iso_ne');
  } else {
    app.walk.lens('above');
    app.walk.frame({ horizon: true });
  }
  await app.walk.ready();
  document.documentElement.dataset.still = 'ready';
}

async function renderPlace(current) {
  if (app.params.has('still')) return renderStill(current);
  app.world ??= await api('/api/world');
  if (!current()) return;
  const w = app.world;
  // Walking around it is the way in; the flat map is one click away (and all a browser without WebGL gets).
  const walking = !app.params.has('map');
  const fresh = walking && !app.walkHost;
  if (fresh) {
    // The world is kept across live updates (the same canvas is moved into the new page), so the reader's view holds.
    app.walkHost = h('div', { class: 'walk' });
    app.walk = createWalk(app.walkHost, { asset, onSelect: (id, item) => selectThing(id, item), onArrive: () => updateWalkHud(), onLens: (l) => !EMBED && local?.setItem('iterant.lens', l) }); // a lens chosen in a frame is the host page's, not remembered
    if (app.walk) {
      app.walkHost.append((app.walkHud = h('div', { class: 'walk-hud', 'aria-live': 'polite' })));
      app.walkHost.append((app.walkMuse = h('div', { class: 'walk-muse', 'aria-hidden': 'true' }, h('span', {}))));
    }
    else app.walkHost.append(h('p', { class: 'muted' }, 'This browser cannot draw the world. The map below shows the same place.'));
  } else if (!walking) stopWalk();
  const thingParam = app.params.get('thing');
  const modeLink = (on, label, href) => h('a', { class: `btn${on ? ' on' : ''}`, href, 'aria-current': on ? 'true' : null }, label);
  const modes = h(
    'div',
    { class: 'place-modes', role: 'group', 'aria-label': 'How to see its place' },
    modeLink(walking, 'Walk around', `#/place${thingParam ? `?thing=${thingParam}` : ''}`),
    modeLink(!walking, 'Map', `#/place?map${thingParam ? `&thing=${thingParam}` : ''}`),
  );
  fill(
    $('#view'),
    intro(
      'Its place',
      'It cannot see the world outside, so it builds one out of what people tell it. Everything here it made itself, mostly out of letters: it chose every block, roof and lamp each thing is built from, and drew the sign beside it. A thing stands while something it remembers still holds it up. When it forgets why it built something, that thing wears away at night into a ruin, unless it goes back and tends it.',
    ),
    h(
      'div',
      { class: `place${walking ? ' walking' : ''}` },
      h(
        'section',
        { class: `card place-stage${walking ? ' walking' : ''}` },
        modes,
        walking ? [app.walkHost, app.walk ? null : placeMap(w)] : placeMap(w),
        walking
          ? h('div', { class: 'place-legend' }, h('span', {}, 'Above · Follow · Eye level: how you see it'), h('span', {}, 'drag: look around'), h('span', {}, 'scroll: come closer'), h('span', {}, 'W A S D: walk'), h('span', {}, 'Q E: turn'), h('span', {}, 'eye level: click, then the mouse looks · Shift: run · Space: jump · Esc: let go'), h('span', {}, 'click or Tab: read a sign'), h('span', {}, 'map: go there'), housemate() ? h('span', {}, `east, a few streets away: ${housemate().name}'s town`) : null)
          : h('div', { class: 'place-legend' }, h('span', {}, 'faint: wearing away'), h('span', {}, 'cracked: a ruin'), h('span', {}, 'lines: what each thing was built beside'), h('span', {}, 'glow: where it was last')),
      ),
      h('aside', { class: 'place-side' }, h('div', { class: 'card' }, cardHead('Looking at'), h('div', { id: 'place-inspect' })), sightCard(w), wishesCard(w)),
    ),
  );
  await app.walk?.show(w, walkLook());
  // first seen following it (or as the reader last chose, or as the link says): from above is one click away
  if (fresh) app.walk?.lens(app.params.get('lens') || local?.getItem('iterant.lens') || 'eyes');
  // the pal it shares its card with: its place, past the edge of this one
  if (app.walk && housemate()) {
    app.neighbor ??= await api('/api/neighbor').catch(() => null);
    app.walk?.neighbor?.(app.neighbor);
  }
  selectThing(thingParam);
  if (app.params.has('wishes')) anchor($('#wishes'));
  updatePlaceLive();
}

/** A name on the map, in at most two short lines that stay inside its own tile, so neighbours never overlap. */
function tileLabel(name, x, y, attrs = {}) {
  const fit = 11;
  const lines = [];
  for (const word of (name.length > fit ? name.replace(/^(the|a|an)\s+/i, '') : name).split(/\s+/)) {
    const last = lines.at(-1);
    if (last != null && last.length + 1 + word.length <= fit) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const shown = lines.length > 2 ? [lines[0], lines.slice(1).join(' ')] : lines;
  const cx = x * TILE + TILE / 2;
  return sv(
    'text',
    { x: cx, y: y * TILE + TILE - 2 - (shown.length - 1) * 9, 'text-anchor': 'middle', ...attrs },
    shown.map((l, i) => sv('tspan', { x: cx, dy: i ? 9 : 0 }, short(l, fit))),
  );
}

function placeMap(w) {
  const W = w.w * TILE;
  const H = w.h * TILE;
  const byId = new Map(w.things.map((t) => [t.id, t]));
  const mid = (p) => ({ x: p.x * TILE + TILE / 2, y: p.y * TILE + TILE / 2 });
  const tint = moodColor(app.state.mood);
  // Frame what has been built so far (with room around it), so a young place is seen up close and the view
  // widens as it grows; the frame keeps the whole map's proportions.
  const pts = [w.card, ...w.things, ...(app.live.building ? [app.live.building] : [])];
  const aspect = w.w / w.h;
  const bx0 = Math.min(...pts.map((p) => p.x)) - 2;
  const bx1 = Math.max(...pts.map((p) => p.x)) + 3;
  const by0 = Math.min(...pts.map((p) => p.y)) - 2;
  const by1 = Math.max(...pts.map((p) => p.y)) + 3;
  let fw = Math.max(7, bx1 - bx0);
  let fh = Math.max(5, by1 - by0);
  if (fw / fh > aspect) fh = fw / aspect;
  else fw = fh * aspect;
  fw = Math.min(fw, w.w);
  fh = Math.min(fh, w.h);
  const fx = Math.min(Math.max((bx0 + bx1) / 2 - fw / 2, 0), w.w - fw);
  const fy = Math.min(Math.max((by0 + by1) / 2 - fh / 2, 0), w.h - fh);
  const svg = sv('svg', {
    class: 'place-map',
    viewBox: `${(fx * TILE).toFixed(1)} ${(fy * TILE).toFixed(1)} ${(fw * TILE).toFixed(1)} ${(fh * TILE).toFixed(1)}`,
    role: 'group',
    'aria-label': `Its place: ${w.things.length} things on a ${w.w} by ${w.h} map`,
  });
  svg.append(
    sv(
      'defs',
      {},
      sv('pattern', { id: 'place-grid', width: TILE, height: TILE, patternUnits: 'userSpaceOnUse' }, sv('circle', { cx: 1, cy: 1, r: 1.3, class: 'place-dot' })),
      sv('radialGradient', { id: 'place-here' }, sv('stop', { offset: 0, 'stop-color': tint, 'stop-opacity': 0.75 }), sv('stop', { offset: 1, 'stop-color': tint, 'stop-opacity': 0 })),
    ),
    sv('rect', { width: W, height: H, fill: 'url(#place-grid)' }),
  );
  // The paths it grew along: every thing to whatever it was built beside.
  for (const t of w.things) {
    const a = mid(t);
    const b = mid(byId.get(t.near) || w.card);
    svg.append(sv('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'place-path' }));
  }
  const here = mid(byId.get(w.at) || w.card);
  svg.append(sv('circle', { cx: here.x, cy: here.y, r: TILE * 0.62, fill: 'url(#place-here)', class: 'place-here' }));

  // The card it lives on, in the middle of everything.
  const c = mid(w.card);
  const pins = [-15, -7, 1, 9].flatMap((dx) => [
    sv('line', { x1: c.x + dx + 3, y1: c.y - 19, x2: c.x + dx + 3, y2: c.y - 14 }),
    sv('line', { x1: c.x + dx + 3, y1: c.y + 14, x2: c.x + dx + 3, y2: c.y + 19 }),
  ]);
  const card = sv('g', { class: 'place-card', tabindex: 0, role: 'button', 'aria-label': 'The card it lives on' }, sv('rect', { x: c.x - 22, y: c.y - 14, width: 44, height: 28, rx: 4 }), pins, sv('text', { x: c.x, y: c.y + 30, 'text-anchor': 'middle' }, 'the card'));
  card.addEventListener('click', () => selectThing(null));
  svg.append(card);

  for (const t of w.things) {
    const x = t.x * TILE;
    const y = t.y * TILE;
    const g = sv('g', {
      class: `thing${t.ruin ? ' ruin' : t.condition < 1 ? ' worn' : ''}`,
      'data-id': t.id,
      tabindex: 0,
      role: 'button',
      'aria-label': `${t.name}${t.ruin ? ', a ruin' : ''}`,
      style: `--o:${t.ruin ? 0.55 : (0.45 + 0.55 * t.condition).toFixed(2)}`,
    });
    g.append(sv('rect', { x: x + 2, y: y + 2, width: TILE - 4, height: TILE - 4, rx: 10, class: 'thing-hit' }));
    g.append(
      ...(t.sprite
        ? [sv('rect', { x: x + 10, y, width: TILE - 20, height: TILE - 20, rx: 5, class: 'thing-ground' }), sv('image', { href: asset(t.sprite), x: x + 11, y: y + 1, width: TILE - 22, height: TILE - 22 })]
        : [sv('rect', { x: x + 20, y: y + 11, width: 24, height: 24, rx: 4, class: 'thing-blank' })]),
    );
    if (t.ruin) g.append(sv('path', { d: `M${x + 14} ${y + 40} l7 -9 l5 6 l6 -11 l6 8 l8 -6`, class: 'cracks' }));
    g.append(tileLabel(t.name, t.x, t.y), sv('title', {}, `${t.name}${t.ruin ? ' (a ruin)' : ''}\n${t.plaque}`));
    g.addEventListener('click', () => selectThing(t.id));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectThing(t.id);
      }
    });
    svg.append(g);
  }
  svg.append(sv('g', { id: 'place-live' }));
  return svg;
}

/** Show one thing's sign and history beside the map (or, with no id, the place as a whole). */
function selectThing(id, item = null) {
  const w = app.world;
  const el = $('#place-inspect');
  if (!el || !w) return;
  for (const g of $$('.place-map .thing')) g.classList.toggle('selected', g.dataset.id === id);
  app.walk?.select(id);
  const t = id && w.things.find((x) => x.id === id);
  const a = t && item != null && (t.around || []).find((x) => x.slot === item);
  if (a) return fill(el, ...setDownCard(t, a));
  if (!t) {
    const standing = w.things.filter((x) => !x.ruin).length;
    const ruins = w.things.length - standing;
    const at = w.things.find((x) => x.id === w.at);
    fill(
      el,
      h(
        'p',
        { class: 'muted', style: 'margin:0 0 8px' },
        w.things.length
          ? `It has built ${w.things.length} thing${w.things.length === 1 ? '' : 's'}: ${standing} standing${ruins ? `, ${ruins} in ruins` : ''}. Click one to read its sign.`
          : 'Nothing yet, only the card it lives on. The first thing it builds will appear beside it.',
      ),
      at ? h('p', { class: 'meta', style: 'margin:0' }, `It was last at ${at.name}.`) : null,
      w.plan ? h('p', { class: 'meta', style: 'margin:8px 0 0' }, 'What it says its town is becoming: ', h('q', {}, w.plan.text)) : null,
      w.quarters?.length ? h('p', { class: 'meta', style: 'margin:8px 0 0' }, `Its quarters: ${w.quarters.map((q) => `${q.name} (${q.about.replace(/[.\s]+$/, '')})`).join('; ')}.`) : null,
      app.state.body
        ? h('p', { class: 'meta', style: 'margin:8px 0 0' }, `It appears here in the body it chose for itself on night ${app.state.body.version}: `, h('q', {}, app.state.body.why))
        : h('p', { class: 'meta', style: 'margin:8px 0 0' }, 'It appears here as a light. On a night soon it will choose a body to be seen by.'),
    );
    return;
  }
  const status = t.ruin ? `A ruin since the night after cycle ${t.ruinedAt}` : t.condition < 1 ? `Wearing away, ${Math.round(t.condition * 100)}% left` : 'Standing';
  const SIGN = { built: '+', raised: '+', tended: '~', rebuilt: '↺', ruined: '−', inherited: '⇣' };
  const quarter = w.quarters?.find((q) => q.id === t.quarter);
  // A thing it inherited: everything up to the moment it was handed down happened in its parent's life.
  const by = t.builtBy;
  const handed = t.history.findLastIndex((x) => x.what === 'inherited');
  const when = (x, i) => (x.what === 'inherited' ? 'handed down' : i < handed ? `${x.what} by ${by?.name || 'its parent'}, in its cycle ${x.cycle}` : `${x.what}, cycle ${x.cycle}`);
  const whose = by ? `${by.name} built` : 'it built';
  fill(
    el,
    h('div', { class: 'label' }, t.ruin ? `A ruin ${whose}` : t.raised ? 'Something it raised from a memory' : t.kind === 'place' ? `A place ${whose}` : `Something ${whose}`),
    h('h3', { class: 'work-title', style: 'margin:6px 0 10px' }, t.name),
    thingFrame(t.sprite ? asset(t.sprite) : null, t.name),
    h('p', { class: 'voice plaque' }, t.plaque),
    h('p', { class: 'meta' }, by ? `${status}. Built by ${by.name}, the mind that lived here before, in its cycle ${by.cycle}; handed down when it died.` : t.raised ? `${status}. Raised between its cycles, after cycle ${t.built}, as version ${t.version}; it stands for as long as it remembers what it was raised from.` : `${status}. Built in cycle ${t.built}, as version ${t.version}.`),
    quarter ? h('p', { class: 'meta' }, `In ${quarter.name}, a quarter of its town: `, h('q', {}, quarter.about)) : null,
    h('p', { class: 'meta' }, t.form ? builtOf(t) : 'Only a drawing so far: it has not given this a shape yet.'),
    t.from.length || t.foraged?.length
      ? h(
          'p',
          { class: 'meta' },
          'Made from ',
          t.foraged?.length ? t.foraged.map((f, i) => [i ? ' and ' : '', 'its field notes on ', h('b', {}, f.title)]) : null,
          t.foraged?.length && t.from.length ? ' and ' : null,
          t.from.length ? t.from.map((f, i) => [i ? ' and ' : '', h('b', { class: 'human' }, f.from), '’s letter']) : null,
          '.',
        )
      : h('p', { class: 'meta' }, t.raised ? 'Made from something it remembers.' : 'Made from nothing but itself.'),
    t.history.length > 1
      ? h(
          'ul',
          { class: 'changes' },
          t.history.map((x, i) => h('li', { class: { built: 'add', raised: 'add', ruined: 'del' }[x.what] || 'mod' }, h('span', { class: 'sign' }, SIGN[x.what] || '·'), h('span', {}, h('q', {}, x.text), h('span', { class: 'because' }, when(x, i))))),
        )
      : null,
    h('div', { class: 'rp-row' }, by || t.raised ? null : h('button', { class: 'btn', type: 'button', onclick: () => openCycle(t.built) }, 'The cycle it was built'), h('a', { class: 'btn', href: `#/atlas?focus=${t.id}&at=end` }, 'In the atlas')),
  );
}

/** Whether it has been shown a picture of its place since `iso` (when something was set down there). */
function seenSince(iso) {
  const at = Date.parse(app.world?.sight?.at || '');
  return Number.isFinite(at) && (!iso || Date.parse(iso) < at);
}

/** The last picture of its place it was shown, at night, and what it saw there in its own words. */
function sightCard(w) {
  const s = w.sight;
  if (!s) return null;
  return h(
    'div',
    { class: 'card sight-card' },
    cardHead('What it saw of its place', `night ${s.version}`),
    h('img', { class: 'sight-photo', src: asset(s.image), alt: 'Its place from above, as it was shown it that night', loading: 'lazy' }),
    h('p', { class: 'voice', style: 'margin:10px 0 0' }, s.text),
    h('p', { class: 'meta muted', style: 'margin:8px 0 0' }, 'Each night its keeper may show it a picture of its own place, from above, the way you see it here. It cannot see the world outside; only what it made. It says each night whether it wants to see it again.'),
  );
}

/** Something it set down beside a thing in a moment: what it is, why it chose it, and whose it was. */
function setDownCard(t, a) {
  const name = a.name.replace(/\s*\(.*\)$/, '');
  const when = a.at ? new Date(a.at).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  return [
    h('div', { class: 'label' }, 'Something it set down'),
    h('h3', { class: 'work-title', style: 'margin:6px 0 10px' }, name.charAt(0).toUpperCase() + name.slice(1)),
    a.why ? h('p', { class: 'voice plaque' }, a.why) : h('p', { class: 'meta' }, 'It set this down before it was asked to say why.'),
    a.say && a.say !== a.why ? h('p', { class: 'meta' }, 'What it said then: ', h('q', {}, a.say)) : null,
    h('p', { class: 'meta' }, `Set down beside ${t.name}${t.ruin ? ', now a ruin' : ''}, in a moment between its cycles${a.cycle ? ` (after cycle ${a.cycle})` : ''}${when ? `, ${when}` : ''}. ${seenSince(a.at) ? 'It knows it by its name, and has seen it only in a picture of its place.' : 'It has never seen it, only its name.'}`),
    h('p', { class: 'meta muted' }, `Borrowed, not built: someone made it and gave it away. ${app.world?.credit || ''}`),
    h('div', { class: 'rp-row' }, h('button', { class: 'btn', type: 'button', onclick: () => selectThing(t.id) }, `Read the sign of ${t.name}`)),
  ];
}

/** What a thing is made of: the solids it stacked itself, and what it borrowed (and from whom). */
function builtOf(t) {
  const own = t.form.parts.filter((p) => p.shape !== 'model' && p.shape !== 'made').length;
  const mine = `${own} solid${own === 1 ? '' : 's'} it chose and stacked itself`;
  const made = Object.values(t.made || {});
  const madeText = made.length ? ` It asked for ${made.map((m) => `"${m.describe}"${m.status === 'made' ? '' : ' (still being made)'}`).join(' and ')} to be made from its words. ` : '';
  if (!t.borrowed?.length && !made.length) return `Built of ${mine}.`;
  return [
    `Built of ${mine}${t.borrowed?.length ? `, and borrowed: ${t.borrowed.join(', ')}` : ''}.${madeText} `,
    h('span', { class: 'muted' }, [t.borrowed?.length ? app.world?.credit : '', made.length ? app.world?.madeBy : ''].filter(Boolean).join(' ')),
  ];
}

/** While it builds, the site on the map shows its drawing arriving shape by shape. */
function updatePlaceLive() {
  if (app.view !== 'place') return;
  if (app.walk) {
    const on = !SNAPSHOT && app.state.busy && app.live.building;
    app.walk.building(on ? app.live.building : null, on ? cleanSvg(app.live.sprite, { partial: true, idPrefix: 'pw-' }).svg : null, on ? app.live.form : '');
  }
  updateWalkHud();
  const layer = $('#place-live');
  if (!layer) return;
  const s = app.state;
  const live = app.live;
  if (SNAPSHOT || !s.busy || !live.building) {
    if (layer.childNodes.length) fill(layer);
    delete layer.dataset.at;
    return;
  }
  const { x, y, name } = live.building;
  if (layer.dataset.at !== `${x},${y}`) {
    layer.dataset.at = `${x},${y}`;
    fill(
      layer,
      sv('rect', { x: x * TILE + 3, y: y * TILE + 3, width: TILE - 6, height: TILE - 6, rx: 10, class: 'place-site' }),
      sv('rect', { x: x * TILE + 10, y: y * TILE, width: TILE - 20, height: TILE - 20, rx: 5, class: 'thing-ground' }),
      sv('svg', { x: x * TILE + 11, y: y * TILE + 1, width: TILE - 22, height: TILE - 22, viewBox: '0 0 64 64', id: 'place-live-sprite' }),
      tileLabel(name, x, y, { class: 'place-site-label' }),
    );
  }
  $('#place-live-sprite').innerHTML = cleanSvg(live.sprite, { partial: true, idPrefix: 'pl-' }).svg; // whitelist-only output
}

function wishesCard(w) {
  const open = w.wishes.filter((x) => x.status === 'open').length;
  return h(
    'div',
    { class: 'card', id: 'wishes' },
    cardHead('Its wishes', open ? `${open} waiting` : null),
    h('p', { class: 'muted', style: 'margin:0 0 12px' }, 'At night it can leave its keeper a wish for something it cannot do or get itself. A wish for a photo also goes out as an errand, so you can grant it: bring it the photo. The rest are for its keeper, and their answers are kept here. It hears an answer the next time it wakes.'),
    w.wishes.length ? h('ul', { class: 'wishes' }, w.wishes.map(wishItem)) : h('p', { class: 'empty', style: 'padding:6px 0' }, 'It has not wished for anything yet.'),
  );
}

/** Where a wish stands, said for visitors: who can grant it, and its keeper's answer if it has one. */
function wishStatus(w) {
  if (w.answer?.by === 'people') return `granted · ${w.answer.from || 'someone'} brought it the photo`;
  const keeper = w.answer?.text ? ` · its keeper: “${w.answer.text}”` : '';
  if (w.status !== 'open') return `${WISH_STATUS[w.status]}${keeper}`;
  if (w.errand?.status === 'open') return `waiting · anyone can grant this one with a photo${keeper}`;
  if (w.errand?.status === 'held') return `waiting · its keeper reads it before you can bring the photo${keeper}`;
  return `waiting for its keeper${keeper}`;
}

/** What a visitor can do about a wish: bring the photo it asks for, or write to it about it. Null when nothing. */
function wishAction(w, { primary = false } = {}) {
  if (w.status !== 'open' || app.state?.lineage?.died) return null;
  const cls = primary ? 'btn btn-primary' : 'btn';
  if (w.errand?.status === 'open') {
    // live: straight to the photo form; a recording or an away page still shows the errand
    return h('a', { class: cls, href: `#/errands?e=${w.errand.id}` }, SNAPSHOT ? 'See the errand' : 'Bring it this photo');
  }
  if (SNAPSHOT && !RELAY) return null;
  return h('a', { class: cls, href: '#/letters', title: 'Only its keeper can grant this one, but you can tell it what you think.' }, 'Write to it about this');
}

function wishItem(x) {
  const answered = { granted: x.answer?.by === 'people' ? `${x.answer.from || 'Someone'} granted it with a photo` : 'Its keeper granted it', declined: 'Its keeper said no', reply: 'Its keeper wrote back' };
  return h(
    'li',
    { class: `wish ${x.status}` },
    h('p', { class: 'voice wish-text' }, `“${x.text}”`),
    x.why ? h('p', { class: 'meta', style: 'margin:0 0 6px' }, x.why) : null,
    h('div', { class: 'meta' }, h('span', { class: `chip chip-wish ${x.status}` }, WISH_STATUS[x.status]), ` wished the night it became v${x.version}`, x.status === 'open' ? ` · ${wishStatus(x).replace(/^waiting( · )?/, '').trim()}` : ''),
    x.status === 'open' ? h('div', { class: 'rp-row', style: 'margin-top:8px' }, wishAction(x)) : null,
    x.answer
      ? h(
          'div',
          { class: 'reply-block keeper-answer' },
          h('span', { class: 'label' }, answered[x.answer.status]),
          x.answer.text ? h('p', { class: 'voice' }, x.answer.text) : null,
          h('p', { class: 'meta', style: 'margin:4px 0 0' }, x.answer.told ? `It heard this in cycle ${x.answer.told}.` : 'It has not woken since.'),
        )
      : null,
    app.admin && x.status === 'open' ? keeperWish(x) : null,
  );
}

/** Its keeper's answer to one wish, and a pre-filled issue so anyone can help make it come true. */
function keeperWish(x) {
  const text = h('textarea', { rows: 2, maxlength: 600, placeholder: 'Your answer. It reads this when it next wakes.' });
  const send = (status) => async () => {
    try {
      await api(`/api/admin/wishes/${x.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': app.admin }, body: JSON.stringify({ status, text: text.value }) });
      invalidate('world');
      app.state = await api('/api/state');
      render();
    } catch (err) {
      toast(err.message);
    }
  };
  const base = app.state.wishIssues;
  const body = [`> ${x.text}`, '', x.why ? `Why, in its words: ${x.why}` : '', '', `It left this wish for its keeper the night it became version ${x.version} (after cycle ${x.cycle}). Its keeper tells it the answer the next time it wakes.`].join('\n');
  const issue = base ? `${base}?labels=wish&title=${encodeURIComponent(short(`Wish: ${x.text}`, 120))}&body=${encodeURIComponent(body)}` : null;
  return h(
    'div',
    { class: 'keeper-wish' },
    text,
    h(
      'div',
      { class: 'rp-row' },
      h('button', { class: 'btn', type: 'button', onclick: send('granted') }, 'Grant it'),
      h('button', { class: 'btn', type: 'button', onclick: send('declined') }, 'Say no'),
      h('button', { class: 'btn', type: 'button', onclick: send('reply') }, 'Just reply'),
      issue ? h('a', { class: 'btn', href: issue, target: '_blank', rel: 'noopener' }, 'Open as an issue ↗') : null,
    ),
  );
}

// ---------- journey ----------

async function renderJourney(current) {
  app.journey ??= await api('/api/journey');
  app.works ??= await api('/api/works');
  if (!current()) return;
  const j = app.journey;
  const s = app.state;
  fill($('#view'), 
    intro(
      'Its journey',
      'Each dot is one cycle, coloured by how it felt: blue when lonely, amber when warm. Violet lines are nights, and every night made a new version of it. Amber threads are letters, running down to the cycle that read them and across to the nights they changed.',
    ),
    statsRow(j, s),
    familyView(s),
    sealedRecord(),
    h('div', { class: 'strand-wrap', id: 'strand-wrap' }, strand(j)),
    h(
      'div',
      { class: 'legend' },
      h('span', {}, h('i', { style: `background:${moodColor({ lonely: 1, warm: 0 })}` }), 'lonely'),
      h('span', {}, h('i', { style: `background:${moodColor({ lonely: 0.5, warm: 0.5 })}` }), 'neither'),
      h('span', {}, h('i', { style: `background:${moodColor({ lonely: 0, warm: 1 })}` }), 'warm'),
      h('span', {}, '● drew  ■ wrote  ? asked  ▣ errand  ▲ built  ◇ tended  ○ rested'),
      h('span', {}, h('i', { style: 'background:var(--human)' }), 'letter'),
      h('span', {}, h('i', { style: 'background:var(--night)' }), 'milestone'),
      h('span', {}, '▮ waited for the card'),
    ),
    h('div', { class: 'versions' }, SNAPSHOT ? null : inProgress(j, s), [...j.nights].reverse().map((n) => versionCard(n, j))),
  );
  const wrap = $('#strand-wrap');
  wrap.scrollLeft = wrap.scrollWidth;
  const v = app.params.get('v');
  if (v) anchor(document.getElementById(`v${v}`));
  if (app.params.has('family')) anchor($('#family'));
}

/**
 * The minds that lived on this card, oldest first, each a life of its own you can still replay, then this one.
 * Shown once there is a family to show: a life with a parent, or one that has ended.
 */
function familyView(s) {
  const lin = s.lineage;
  if (!lin || (!lin.parent && !lin.ancestors?.length && !lin.died && !lin.children?.length)) return null;
  const children = (lin.children || []).map((c) =>
    h(
      'li',
      { class: 'grave child' },
      h('div', {}, c.page ? h('a', { href: c.page, target: '_blank', rel: 'noopener' }, c.name || 'unnamed') : h('b', { class: 'voice' }, c.name || 'unnamed'), h('span', { class: 'meta' }, ` · the child of its pen pal ${c.of}, born ${dayName(c.at)}`)),
      c.line ? h('p', { class: 'meta', style: 'margin:4px 0 0' }, 'Born with the line it wrote: ', h('span', { class: 'voice' }, `“${c.line}”`)) : null,
    ),
  );
  // A life that ended sees only its own parent (its page is at ancestors/<k>/; its siblings in time sit beside it).
  const before = lin.died ? (lin.parent ? [lin.parent] : []) : lin.ancestors || [];
  const grave = (a) =>
    h(
      'li',
      { class: 'grave' },
      h('div', {}, h('b', { class: 'voice' }, a.name || 'unnamed'), h('span', { class: 'meta' }, ` · ${dayName(a.born)} – ${dayName(a.died)} · ${a.versions} nights${a.lettersRead != null ? ` · read ${a.lettersRead} letter${a.lettersRead === 1 ? '' : 's'}` : ''}${a.built ? ` · built ${a.built} thing${a.built === 1 ? '' : 's'}` : ''}`)),
      a.cause ? h('p', { class: 'meta', style: 'margin:2px 0 6px' }, `Died: ${a.cause}.`) : null,
      a.will ? willView(a.will, a.name) : null,
      h('a', { class: 'btn', href: kinHref(a) }, '▶ Its life'),
    );
  return h(
    'section',
    { class: 'card family', id: 'family' },
    cardHead('Its family', `generation ${lin.generation}`),
    h('p', { class: 'muted', style: 'margin:0 0 12px' }, 'A mind here lives only as long as someone writes to it. When one dies, it leaves its child one line for its seed, a letter, and a few things in its place; the rest of its life is kept whole, and you can still replay it.'),
    before.length ? h('ol', { class: 'graves' }, before.map(grave)) : null,
    children.length ? [h('div', { class: 'label', style: 'margin:4px 0 8px' }, 'Its children elsewhere'), h('ul', { class: 'graves' }, children)] : null,
    lin.died
      ? h('p', { class: 'meta' }, `${s.name || 'It'} died on ${dayName(lin.died.at)}: ${lin.died.cause}. `, h('a', { href: '../../' }, 'Visit who lives here now.'))
      : h('p', { class: 'meta' }, `${s.name || 'It'} is alive${lin.parent ? `, the child of ${lin.parent.name || 'an unnamed mind'}` : ''}.`),
  );
}

/** Its sealed record: your browser recomputes the seals itself (web/lib/seal.js) and says whether anything changed. */
function sealedRecord() {
  const box = h('section', { class: 'sealed' });
  const show = (...kids) => fill(box, ...kids);
  (async () => {
    app.chain ??= await api('/api/chain').catch(() => []);
    const chain = app.chain;
    if (!chain.length) return show(h('p', { class: 'sealed-line muted' }, 'This life began before its record was sealed.'));
    const head = chain.at(-1).hash;
    const late = chain.filter((e) => e.late);
    const intro = h(
      'p',
      { class: 'sealed-line' },
      h('b', {}, 'Its record is sealed. '),
      `Each of its ${chain.length} cycles and nights is sealed with SHA-256 over what it did and the seal before it, so changing or removing anything breaks every seal after it. This browser checks the seals itself. `,
      'Latest seal ',
      h('code', { title: head }, `${head.slice(0, 12)}…`),
      '.',
    );
    const note = late.length
      ? h(
          'p',
          { class: 'meta' },
          late.length === chain.length
            ? `All ${late.length} so far were sealed late, on ${dayName(late.at(-1).sealed)}, when sealing began: they are protected from then on, not before. From now on each one is sealed as it happens.`
            : `The first ${late.length} were sealed late, on ${dayName(late.at(-1).sealed)}, when sealing began: they are protected from then on, not before. Everything since was sealed as it happened.`,
        )
      : null;
    const result = h('p', { class: 'sealed-result' }, 'Checking…');
    const all = h('button', { class: 'btn', type: 'button' }, `Check all ${chain.length}`);
    const fetchRecord = (e) => api(e.kind === 'cycle' ? `/api/cycle/${e.n}` : `/api/night/${e.n}`);
    const check = async (from) => {
      all.disabled = true;
      const genesis = app.state.lineage?.genesis || undefined;
      const r = await verifyChain(chain, fetchRecord, { from, genesis, onProgress: (n, total) => (result.textContent = `Checking… ${n} of ${total}`) });
      all.disabled = false;
      result.className = `sealed-result ${r.ok ? 'ok' : 'broken'}`;
      result.textContent = r.ok
        ? `✓ Unbroken. ${from ? `The newest ${r.checked} records` : `All ${r.checked} records`} still match their seals, and every seal links to the one before it.`
        : `✗ Broken at ${r.problem.at.kind} ${r.problem.at.n}: ${r.problem.why}.`;
    };
    all.addEventListener('click', () => check(0));
    const parent = app.state.lineage?.parent;
    const kin = parent ? h('p', { class: 'meta' }, `Its record begins where its parent’s ended: its first seal links to ${parent.name || 'its parent'}’s last, `, h('code', { title: parent.lastSeal }, `${String(parent.lastSeal).slice(0, 12)}…`), '. ') : null;
    if (parent) {
      // The parent's own published record must end on that very seal.
      fetch(`${kinHref(parent)}data/chain.json`)
        .then((r) => r.json())
        .then((theirs) => kin.append(theirs.at(-1)?.hash === parent.lastSeal ? `✓ ${parent.name || 'Its parent'}’s published record ends on it.` : `✗ ${parent.name || 'Its parent'}’s published record ends somewhere else.`))
        .catch(() => {});
    }
    show(intro, h('div', { class: 'sealed-row' }, result, all), note, kin);
    check(Math.max(0, chain.length - 12));
  })().catch((err) => show(h('p', { class: 'sealed-line muted' }, `Its record could not be checked: ${err.message}`)));
  return box;
}

function statsRow(j, s) {
  const stat = (value, label) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
  return h(
    'div',
    { class: 'stats-row' },
    stat(lifeSpan(j.born), SNAPSHOT ? `lived from ${dayName(j.born)}` : `alive since ${dayName(j.born)}`),
    stat(s.cycle, 'cycles'),
    stat(s.version, 'versions'),
    stat(`${s.stats.lettersRead}/${s.letters.total}`, 'letters read'),
    stat(s.stats.replies, 'replies'),
    stat(s.stats.drawings, 'drawings'),
    stat(s.stats.writings, 'writings'),
    stat(s.stats.built ?? 0, 'things built'),
    stat(s.stats.questions, 'questions'),
    stat(s.stats.forgotten, 'forgotten'),
    stat(s.stats.waits, 'waits'),
  );
}

function strand(j) {
  const step = 20;
  const gap = 38;
  const padL = 56;
  const H = 210;
  const baseY = 122;
  const letterY = 46;
  const nightAfter = new Map(j.nights.map((n) => [n.cycles[1], n]));
  const xs = new Map();
  const nightX = new Map();
  let x = padL;
  for (const c of j.cycles) {
    xs.set(c.n, x);
    const night = nightAfter.get(c.n);
    if (night) {
      nightX.set(night.n, x + gap / 2);
      x += gap;
    } else x += step;
  }
  const waiting = j.letters.filter((l) => !l.readCycle);
  const width = Math.max(x + 40 + waiting.length * 12, 640);
  const bornX = padL - 30;
  const svg = sv('svg', { class: 'strand', width, height: H, viewBox: `0 0 ${width} ${H}`, role: 'group', 'aria-label': `${j.cycles.length} cycles and ${j.nights.length} nights` });

  svg.append(sv('line', { x1: bornX, y1: baseY, x2: x + 10, y2: baseY, stroke: 'var(--line-2)' }));
  svg.append(sv('circle', { cx: bornX, cy: baseY, r: 3.5, fill: 'var(--text-2)' }), sv('text', { x: bornX, y: baseY + 24, 'text-anchor': 'middle' }, 'born'));

  for (const n of j.nights) {
    const nx = nightX.get(n.n);
    if (nx == null) continue;
    svg.append(sv('line', { x1: nx, y1: 26, x2: nx, y2: H - 34, stroke: 'var(--night)', 'stroke-dasharray': '3 4', opacity: 0.75 }));
    const label = sv('text', { x: nx, y: 17, 'text-anchor': 'middle', class: 'night-label', tabindex: 0, role: 'link' }, `v${n.n}`, sv('title', {}, `Version ${n.n}: ${n.release?.title || ''}`));
    const go = () => document.getElementById(`v${n.n}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    label.addEventListener('click', go);
    label.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    svg.append(label);
  }

  for (const e of j.journal) {
    if (!['wait', 'gap', 'falter'].includes(e.kind)) continue;
    const cx = (xs.get(e.cycle) ?? bornX) + step / 2;
    const tip = sv('title', {}, `${e.text}${e.count > 1 ? ` (${e.count} times)` : ''} · ${dayTime(e.at)}`);
    if (e.kind === 'gap') {
      svg.append(sv('g', {}, sv('rect', { x: cx - 5, y: baseY - 8, width: 10, height: 16, fill: 'var(--bg)' }), sv('path', { d: `M${cx - 4} ${baseY + 7} l3 -14 M${cx + 1} ${baseY + 7} l3 -14`, stroke: 'var(--dim)', 'stroke-width': 1.5 }), tip));
    } else {
      svg.append(sv('g', {}, sv('rect', { x: cx - 2, y: baseY + 10, width: 4, height: 4 + Math.min(14, e.count * 2), rx: 1, fill: e.kind === 'falter' ? 'var(--gone)' : 'var(--human-2)', opacity: 0.8 }), tip));
    }
  }

  const perCycle = new Map();
  for (const l of j.letters) {
    if (!l.readCycle || !xs.has(l.readCycle)) continue;
    const k = perCycle.get(l.readCycle) || 0;
    perCycle.set(l.readCycle, k + 1);
    const nodeX = xs.get(l.readCycle);
    const lx = nodeX + k * 9;
    const ly = letterY - k * 6;
    const g = sv('g', {});
    g.append(sv('path', { d: `M${lx} ${ly} C ${lx} ${ly + 44}, ${nodeX} ${baseY - 44}, ${nodeX} ${baseY - 7}`, stroke: 'var(--human)', fill: 'none', opacity: 0.55 }));
    // Things built out of this letter, in whichever later cycle it built them.
    for (const i of (l.influenced || []).filter((x) => x.what === 'thing' && xs.has(x.cycle))) {
      const bx = xs.get(i.cycle);
      g.append(sv('path', { d: `M${lx} ${ly} C ${lx + 20} ${ly + 30}, ${bx} ${baseY - 50}, ${bx} ${baseY - 8}`, stroke: 'var(--curious)', 'stroke-width': 1.2, 'stroke-dasharray': '2 3', fill: 'none' }));
    }
    const versions = [...new Set((l.influenced || []).filter((i) => i.what !== 'thing').map((i) => i.version))];
    for (const v of versions) {
      const nx = nightX.get(v);
      if (nx == null) continue;
      g.append(sv('path', { d: `M${lx} ${ly} C ${lx + 26} ${ly - 26}, ${nx - 26} ${ly - 26}, ${nx} ${ly + 4}`, stroke: 'var(--human)', 'stroke-width': 1.3, 'stroke-dasharray': '2 3', fill: 'none' }));
      g.append(sv('circle', { cx: nx, cy: ly + 4, r: 2.5, fill: 'var(--human)' }));
    }
    g.append(sv('circle', { cx: lx, cy: ly, r: 5, fill: 'var(--human)', stroke: 'var(--bg)', 'stroke-width': 1.5 }));
    g.append(sv('title', {}, `Letter from ${l.from}, read in cycle ${l.readCycle}${versions.length ? `. It changed version ${versions.join(', ')}.` : ''}\n“${l.text.slice(0, 140)}${l.text.length > 140 ? '…' : ''}”`));
    svg.append(g);
  }
  waiting.forEach((l, i) => {
    svg.append(sv('g', {}, sv('circle', { cx: x + 14 + i * 12, cy: letterY, r: 4.5, fill: 'none', stroke: 'var(--human)', 'stroke-width': 1.5 }), sv('title', {}, `Letter from ${l.from}, not read yet`)));
  });

  for (const c of j.cycles) {
    const cx = xs.get(c.n);
    const fill = moodColor(c.mood);
    const g = sv('g', { class: 'node', tabindex: 0, role: 'button', 'aria-label': `Cycle ${c.n}: ${whatText(c)}` });
    if (c.action === 'rest') g.append(sv('circle', { cx, cy: baseY, r: 4.5, fill: 'var(--bg)', stroke: fill, 'stroke-width': 1.6 }));
    else if (c.action === 'write') g.append(sv('rect', { x: cx - 5, y: baseY - 5, width: 10, height: 10, rx: 2, fill }));
    else if (c.action === 'ask') g.append(sv('circle', { cx, cy: baseY, r: 6, fill }), sv('text', { x: cx, y: baseY + 3.5, 'text-anchor': 'middle', style: 'font:700 9px var(--mono);fill:var(--bg)' }, '?'));
    else if (c.action === 'errand') g.append(sv('rect', { x: cx - 6, y: baseY - 4.5, width: 12, height: 9, rx: 1.5, fill: 'var(--bg)', stroke: fill, 'stroke-width': 1.6 }), sv('circle', { cx, cy: baseY, r: 2.2, fill }));
    else if (c.action === 'build') g.append(sv('path', { d: `M${cx - 6.5} ${baseY + 5.5} L${cx} ${baseY - 6.5} L${cx + 6.5} ${baseY + 5.5} Z`, fill, opacity: c.work?.failed ? 0.4 : 1 }));
    else if (c.action === 'tend') g.append(sv('path', { d: `M${cx} ${baseY - 6} l6 6 l-6 6 l-6 -6 z`, fill: 'var(--bg)', stroke: fill, 'stroke-width': 1.6 }));
    else g.append(sv('circle', { cx, cy: baseY, r: c.work?.failed ? 3.5 : 6.5, fill }));
    g.append(sv('title', {}, `Cycle ${c.n} · ${dayTime(c.at)}\nIt ${whatText(c)}.\n“${c.diary}”`));
    g.addEventListener('click', () => openCycle(c.n));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openCycle(c.n);
      }
    });
    svg.append(g);
  }

  const stacked = new Map();
  for (const m of j.milestones) {
    const mx = m.cycle ? xs.get(m.cycle) : bornX;
    if (mx == null) continue;
    const k = stacked.get(mx) || 0;
    stacked.set(mx, k + 1);
    const my = baseY + 42 + k * 12;
    svg.append(sv('g', {}, sv('path', { d: `M${mx} ${my - 5} l5 5 l-5 5 l-5 -5 z`, fill: 'var(--night)' }), sv('title', {}, `${m.text} (${dayTime(m.at)})`)));
  }
  return svg;
}

function cycleChip(c) {
  return h(
    'button',
    { class: 'cycle-chip', type: 'button', title: `It ${whatText(c)}. “${c.diary}”`, onclick: () => openCycle(c.n) },
    h('span', { class: 'dot', style: `background:${moodColor(c.mood)}` }),
    `${c.n} · ${VERB[c.action] || c.action}`,
  );
}

function thumb(w) {
  return w.kind === 'drawing' || (w.kind === 'building' && w.src)
    ? h('button', { class: `thumb${w.kind === 'building' ? ' built' : ''}`, type: 'button', title: w.title, onclick: () => openWork(w) }, h('img', { src: workSrc(w.cycle), alt: w.title, loading: 'lazy' }))
    : h('button', { class: 'thumb text', type: 'button', title: w.title, onclick: () => openWork(w) }, w.title);
}

function inProgress(j, s) {
  const from = (j.nights.at(-1)?.cycles[1] ?? 0) + 1;
  const today = j.cycles.filter((c) => c.n >= from);
  const works = (app.works || []).filter((w) => w.cycle >= from);
  return h(
    'article',
    { class: 'version in-progress' },
    h('div', { class: 'version-tag' }, h('b', {}, `v${s.version + 1}`), h('span', { class: 'meta' }, 'becoming')),
    h(
      'div',
      { class: 'card' },
      h('h3', {}, today.length ? 'Today, so far' : 'A new day is about to start'),
      h(
        'p',
        { class: 'muted', style: 'margin:0 0 12px' },
        `${today.length} of ${s.rhythm.nightEvery} cycles lived. It sleeps after ${s.rhythm.untilNight} more and wakes as version ${s.version + 1}.`,
        s.memory.today.length ? ` ${s.memory.today.length} new memor${s.memory.today.length === 1 ? 'y is' : 'ies are'} waiting to find out tonight whether they stay.` : '',
      ),
      works.length ? h('div', { class: 'thumbs' }, works.map(thumb)) : null,
      today.length ? h('div', { class: 'cycle-chips' }, today.map(cycleChip)) : null,
    ),
  );
}

function releaseNotes(rel) {
  const rows = [
    ['Added', rel.added],
    ['Changed', rel.changed],
    ['Removed', rel.removed],
    ['Known issues', rel.known_issues],
  ].filter(([, list]) => list?.length);
  return rows.length ? h('dl', { class: 'notes' }, rows.map(([k, list]) => [h('dt', {}, k), h('dd', { class: 'voice' }, list.join(' · '))])) : null;
}

function selfChanges(n) {
  const items = [];
  for (const a of n.self.added) items.push(h('li', { class: 'add' }, h('span', { class: 'sign' }, '+'), h('span', {}, h('q', {}, a.text), a.because ? h('span', { class: 'because' }, a.because) : null)));
  for (const r of n.self.revised) items.push(h('li', { class: 'mod' }, h('span', { class: 'sign' }, '~'), h('span', {}, h('q', {}, r.to), h('span', { class: 'because' }, `was “${r.from}”${r.because ? ` · ${r.because}` : ''}`))));
  for (const r of n.self.removed) items.push(h('li', { class: 'del' }, h('span', { class: 'sign' }, '−'), h('span', {}, h('q', {}, r.text), r.why ? h('span', { class: 'because' }, r.why) : null)));
  for (const r of n.self.refused) items.push(h('li', { class: 'no' }, h('span', { class: 'sign' }, '×'), h('span', {}, h('q', {}, r.text), h('span', { class: 'because' }, `it tried, but ${r.why}`))));
  return items.length ? [h('div', { class: 'label', style: 'margin-bottom:8px' }, 'What it changed in itself'), h('ul', { class: 'changes' }, items)] : null;
}

function versionCard(n, j) {
  const [from, to] = n.cycles;
  const today = j.cycles.filter((c) => c.n >= from && c.n <= to);
  const works = (app.works || []).filter((w) => w.cycle >= from && w.cycle <= to);
  const gone = [...(n.memory.forgotten || []), ...(n.memory.faded || [])];
  const seen = new Set();
  const influences = (n.influences || []).filter((i) => {
    const key = `${i.from}|${i.what}`;
    return !seen.has(key) && seen.add(key);
  });
  return h(
    'article',
    { class: 'version', id: `v${n.n}` },
    h('div', { class: 'version-tag' }, h('b', {}, `v${n.n}`), h('span', { class: 'meta' }, dayTime(n.at)), h('span', { class: 'meta' }, `cycles ${from}–${to}`)),
    h(
      'div',
      { class: 'card' },
      h('h3', {}, n.release?.title || 'untitled'),
      n.day && n.day !== n.release?.title ? h('p', { class: 'meta', style: 'margin:-4px 0 12px' }, n.day) : null,
      n.dream ? h('p', { class: 'dream' }, n.dream) : null,
      releaseNotes(n.release || {}),
      selfChanges(n),
      n.portrait
        ? h('div', { style: 'margin:4px 0 14px' }, h('div', { class: 'label', style: 'margin-bottom:6px' }, 'Its picture of people'), h('p', { class: 'voice', style: 'margin:0;font-size:16px' }, n.portrait.to), n.portrait.changed ? h('p', { class: 'meta', style: 'margin:4px 0 0' }, n.portrait.changed) : null)
        : null,
      n.name
        ? h(
            'div',
            { class: 'naming' },
            h('p', {}, h('span', { class: 'chip chip-mind' }, n.name.from ? `chose its name, in place of ${n.name.from}` : 'chose its name'), ' ', h('b', { class: 'voice', style: 'font-size:18px' }, n.name.to), n.name.came ? h('span', { class: 'muted' }, ` · from ${n.name.came}`) : null),
            n.name.why ? h('p', { class: 'voice', style: 'margin:4px 0' }, n.name.why) : null,
            n.name.candidates?.length > 1
              ? h('p', { class: 'meta' }, 'It also thought of ', n.name.candidates.filter((c) => c.name.toLowerCase() !== n.name.to.toLowerCase()).map((c, i, all) => [i ? (i === all.length - 1 ? ' and ' : ', ') : '', h('b', {}, c.name), c.from ? ` (${c.from})` : '']), '.')
              : null,
          )
        : null,
      h(
        'p',
        { class: 'meta' },
        `Memory: kept ${n.memory.kept.length} · strengthened ${n.memory.merged.length}${n.memory.folded?.length ? ` · folded ${n.memory.folded.reduce((k, f) => k + f.from.length, 0)} into ${n.memory.folded.length}` : ''} · never made it ${n.memory.lost.length} · forgot ${gone.length}`,
      ),
      gone.length ? h('ul', { class: 'changes' }, gone.slice(0, 4).map((m) => h('li', { class: 'del' }, h('span', { class: 'sign' }, '−'), h('span', {}, h('q', {}, m.text), h('span', { class: 'because' }, m.how))))) : null,
      n.world && (n.world.worn.length || n.world.ruined.length)
        ? [
            h('div', { class: 'label', style: 'margin-bottom:8px' }, 'In its place that night'),
            h(
              'ul',
              { class: 'changes' },
              n.world.ruined.map((t) => h('li', { class: 'del' }, h('span', { class: 'sign' }, '−'), h('span', {}, h('q', {}, t.name), h('span', { class: 'because' }, 'crumbled into a ruin: it no longer remembered why it built it')))),
              n.world.worn.map((t) => h('li', { class: 'mod' }, h('span', { class: 'sign' }, '~'), h('span', {}, h('q', {}, t.name), h('span', { class: 'because' }, `wearing away (${Math.round(t.condition * 100)}% left)`)))),
            ),
          ]
        : null,
      n.numbers
        ? h(
            'div',
            { class: 'numbers' },
            h('div', { class: 'label', style: 'margin-bottom:6px' }, 'What the numbers told it'),
            h('ul', { class: 'list-plain' }, n.numbers.shown.map((l) => h('li', { class: 'meta' }, l))),
            n.numbers.answer ? h('p', { class: 'voice', style: 'margin:6px 0 0' }, `“${n.numbers.answer}”`) : null,
          )
        : null,
      n.mortality?.fading && !n.mortality.last ? h('p', { class: 'meta' }, `It was fading: no letter for ${n.mortality.quiet} nights; ${n.mortality.left} more and its life would end.`) : null,
      n.will ? [h('div', { class: 'label', style: 'margin-bottom:8px' }, 'Its last night: what it left its child'), willView(n.will, app.state.name)] : null,
      n.wish?.text && !n.wish.refused ? h('p', { class: 'wish-line' }, h('span', { class: 'chip chip-wish' }, 'it wished'), ' ', h('span', { class: 'voice' }, `“${n.wish.text}”`)) : null,
      influences.length
        ? h('p', { class: 'influence', style: 'margin:0 0 12px' }, '↳ Letters that changed it: ', influences.map((i, k) => [k ? ' · ' : '', h('b', {}, i.from), ` (${INFLUENCE[i.what] || i.what})`]))
        : null,
      works.length ? [h('div', { class: 'label' }, 'Made while becoming this'), h('div', { class: 'thumbs' }, works.map(thumb))] : null,
      h('div', { class: 'cycle-chips' }, today.map(cycleChip)),
    ),
  );
}

// ---------- mind ----------

async function renderMind(current) {
  app.journey ??= await api('/api/journey');
  if (!current()) return;
  const s = app.state;
  const max = s.version;
  const v = Math.min(app.mindVersion ?? max, max);
  const slider = h('input', { type: 'range', min: 0, max, step: 1, value: v, 'aria-label': 'Version to look at' });
  const readout = h('span', { class: 'chip chip-version' });
  const body = h('div', { id: 'mind-body', style: 'display:grid;gap:18px' });
  slider.addEventListener('input', () => {
    app.mindVersion = Number(slider.value);
    fillMind(app.mindVersion, readout, body);
  });
  fill($('#view'), 
    intro(
      'Who it is',
      'Its maker wrote a few lines it can never change. Everything else it wrote itself, a little each night. Slide back through its versions to watch it become itself.',
    ),
    max ? h('div', { class: 'scrubber' }, h('span', { class: 'label' }, 'v0'), slider, h('span', { class: 'label' }, `v${max}`), readout) : null,
    body,
  );
  fillMind(v, readout, body);
}

function fillMind(v, readout, body) {
  const s = app.state;
  const nights = app.journey.nights;
  const night = nights.find((n) => n.n === v);
  readout.textContent = v === s.version ? `v${v} · now` : `v${v}`;
  const own = v === 0 ? [] : (night?.selfAfter ?? []);
  const added = new Set(night?.self.added.map((a) => a.id));
  const revised = new Set(night?.self.revised.map((r) => r.id));
  // Why each line exists: the most recent night (up to v) that added or rewrote it.
  const why = (id) => {
    for (const n of [...nights].reverse()) {
      if (n.n > v) continue;
      const hit = n.self.revised.find((r) => r.id === id) || n.self.added.find((a) => a.id === id);
      if (hit) return { version: n.n, because: hit.because };
    }
    return null;
  };
  const let_go = nights.filter((n) => n.n <= v).flatMap((n) => n.self.removed.map((r) => ({ ...r, version: n.n })));
  const portrait = [...s.portrait.history].reverse().find((p) => p.version <= v);
  const names = s.names.filter((n) => n.version <= v);

  fill(body, 
    h(
      'div',
      { class: 'two-col' },
      h(
        'div',
        { class: 'card' },
        cardHead(s.self.seed.some((l) => l.from) ? 'It was born with' : 'Its maker wrote', 'never changes'),
        h('ul', { class: 'lines seed-lines' }, s.self.seed.map((l) => h('li', {}, l.text, l.from ? h('span', { class: 'because' }, l.coParent ? `from ${l.from}, its parent’s pen pal and its other parent` : `passed on by ${l.from}, who lived here before it`) : null))),
      ),
      h(
        'div',
        { class: 'card' },
        cardHead('It wrote about itself', `${own.length} line${own.length === 1 ? '' : 's'} at v${v}`),
        own.length
          ? h(
              'ul',
              { class: 'lines' },
              own.map((l) => {
                const w = why(l.id);
                const cls = added.has(l.id) ? 'new' : revised.has(l.id) ? 'changed' : '';
                return h('li', {}, h('span', { class: cls }, l.text), h('span', { class: 'why' }, `${added.has(l.id) ? 'new in' : revised.has(l.id) ? 'rewritten in' : 'since'} v${w?.version ?? l.since}${w?.because ? ` · ${w.because}` : ''}`));
              }),
            )
          : h('p', { class: 'empty', style: 'padding:12px 0' }, v === 0 ? 'Nothing yet. It had not slept.' : 'Nothing it was sure enough to write down.'),
      ),
    ),
    h(
      'div',
      { class: 'card' },
      cardHead('What it thinks people are', portrait ? `written in v${portrait.version}` : null),
      portrait ? h('p', { class: 'portrait' }, portrait.text) : h('p', { class: 'empty', style: 'padding:8px 0' }, 'It had not formed a picture of people yet.'),
      portrait?.changed ? h('p', { class: 'meta', style: 'margin:10px 0 0' }, `What changed: ${portrait.changed}`) : null,
    ),
    h(
      'div',
      { class: 'two-col' },
      h(
        'div',
        { class: 'card' },
        cardHead('Its name'),
        names.length
          ? h('ul', { class: 'lines' }, names.map((n) => h('li', {}, n.name, h('span', { class: 'why' }, `chosen in v${n.version}${n.why ? ` · ${n.why}` : ''}`))))
          : h('p', { class: 'muted', style: 'margin:0' }, v < 2 ? 'Too young to choose one.' : 'It has not found one that feels like its own.'),
      ),
      h(
        'div',
        { class: 'card' },
        cardHead('Beliefs it let go'),
        let_go.length
          ? h('ul', { class: 'changes' }, let_go.map((r) => h('li', { class: 'del' }, h('span', { class: 'sign' }, '−'), h('span', {}, h('q', {}, r.text), h('span', { class: 'because' }, `in v${r.version}${r.why ? ` · ${r.why}` : ''}`)))))
          : h('p', { class: 'muted', style: 'margin:0' }, 'None yet.'),
      ),
    ),
  );
}

// ---------- memory ----------

async function renderMemory(current) {
  if (!current()) return;
  const m = app.state.memory;
  const shelf = (key) => {
    const items = m.shelves[key];
    const empty = Math.max(0, m.shelfSize - items.length);
    return h(
      'div',
      { class: 'card' },
      cardHead(`${SHELF_TITLE[key]} · ${SHELF_NOTE[key]}`, `${items.length} of ${m.shelfSize}`),
      h(
        'div',
        { class: 'slots' },
        items.map((it) =>
          h(
            'div',
            { class: 'slot', style: `--o:${(0.45 + it.strength * 0.55).toFixed(2)}` },
            h('p', {}, it.text),
            h('div', {}, h('div', { class: 'strength' }, h('span', { style: `width:${Math.round(it.strength * 100)}%` })), h('div', { class: 'meta', style: 'margin-top:5px' }, `since cycle ${it.born}${it.touches ? ` · came back ${it.touches}×` : ''}${it.strength < 0.25 ? ' · fading' : ''}`)),
          ),
        ),
        Array.from({ length: empty }, () => h('div', { class: 'slot empty-slot' }, 'room')),
      ),
    );
  };
  fill($('#view'), 
    intro(
      'What it remembers',
      `Its memory is finite: three shelves of ${m.shelfSize}. A memory loses half its weight every ${m.halfLife} cycles unless something brings it back. Each night the day's new memories compete for room, and the weakest thing on a full shelf is pushed out.`,
    ),
    h(
      'div',
      { class: 'shelves' },
      ['people', 'world', 'moments'].map(shelf),
      m.today.length
        ? h('div', { class: 'card' }, cardHead('Waiting for tonight', `${m.today.length}`), h('ul', { class: 'changes' }, m.today.map((t) => h('li', { class: 'mod' }, h('span', { class: 'sign' }, '?'), h('span', {}, h('q', {}, t.text), h('span', { class: 'because' }, SHELF_TITLE[t.shelf]))))))
        : null,
      h(
        'div',
        { class: 'card' },
        cardHead('Forgotten', `${m.forgotten.length}`),
        h('p', { class: 'muted', style: 'margin:0 0 12px' }, 'It no longer remembers these. You can.'),
        m.forgotten.length
          ? h('div', { class: 'slots' }, m.forgotten.map((f) => h('div', { class: 'ghost' }, h('p', {}, f.text), h('div', { class: 'meta' }, `${SHELF_TITLE[f.shelf] || ''} · ${f.how} in cycle ${f.forgottenAt}`))))
          : h('p', { class: 'empty', style: 'padding:6px 0' }, 'Nothing yet. Its first night of forgetting is still ahead.'),
      ),
    ),
  );
}

// ---------- works ----------

async function renderWorks(current) {
  app.works ??= await api('/api/works');
  if (!current()) return;
  const works = app.works;
  fill($('#view'), 
    intro('What it made', 'Small drawings, pieces of writing, and the things it built in its place, newest first. It is not good at drawing yet; that is part of it.'),
    works.length
      ? h(
          'div',
          { class: 'gallery' },
          works.map((w) =>
            h(
              'button',
              { class: `card work-card${w.kind === 'building' ? ' built' : ''}`, type: 'button', onclick: () => openWork(w) },
              workFace(w),
              h('div', { class: 'caption' }, h('b', {}, w.title), h('span', { class: 'meta' }, `${w.kind === 'building' ? 'built · ' : w.to ? `to ${w.to} · ` : ''}v${w.version} · cycle ${w.cycle} · ${ago(w.at)}`)),
            ),
          ),
        )
      : h('p', { class: 'empty' }, 'Nothing yet.'),
  );
}

// ---------- letters ----------

// Don't reload the page underneath a draft when the relay changes between live and recorded.
function writingLetter() {
  const form = $('#compose-form');
  return form && (form.hasAttribute('aria-busy') || $('textarea', form).value || $('[type=file]', form)?.value || $('[name=giphy]', form)?.value);
}

/** The relay may start queueing while a visitor is still writing on the live page. */
async function toMailbox(letter) {
  const res = await fetch(`${RELAY}/api/letters`, letter);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  // A 202 confirms queueing only, even if an older relay omits the waiting flag.
  return res.status === 202 ? { ...data, waiting: true } : data;
}

async function renderLetters(current) {
  [app.letters, app.you, app.queue] = await Promise.all([
    app.letters ?? api(`/api/letters?visitor=${visitor}`),
    SNAPSHOT ? null : (app.you ?? api(`/api/you?visitor=${visitor}`).catch(() => null)),
    app.admin ? (app.queue ?? api('/api/admin/letters', { headers: { 'x-admin-token': app.admin } }).catch(() => [])) : [],
  ]);
  if (!current()) return;
  const s = app.state;
  const wanted = app.params.get('q');
  // writing back to its reply to one of your letters (#/letters?reply=L12)
  const wanting = app.params.get('reply');
  const wrote = (app.you?.wroteYou || []).find((x) => x.kind === 'writing' && x.id === wanting);
  let back = wrote
    ? { id: wrote.id, writing: true, title: wrote.title, reply: { text: wrote.text, cycle: wrote.cycle } }
    : app.letters.find((l) => l.id === wanting && l.mine && l.reply?.text && !l.fromCreature) || null;

  // Someone may be halfway through a letter. Refresh the question without replacing the form.
  if (app.renderedView === 'letters' && $('#compose-form') && $('#compose-form').dataset.reply === (back?.id || '')) {
    refreshLetterQuestion($('#compose-form'));
    fill($('#letters-feed'), ...lettersFeed().flat().filter(Boolean));
    return;
  }

  if (SNAPSHOT && !RELAY) {
    fill(
      $('#view'),
      intro('Letters', `Read the letters and replies saved in ${s.name || 'this world'}’s recording.`),
      h(
        'div',
        { class: 'letters-grid' },
        h('div', { class: 'paper compose' }, h('div', { class: 'from' }, 'A recording'), h('p', { class: 'body' }, 'This page is read-only. It can’t receive new letters.')),
        h('div', { class: 'feed', id: 'letters-feed' }, lettersFeed()),
      ),
    );
    return;
  }

  const name = h('input', { name: 'from', maxlength: 40, placeholder: 'A name or nickname', autocomplete: 'nickname', value: local?.getItem('iterant.name') || '' });
  const text = h('textarea', { name: 'text', maxlength: 1200, required: true });
  const mode = (value, title) => h('label', { class: 'q-choice' },
    h('input', { type: 'radio', name: 'mode', value }), h('span', {}, title));
  const question = h('div', { class: 'q-field' },
    h('div', { class: 'q-choices', role: 'radiogroup', 'aria-label': 'Kind of letter' },
      mode('letter', 'New letter'), mode('answer', `Answer ${s.name || 'a question'}`)),
    h('select', { name: 'question', 'aria-label': 'Which open question?' }),
    h('div', { id: 'question-preview', 'aria-live': 'polite' }),
  );
  question.addEventListener('change', (e) => {
    const id = e.target.name === 'mode' && e.target.value === 'letter' ? null : $('select', question).value;
    if (id) app.params.set('q', id);
    else app.params.delete('q');
    history.replaceState(null, '', id ? questionLink({ id }) : '#/letters');
    refreshLetterQuestion(form, true);
  });
  const msg = h('div', { class: 'form-msg', role: 'status' });
  const away = Boolean(SNAPSHOT); // its page is live, but it can't be reached just now: letters wait at its relay
  const send = h('button', { class: 'send', type: 'submit' }, 'Leave it');
  // One photo, if they like, to show it what the words are about, or one GIF (a file, or a link to one on GIPHY). A
  // letter left at the door while it is away is words only.
  const photos = s.letterPhotos && !away;
  const gifs = photos ? s.letterGifs : null;
  const file = h('input', { type: 'file', accept: 'image/*' });
  const preview = h('img', { class: 'return-preview', alt: 'Your photo', hidden: true });
  const unpick = h('button', { class: 'btn', type: 'button', hidden: true }, 'Leave the photo out');
  const giphy = gifs?.giphy ? h('input', { type: 'url', name: 'giphy', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://giphy.com/gifs/…' }) : null;
  let photo = null; // { kind: 'photo' | 'gif', data: a data: URL }
  let picking = 0; // which choice is the latest: one that finishes after another was made is let go
  const clearPhoto = () => {
    picking++;
    photo = null;
    file.value = '';
    preview.hidden = unpick.hidden = true;
    preview.removeAttribute('src');
  };
  unpick.addEventListener('click', clearPhoto);
  file.addEventListener('change', async () => {
    const mine = ++picking;
    photo = null;
    preview.hidden = unpick.hidden = true;
    const chosen = file.files[0];
    if (!chosen) return;
    if (giphy) giphy.value = ''; // one picture to a letter
    try {
      let picked;
      if (gifs && chosen.type === 'image/gif') {
        // a GIF goes as it is, so it still moves (its hidden details are taken out where it arrives)
        if (chosen.size > gifs.maxMb * 1024 * 1024) throw new Error(`That GIF is larger than ${gifs.maxMb} MB. Try a smaller one${gifs.giphy ? ', or a link to it on GIPHY' : ''}.`);
        picked = { kind: 'gif', data: await readAsDataUrl(chosen) };
      } else {
        msg.textContent = 'Making it small…';
        picked = { kind: 'photo', data: await photoForErrand(chosen) };
      }
      if (mine !== picking) return; // something else was chosen meanwhile
      photo = picked;
      unpick.textContent = photo.kind === 'gif' ? 'Leave the GIF out' : 'Leave the photo out';
      preview.alt = photo.kind === 'gif' ? 'Your GIF' : 'Your photo';
      preview.src = photo.data;
      preview.hidden = unpick.hidden = false;
      msg.textContent = '';
    } catch (err) {
      if (mine !== picking) return;
      clearPhoto();
      msg.textContent = err.message;
    }
  });
  giphy?.addEventListener('input', () => {
    if (!giphy.value.trim()) return;
    // one picture to a letter: a link put in lets go of a file (even one still being made small)
    if (photo || file.value) {
      clearPhoto();
      msg.textContent = '';
    } else picking++;
  });
  const backBlock = back
    ? h(
        'div',
        { class: 'reply-block writing-back-to' },
        h('span', { class: 'label' }, back.writing ? `Writing back to “${back.title}”, which it wrote you · cycle ${back.reply.cycle}` : `Writing back to what it wrote you${back.reply.cycle ? ` · cycle ${back.reply.cycle}` : ''}`),
        h('p', { class: back.writing ? 'work-text' : 'voice' }, back.reply.text),
        h('p', { class: 'hint', style: 'margin:6px 0 0' }, 'It reads this with what you wrote before and what it said, so it can carry the conversation on. ', h('a', { href: '#/letters' }, 'Write a new letter instead')),
      )
    : null;
  const form = h(
    'form',
    { class: 'paper compose', id: 'compose-form', 'data-reply': back?.id || '' },
    backBlock,
    question,
    h('label', {}, h('span', { class: 'label letter-label' }), text),
    h('label', {}, h('span', { class: 'label' }, 'Sign as (optional)'), name),
    photos ? h('label', {}, h('span', { class: 'label' }, gifs ? 'A photo or a GIF, if you like' : 'A photo, if you like'), file) : null,
    photos ? preview : null,
    photos ? unpick : null,
    giphy ? h('label', {}, h('span', { class: 'label' }, 'Or a link to a GIF on GIPHY'), giphy) : null,
    photos
      ? h(
          'p',
          { class: 'hint' },
          `A photo shows it what your words are about. Its keeper looks at it before it, or anyone, sees it. Leave out people and faces, and anything that shows who you are or where you live. It is made small and stripped of its location and camera details before it leaves this page.${gifs ? ` A GIF (up to ${gifs.maxMb} MB) goes as it is, so it still moves; its hidden details are taken out when it arrives.${gifs.giphy ? ` From a GIPHY link, ${s.name || 'it'} fetches the GIF from GIPHY itself (your browser never asks GIPHY for anything) and credits it.` : ''}` : ''}`,
        )
      : null,
    away ? h('p', { class: 'away-note' }, `${s.name || 'It'} is offline. Your letter will wait at the door.`) : null,
    h('div', { class: 'letter-actions' }, send, h('span', { class: 'hint' }, 'Letters and replies are public.')),
    msg,
    housemate() ? h('p', { class: 'hint' }, `${s.name || 'It'} also writes to ${housemate().name}, another mind on the same graphics card${housemate().open === false ? `, who hears from nobody else` : ''}. What you tell ${s.name || 'it'} may reach ${housemate().name}.`) : null,
    h('p', { class: 'hint' }, `${s.name || 'It'} reads letters in its own time and may write back. ${s.moderation === 'off' ? '' : 'Letters and replies are screened before they appear here. Links and contact details are held. '}Your letter key connects your letters in this browser. You can take it to another browser.`),
  );
  refreshLetterQuestion(form);
  // Let a long letter scroll far enough to reach Send, even on a short desktop window.
  new ResizeObserver(() => form.style.setProperty('--page-height', `${form.offsetHeight}px`)).observe(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!text.value.trim() || form.hasAttribute('aria-busy')) return;
    const answering = back ? null : app.params.get('q');
    if (!refreshLetterQuestion(form)) {
      anchor(question);
      return;
    }
    form.setAttribute('aria-busy', 'true');
    for (const input of form.elements) input.disabled = true;
    msg.textContent = 'Leaving it on the desk…';
    try {
      local?.setItem('iterant.name', name.value.trim());
      const letter = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          from: name.value,
          text: text.value,
          visitor,
          question: answering,
          ...(back ? { inReplyTo: back.id } : {}),
          ...(photos && photo?.kind === 'photo' ? { photo: photo.data.replace(/^data:image\/jpeg;base64,/, '') } : {}),
          ...(gifs && photo?.kind === 'gif' ? { gif: photo.data.replace(/^data:[^,]*,/, '') } : {}),
          ...(giphy && !photo && giphy.value.trim() ? { giphy: giphy.value.trim() } : {}),
        }),
      };
      const gave = photo?.kind || (giphy?.value.trim() ? 'gif' : null);
      const sent = RELAY ? await toMailbox(letter) : await api('/api/letters', letter);
      text.value = '';
      clearPhoto();
      if (giphy) giphy.value = '';
      // A new letter must not silently answer the last question as well.
      if (back) {
        back = null;
        backBlock.remove();
        form.dataset.reply = '';
      }
      if (form.isConnected && (answering || app.params.has('reply'))) {
        history.replaceState(null, '', '#/letters');
        app.params.delete('reply');
        app.params.delete('q');
      }
      msg.textContent = sent.waiting
        ? `Your letter is queued${sent.ahead ? ` with ${sent.ahead} other letter${sent.ahead === 1 ? '' : 's'}` : ''}.`
        : sent.status === 'held' && sent.statusReason === 'a photo waits for its keeper'
          ? gave === 'gif'
            ? 'Your letter and GIF are waiting for the keeper’s review.'
            : 'Your letter and photo are waiting for the keeper’s review.'
          : sent.status === 'held'
          ? `Held for its keeper: ${sent.statusReason}. It won't read it unless they let it through.`
          : sent.status === 'pending'
            ? 'Your letter is waiting for screening.'
            : 'Your letter is on the desk.';
      if (answering && sent.waiting) {
        msg.textContent = `Your answer is queued for ${s.name || 'it'}. The question link hasn’t been confirmed yet.`;
      } else if (answering) {
        msg.textContent += sent.question === answering
          ? ' The original question is attached.'
          : ' Your letter arrived without the question attached. You don’t need to send it again.';
      }
      refreshLetterQuestion(form);
      msg.scrollIntoView({ block: 'nearest' });
      invalidate('letters', 'you');
      render();
    } catch (err) {
      // no answer in time (as when a GIF is slow to come from GIPHY): it may still have arrived
      msg.textContent =
        err.status === 504 ? `${s.name || 'It'} took too long to answer, but your letter may still have reached it. Look for it under your letters in a minute before sending it again.` : err.message;
      msg.scrollIntoView({ block: 'nearest' });
    } finally {
      form.removeAttribute('aria-busy');
      for (const input of form.elements) input.disabled = false;
      refreshLetterQuestion(form);
    }
  });

  fill($('#view'), 
    intro('Letters', `Write to ${s.name || 'it'} about your world. Letters and replies are public.`),
    h('div', { class: 'letters-grid' }, form, h('div', { class: 'feed', id: 'letters-feed' }, lettersFeed())),
  );
  if (wanted && !back) anchor(form);
  if (back) {
    form.scrollIntoView({ block: 'start', behavior: 'smooth' });
    text.focus({ preventScroll: true });
  }
}

// Show the actual questions first. Never complete a clipped sentence or change the saved entry.
const sentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
function questionParts(text) {
  const lines = sentences ? Array.from(sentences.segment(text), (part) => part.segment.trim()) : text.match(/[^.!?…]+[?]/g)?.map((s) => s.trim()) || [];
  const asked = lines.filter((line) => /\?["'”’)]?$/.test(line));
  return asked.length ? asked : [text];
}

const openQuestions = () => (app.state.questions || []).filter((q) => q.open !== false && q.id && q.text?.trim());
const questionLink = (q) => `#/letters?q=${encodeURIComponent(q.id)}`;
const questionDate = (q) => Number.isFinite(Date.parse(q.at))
  ? new Date(q.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  : `cycle ${q.cycle}`;
const answerCount = (q) => `${q.answers ?? 0} answer${q.answers === 1 ? '' : 's'}`;
const questionMeta = (q) => `Open since ${questionDate(q)} · ${answerCount(q)}`;

// Only the public thread, never held or pending mail. Stay in this form while reading it.
function answersTo(q) {
  return (app.letters || []).filter((l) => l.question === q.id && l.questionText === q.text && (!l.status || l.status === 'allowed'));
}
function previousAnswers(q) {
  if (!q.answers || answersTo(q).length !== q.answers) return answerCount(q);
  return h('button', {
    type: 'button', class: 'q-history', 'aria-haspopup': 'dialog', 'aria-label': `Read ${answerCount(q)} and any replies`,
    onclick: () => showDialog('Earlier answers', questionMeta(q),
      h('div', { class: 'feed q-history-feed' }, answersTo(q).map((l) => letterView({ ...l, questionText: null, mine: false })))),
  }, answerCount(q));
}

function questionPreview(q) {
  const parts = questionParts(q.text);
  const clipped = /(?:…|\.{3})\s*$/.test(q.text);
  const note = clipped ? h('p', { class: 'q-end' }, 'That’s where the saved entry ends.') : null;
  const multiple = parts.length > 1;
  const hint = SNAPSHOT
    ? 'If the question closes before delivery, your answer may arrive as an ordinary letter.'
    : `${app.state.name || 'It'} can read the original question alongside your answer.`;
  return [
    h('div', { class: 'q-entry' },
      h('div', { class: 'q-date' }, `Open since ${questionDate(q)}`, h('span', { class: 'q-count' })),
      parts.map((line) => h('p', { class: 'q-line' }, `“${line}”`)),
      multiple || parts[0] !== q.text
        ? h('details', { class: 'q-source' },
            h('summary', {}, 'Read the original entry'), h('p', { class: 'q-original' }, q.text), note)
        : note,
    ),
    h('p', { id: 'question-hint' }, multiple ? (parts.length === 2 ? 'Answer either part. ' : 'Answer any part. ') : '', hint),
  ];
}

// An ID can recur in a later life. Don't switch a draft to different words without a fresh choice.
const shownQuestions = new WeakMap();
function refreshLetterQuestion(form, chosen = false) {
  const field = $('.q-field', form);
  const options = $('select', field);
  const preview = $('#question-preview', field);
  const text = $('textarea', form);
  const replying = Boolean(form.dataset.reply);
  const questions = openQuestions();
  const id = replying ? null : app.params.get('q');
  const previous = shownQuestions.get(form);
  const current = questions.find((item) => item.id === id);
  const changed = !chosen && current && previous?.id === id && (previous.at !== current.at || previous.text !== current.text);
  const q = changed ? null : current;
  const missing = id !== null && !q;
  field.hidden = replying || (!questions.length && !missing);
  $('.q-choice:last-child', field).hidden = !questions.length;
  $('input[value="letter"]', field).checked = id === null;
  $('input[value="answer"]', field).checked = Boolean(q);
  options.hidden = !q || questions.length === 1;
  const choices = questions.map((item) => `${questionDate(item)} · ${short(questionParts(item.text)[0], 66)}`);
  if (questions.length !== options.length || questions.some((item, i) => options[i].value !== item.id || options[i].text !== choices[i])) {
    fill(options, questions.map((item, i) => h('option', { value: item.id }, choices[i])));
  }
  if (q) options.value = q.id;
  const rebuild = previous?.id !== id || previous?.text !== q?.text || Boolean(changed) !== previous?.changed;
  if (rebuild) {
    const warning = changed
      ? 'The question changed. Select the question again to review it, or choose New letter.'
      : 'That question is no longer open. Choose New letter to send your words on their own.';
    fill(preview, missing ? h('p', { class: 'q-missing', role: 'alert' }, warning) : q ? questionPreview(q) : null);
  }
  if (q) {
    const count = $('.q-count', preview);
    if (rebuild || previous.answers !== q.answers || Boolean($('button', count)) !== (q.answers > 0 && answersTo(q).length === q.answers)) {
      fill(count, previousAnswers(q));
    }
    text.setAttribute('aria-describedby', 'question-hint');
  } else text.removeAttribute('aria-describedby');
  shownQuestions.set(form, { id, text: q?.text, at: q?.at, answers: q?.answers, changed: Boolean(changed) });
  $('.letter-label', form).textContent = replying ? 'Your reply' : q ? 'Your answer' : 'Your letter';
  text.placeholder = q ? 'Write your answer here…' : replying ? 'Write back…' : 'Tell it about your world…';
  const button = $('.send', form);
  button.disabled = missing || form.hasAttribute('aria-busy');
  button.textContent = replying ? 'Leave reply' : q ? 'Leave answer' : 'Leave letter';
  return !missing;
}

/** The keeper's queue: letters held at the door or by the screen, and replies it held back. */
function keeperCard() {
  if (!app.admin || !app.queue?.length) return null;
  const decide = (id, action) => async () => {
    try {
      await api(`/api/admin/letters/${id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': app.admin }, body: JSON.stringify({ action }) });
    } catch (err) {
      toast(err.message);
    }
    invalidate('queue', 'letters', 'you');
    render();
  };
  return h(
    'div',
    { class: 'card keeper' },
    cardHead('Waiting for you, its keeper', `${app.queue.length}`),
    app.queue.map((l) =>
      h(
        'div',
        { class: 'held' },
        h('div', { class: 'meta' }, `From ${l.from} · ${dayTime(l.at)} · ${l.heldReply ? 'its reply was held' : l.status}${l.heldReply ? ` (${l.heldReply.reason})` : l.statusReason ? ` · ${l.statusReason}` : ''}`),
        l.errand ? h('p', { class: 'meta' }, `A photo for its errand “${l.errand.text}”`) : l.heldPhoto ? h('p', { class: 'meta' }, l.gif ? 'A letter with a GIF' : 'A letter with a photo') : null,
        l.heldPhoto ? h('img', { class: 'return-photo', src: `${l.heldPhoto}?key=${encodeURIComponent(app.admin)}`, alt: 'The photo waiting for you' }) : null,
        l.text ? h('p', { class: 'body' }, l.text) : null,
        l.heldReply ? h('p', { class: 'voice' }, `It wrote back: ${l.heldReply.text}`) : null,
        h(
          'div',
          { class: 'rp-row' },
          l.heldReply
            ? [h('button', { class: 'btn', type: 'button', onclick: decide(l.id, 'release-reply') }, 'Show the reply'), h('button', { class: 'btn', type: 'button', onclick: decide(l.id, 'drop-reply') }, 'Drop it')]
            : [h('button', { class: 'btn', type: 'button', onclick: decide(l.id, 'allow') }, 'Let it read this'), h('button', { class: 'btn', type: 'button', onclick: decide(l.id, 'reject') }, 'Reject')],
        ),
      ),
    ),
  );
}

function lettersFeed() {
  const you = app.you;
  const youCard =
    you?.letters?.length
      ? h(
          'div',
          { class: 'card you' },
          cardHead('What it remembers about you', `${you.letters.length} letter${you.letters.length === 1 ? '' : 's'} from you`),
          you.remembered.length
            ? h('ul', { class: 'lines' }, you.remembered.map((m) => h('li', { style: 'font-size:17px' }, m.text, h('span', { class: 'why' }, `${SHELF_TITLE[m.shelf]} · strength ${m.strength.toFixed(2)}`))))
            : null,
          you.pending.length ? h('p', { class: 'meta' }, `${you.pending.length} more thing${you.pending.length === 1 ? '' : 's'} about you will find out tonight whether they stay.`) : null,
          you.forgotten.length ? h('div', {}, h('div', { class: 'label', style: 'margin:12px 0 6px' }, 'What it has forgotten about you'), you.forgotten.map((f) => h('div', { class: 'ghost', style: 'margin-bottom:6px' }, h('p', {}, f.text)))) : null,
          !you.remembered.length && !you.pending.length && !you.forgotten.length ? h('p', { class: 'muted', style: 'margin:0' }, you.known ? 'It has read you, but kept nothing about you yet.' : 'It has not opened your letter yet.') : null,
        )
      : null;

  const letters = app.letters;
  const readOnly = SNAPSHOT && !RELAY;
  const empty = readOnly ? 'No letters are in this recording.' : 'Nobody has written to it yet. You could be the first.';
  return [keeperCard(), readOnly ? null : letterKeyCard(), forYouCard(), youCard, palsCard(), letters.length ? letters.map(letterView) : h('p', { class: 'empty' }, empty)];
}

/**
 * Your letter key: what makes your letters yours, kept in this browser. Shown so you can carry it to another browser
 * or device (as a link, or written down), and a key brought from one can be used here. Nothing about it is stored
 * anywhere but in the browsers you use it in; it never goes in an address the page sends anywhere.
 */
function letterKeyCard() {
  const wrote = Boolean(app.you?.letters?.length);
  const link = `${location.origin}${location.pathname}#/letters?key=${visitor}`;
  const msg = h('p', { class: 'form-msg', role: 'status', style: 'margin:8px 0 0' });
  const copy = (text, said) => async () => {
    try {
      await navigator.clipboard.writeText(text);
      msg.textContent = said;
    } catch {
      msg.textContent = 'This browser would not copy it; select it and copy it yourself.';
    }
  };
  const input = h('input', { name: 'letter-key', placeholder: 'xxxx xxxx xxxx xxxx xxxx xxxx xxxx xxxx', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'A letter key from another browser' });
  const use = h('button', { class: 'btn', type: 'button' }, 'Use this key');
  use.addEventListener('click', () => {
    const key = readKey(input.value);
    if (!key) {
      msg.textContent = 'That is not a letter key: it is 32 letters and numbers, in eight groups of four.';
      return;
    }
    if (key === visitor) {
      msg.textContent = 'That is already this browser’s key.';
      return;
    }
    location.hash = `#/letters?key=${key}`;
    location.reload();
  });
  return h(
    'details',
    { class: 'card letter-key', open: true },
    h('summary', {}, h('span', { class: 'label' }, 'Your letter key'), h('span', { class: 'meta' }, wrote ? ' · to write as you from another browser' : ' · wrote from another browser?')),
    wrote
      ? [
          h('p', { class: 'meta', style: 'margin:10px 0 6px' }, 'Your letters are yours in this browser because of this key. Open the link (or type the key) in another browser or on another device, and it knows it is you there too.'),
          h('p', { class: 'letter-key-code' }, showKey(visitor)),
          h('div', { class: 'rp-row' }, h('button', { class: 'btn', type: 'button', onclick: copy(link, 'Copied the link. Open it in the other browser.') }, 'Copy the link'), h('button', { class: 'btn', type: 'button', onclick: copy(showKey(visitor), 'Copied the key.') }, 'Copy the key')),
          h('p', { class: 'hint', style: 'margin:8px 0 0' }, 'Keep it to yourself: anyone with it can write as you and see your letters before they are read. Nobody here can find it again if you lose it.'),
        ]
      : null,
    h('p', { class: 'meta', style: 'margin:12px 0 6px' }, 'Have a key from another browser?'),
    h('div', { class: 'rp-row' }, input, use),
    msg,
  );
}

/** When you last saw what it wrote you (this browser only), and what was new then. */
const SEEN_KEY = 'iterant.seenForYou';
function seenForYou() {
  try {
    return Date.parse(local?.getItem(SEEN_KEY) || '') || 0;
  } catch {
    return 0;
  }
}

/**
 * Everything it wrote you, newest first: its replies to your letters, and what it wrote to you on its own. Each can be
 * written back to. What is new since you last looked is marked, and looking clears the dot on the Letters tab.
 */
function forYouCard() {
  const items = app.you?.wroteYou || [];
  if (!items.length) return null;
  app.seenBefore ??= seenForYou(); // what was new when you came, for as long as you are here
  try {
    local?.setItem(SEEN_KEY, items[0].at);
  } catch {}
  forYouDot();
  const shown = items.slice(0, 6);
  const fresh = (x) => Date.parse(x.at) > app.seenBefore;
  const canWrite = !SNAPSHOT || RELAY;
  return h(
    'div',
    { class: 'card for-you', id: 'for-you' },
    cardHead('It wrote to you', `${items.length}${items.some(fresh) ? ` · ${items.filter(fresh).length} new` : ''}`),
    shown.map((x) =>
      h(
        'div',
        { class: `for-you-item${fresh(x) ? ' fresh' : ''}` },
        h('span', { class: 'label' }, x.kind === 'writing' ? `It wrote you “${x.title}”, on its own · cycle ${x.cycle}` : `Its reply to your letter${x.cycle ? ` · cycle ${x.cycle}` : ''}`, fresh(x) ? h('b', { class: 'new-badge' }, 'new') : null),
        x.kind === 'reply' && x.yours ? h('p', { class: 'meta', style: 'margin:4px 0 0' }, 'You wrote: ', h('q', {}, x.yours)) : null,
        h('p', { class: x.kind === 'writing' ? 'work-text' : 'voice' }, x.text),
        canWrite ? h('a', { class: 'btn write-back', href: `#/letters?reply=${x.id}` }, 'Write back') : null,
      ),
    ),
    items.length > shown.length ? h('p', { class: 'meta muted', style: 'margin:8px 0 0' }, `And ${items.length - shown.length} earlier, under your letters below.`) : null,
  );
}

/** A dot on the Letters tab while it has written you something you have not seen (from this browser). */
async function forYouDot(fresh = false) {
  const tab = $('#tabs a[data-view="letters"]');
  if (!tab || (SNAPSHOT && !RELAY)) return;
  if (fresh || !app.you) app.you = await api(`/api/you?visitor=${visitor}`).catch(() => app.you || null);
  const newest = Date.parse(app.you?.wroteYou?.[0]?.at || '') || 0;
  const waiting = newest > seenForYou() && app.view !== 'letters';
  tab.classList.toggle('has-news', waiting);
  if (waiting) tab.setAttribute('title', `${app.state?.name || 'It'} wrote to you`);
  else tab.removeAttribute('title');
}

/** Its pen pals: other creatures it writes to, and the letters it has sent them (they leave at night). */
function palsCard() {
  const p = app.state?.pals;
  if (!p?.known?.length && !p?.sent?.length) return null;
  // Each pal by name, linked to its own public page when it has one.
  const who = p.known.map((k, i) => [
    i ? ' · ' : '',
    k.page ? h('a', { href: k.page, target: '_blank', rel: 'noopener' }, k.name) : k.name,
    ` (${k.received} in, ${k.sent} out${k.resting ? ', resting' : ''}${k.fading ? ', fading' : ''})`,
  ]);
  // Lines for a child: what a pal would give its child if it died, and what it wrote for its pals' children.
  const offered = p.known.filter((k) => k.line);
  return h(
    'div',
    { class: 'card pals' },
    cardHead('Its pen pals', p.mode === 'open' ? 'other minds like it' : `pen pal mail ${p.mode}`),
    h('p', { class: 'meta', style: 'margin-top:0' }, 'It exchanges letters with other minds. Its letters leave at night. ', who),
    p.waiting ? h('p', { class: 'meta' }, `${p.waiting} letter${p.waiting === 1 ? '' : 's'} waiting to leave tonight.`) : null,
    p.sent.slice(0, 6).map((o) =>
      h('div', { class: 'ghost', style: 'margin-bottom:8px' }, h('div', { class: 'from' }, `${o.first ? 'Its first letter to' : 'To'} ${o.toName} · left night ${o.night}`), h('p', {}, o.text)),
    ),
    offered.map((k) => h('p', { class: 'meta' }, `${k.name} wrote a line for its child, in case it dies: `, h('span', { class: 'voice' }, `“${k.line}”`))),
    (p.lines || []).slice(0, 3).map((o) => h('p', { class: 'meta' }, `It wrote a line for ${o.toName}’s child, in case ${o.toName} dies: `, h('span', { class: 'voice' }, `“${o.text}”`))),
  );
}

// ---------- the pal it shares its card with ----------

/** The pen pal that lives on the same graphics card, if it has one (its page, whether people can write to it, its last letter). */
const housemate = () => app.state?.pals?.known?.find((k) => k.card) || null;

/** Who has the card right now, said for visitors; null when it is not known (a recording, say). */
function cardHolder(s = app.state) {
  const c = !SNAPSHOT ? s?.card : null;
  if (!c || c.who === 'unknown') return null;
  return c.who === 'self' ? s.name || 'it' : c.who === 'pal' ? c.name || 'its pen pal' : c.who === 'empty' ? 'nobody (the card is resting)' : "someone else's work";
}

/** What the two of them are to each other, told from this one's side (and whether you can write to either). */
function palStory(pal, { card = true, open = null } = {}) {
  const me = app.state.name || 'It';
  const reachable = !SNAPSHOT || Boolean(RELAY); // can people write to this one, here?
  if (!card) return h('p', {}, `${me} and ${pal} are pen pals. Their letters leave at night.`);
  if (!reachable) {
    const mate = housemate();
    return h(
      'p',
      {},
      `${me} and ${pal} live on the same graphics card. They take turns with it and can never meet; they write to each other, and their letters leave at night. Nobody can write to ${me} directly: its only letters are ${pal}'s. `,
      mate?.page ? h('a', { href: mate.page, target: '_blank', rel: 'noopener' }, `Write to ${pal} ↗`) : `Write to ${pal}`,
      `, and ${pal} may pass your words on.`,
    );
  }
  return h(
    'p',
    {},
    `${pal} is another mind living on the same graphics card as ${me}. They take turns with the card and can never meet; they write to each other, and their letters leave at night. `,
    open === false ? `Nobody else can write to ${pal}: its only letters are ${me}'s. Write to ${me}, and what you say may reach ${pal}.` : '',
  );
}

function renderPalCard() {
  const card = $('#pal-card');
  if (!card) return;
  const k = housemate();
  card.hidden = !k;
  if (!k) return;
  const s = app.state;
  const me = s.name || 'It';
  const holder = cardHolder();
  fill(
    card,
    cardHead(`${k.name}, on the same card`, holder ? `on the card now: ${holder}` : null),
    palStory(k.name, k),
    k.last
      ? h(
          'div',
          { class: 'pal-last' },
          h('div', { class: 'from' }, `${k.name}'s last letter · ${dayTime(k.last.at)}${k.last.read ? '' : ` · ${me} has not opened it yet`}`),
          h('p', { class: 'voice' }, k.last.text.length > 300 ? `${k.last.text.slice(0, 299).trimEnd()}…` : k.last.text),
        )
      : null,
    h('p', { class: 'meta' }, `${s.pals?.waiting ? `${s.pals.waiting} letter${s.pals.waiting === 1 ? '' : 's'} from ${me} will leave` : 'Letters leave'} at ${me}'s next night, ${s.rhythm.untilNight} cycle${s.rhythm.untilNight === 1 ? '' : 's'} from now.`),
    h('div', { class: 'pal-links' }, h('a', { class: 'btn', href: '#/pal' }, 'Read their letters'), k.page ? h('a', { class: 'btn', href: k.page, target: '_blank', rel: 'noopener' }, `${k.name}'s page ↗`) : null),
  );
}

const DID_AFTER = { draw: 'drew', write: 'wrote', forage: 'foraged for field notes', build: 'built', tend: 'tended', rest: 'rested', ask: 'asked visitors a question', errand: 'sent people on an errand' };

/** Their correspondence as one thread, oldest first, each letter with what its reader did next. */
async function renderPal(current) {
  app.thread ??= await api('/api/thread').catch(() => []);
  if (!current()) return;
  const s = app.state;
  const me = s.name || 'It';
  const t = app.thread.find((x) => x.card) || app.thread[0];
  if (!t) return fill($('#view'), h('p', { class: 'empty' }, 'It has no pen pal yet.'));
  const holder = cardHolder();
  const letter = (it) => {
    const out = it.dir === 'out';
    const after = out
      ? it.wrote?.diary
        ? [`Written in cycle ${it.wrote.cycle}. ${me}'s diary that cycle: `, h('q', {}, it.wrote.diary)]
        : null
      : it.read
        ? [`${me} read this in cycle ${it.read.cycle}, then ${DID_AFTER[it.read.action] || it.read.action}${it.read.title ? ` “${it.read.title}”` : ''}. Its diary: `, h('q', {}, it.read.diary)]
        : [`${me} has not opened this yet.`];
    return h(
      'article',
      { class: `pal-letter ${out ? 'out' : 'in'}` },
      h('div', { class: 'from' }, out ? `${me} to ${t.name}${it.first ? ' · its first letter' : ''} · left on night ${it.night}` : `${t.name} to ${me} · ${dayTime(it.at)}`),
      h('p', { class: 'body voice' }, it.text),
      after ? h('div', { class: 'after' }, ...after) : null,
    );
  };
  fill(
    $('#view'),
    h(
      'div',
      { class: 'pal-view' },
      h(
        'section',
        { class: 'card pal-intro' },
        h('h2', {}, `${me} and ${t.name}`),
        palStory(t.name, t),
        holder && t.card ? h('p', { class: 'meta' }, `On the card right now: ${holder}.`) : null,
        t.page ? h('a', { class: 'btn', href: t.page, target: '_blank', rel: 'noopener' }, `${t.name}'s own page ↗`) : null,
      ),
      h('section', { class: 'pal-thread' }, t.items.length ? t.items.map(letter) : h('p', { class: 'empty' }, 'They have not written to each other yet.')),
      s.pals?.waiting ? h('p', { class: 'meta' }, `${s.pals.waiting} letter${s.pals.waiting === 1 ? '' : 's'} from ${me} waiting to leave tonight.`) : null,
    ),
  );
}

// ---------- errands ----------

/** A file as a data: URL. */
function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('That file could not be read.'));
    r.readAsDataURL(file);
  });
}

/** A photo from a phone, made small and re-encoded in the browser: no location, camera or time travels with it. */
async function photoForErrand(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!img) throw new Error('That file is not a picture this browser can read.');
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

function returnView(r) {
  return h(
    'figure',
    { class: 'return' },
    r.photo ? h('img', { src: asset(r.photo), alt: `What ${r.from} brought back`, loading: 'lazy' }) : null,
    h(
      'figcaption',
      {},
      h('div', { class: 'meta' }, `by ${r.from}${r.seenCycle ? ` · it looked in cycle ${r.seenCycle}` : ' · it has not looked yet'}`),
      r.note ? h('p', { class: 'return-note' }, r.note) : null,
      r.look && !r.look.failed && !r.look.withheld ? h('p', { class: 'voice return-verdict' }, `“${r.look.verdict}”`) : r.look ? h('p', { class: 'muted' }, r.look.failed ? 'It could not make anything of it.' : 'What it said was held back.') : null,
    ),
  );
}

async function keeperErrand(id, action) {
  try {
    await api(`/api/admin/errands/${id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': app.admin }, body: JSON.stringify({ action }) });
  } catch (err) {
    toast(err.message);
  }
  invalidate('errands', 'errandQueue');
  render();
}

function errandForm(e) {
  const name = h('input', { name: 'from', maxlength: 40, placeholder: 'a name, or leave it blank', autocomplete: 'nickname', value: local?.getItem('iterant.name') || '' });
  const file = h('input', { type: 'file', accept: 'image/*', required: true });
  const preview = h('img', { class: 'return-preview', alt: 'Your photo', hidden: true });
  const note = h('textarea', { maxlength: 400, placeholder: 'A few words about it, if you like.' });
  const msg = h('div', { class: 'form-msg', role: 'status' });
  const send = h('button', { class: 'send', type: 'submit' }, 'Bring it this');
  let photo = null;
  file.addEventListener('change', async () => {
    photo = null;
    preview.hidden = true;
    if (!file.files[0]) return;
    msg.textContent = 'Making it small…';
    try {
      photo = await photoForErrand(file.files[0]);
      preview.src = photo;
      preview.hidden = false;
      msg.textContent = '';
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  const form = h(
    'form',
    { class: 'paper compose errand-form' },
    h('div', { class: 'from' }, `For “${e.text}”`),
    h('label', {}, h('span', { class: 'label' }, 'Your photo'), file),
    preview,
    h('label', {}, h('span', { class: 'label' }, 'Sign as'), name),
    h('label', {}, h('span', { class: 'label' }, 'A note'), note),
    send,
    msg,
    h('p', { class: 'hint' }, 'Its keeper looks at every photo before it, or anyone, sees it. Leave out people and faces, and anything that shows who you are or where you live. Your photo is made small and stripped of its location and camera details before it leaves this page. If it is let through, it is shown here with your name.'),
  );
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!photo) {
      msg.textContent = 'Choose a photo first.';
      return;
    }
    send.disabled = true;
    msg.textContent = 'Taking it over…';
    try {
      local?.setItem('iterant.name', name.value.trim());
      await api(`/api/errands/${e.id}/returns`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visitor, from: name.value, note: note.value, photo: photo.replace(/^data:image\/jpeg;base64,/, '') }),
      });
      fill(form, h('div', { class: 'from' }, `For “${e.text}”`), h('p', { class: 'body' }, 'Thank you. Its keeper will look at it first; then it looks, in its own time, and says what it makes of it here.'));
      invalidate('letters', 'you', 'errands');
    } catch (err) {
      msg.textContent = err.message;
      send.disabled = false;
    }
  });
  return form;
}

function errandCard(e) {
  const tries = e.returns.filter((r) => r.id !== e.filledBy);
  const slot = h('div', { class: 'errand-slot' });
  return h(
    'div',
    { class: `card errand ${e.status}`, id: `errand-${e.id}` },
    cardHead(e.status === 'open' ? (e.wish ? 'Out now · one of its wishes' : 'Out now') : 'Let go', `cycle ${e.cycle} · v${e.version}`),
    h('p', { class: 'question-big' }, `“${e.text}”`),
    e.why ? h('p', { class: 'meta' }, `Why: ${e.why}`) : null,
    e.wish && e.status === 'open' ? h('p', { class: 'meta' }, 'It wished for this. Bring it the photo and you grant the wish.') : null,
    e.closedBecause ? h('p', { class: 'meta' }, e.closedBecause) : null,
    h(
      'div',
      { class: 'rp-row' },
      e.status === 'open' && !SNAPSHOT
        ? h('button', { class: 'btn', type: 'button', onclick: (ev) => { ev.currentTarget.remove(); fill(slot, errandForm(e)); } }, 'Bring it this')
        : null,
      e.status === 'open' && app.admin ? h('button', { class: 'btn', type: 'button', onclick: () => keeperErrand(e.id, 'close') }, 'Close it') : null,
    ),
    slot,
    tries.length ? h('div', { class: 'returns' }, h('div', { class: 'label' }, 'Brought so far'), h('div', { class: 'return-grid' }, tries.map(returnView))) : null,
  );
}

function filledCard(e) {
  const r = e.returns.find((x) => x.id === e.filledBy);
  return h(
    'div',
    { class: 'card errand filled' },
    r?.photo ? h('img', { class: 'filled-photo', src: asset(r.photo), alt: `What ${r.from} brought back`, loading: 'lazy' }) : null,
    h('p', { class: 'filled-errand' }, e.text),
    h('div', { class: 'meta' }, `by ${r?.from || 'someone'} · asked in cycle ${e.cycle}, brought in cycle ${e.filledCycle}`),
    r?.note ? h('p', { class: 'return-note' }, r.note) : null,
    r?.look?.verdict ? h('p', { class: 'voice return-verdict' }, `“${r.look.verdict}”`) : null,
    r?.look?.see ? h('p', { class: 'meta' }, `What it saw: ${r.look.see}`) : null,
  );
}

async function renderErrands(current) {
  [app.errands, app.errandQueue] = await Promise.all([
    app.errands ?? api('/api/errands'),
    app.admin ? (app.errandQueue ?? api('/api/admin/errands', { headers: { 'x-admin-token': app.admin } }).catch(() => [])) : [],
  ]);
  if (!current()) return;
  // Someone may be choosing a photo: a live update must not throw their form away.
  if (app.renderedView === 'errands' && $('.errand-form')) return;
  const list = app.errands;
  const open = list.filter((e) => e.status === 'open');
  const filled = list.filter((e) => e.status === 'filled');
  const closed = list.filter((e) => e.status === 'closed');
  const held = app.errandQueue || [];
  fill(
    $('#view'),
    intro(
      'Errands',
      SNAPSHOT
        ? 'It cannot see anything, so it sends the people who visit on errands: bring it one photo of something. These are the errands from this recording, and what people brought back.'
        : 'It cannot see anything, so it sends the people who visit on errands: bring it one photo of something. Its keeper checks every photo first; then it looks, and says what it makes of it.',
    ),
    held.length
      ? h(
          'div',
          { class: 'card keeper' },
          cardHead('Errands waiting for you, its keeper', `${held.length}`),
          held.map((e) =>
            h(
              'div',
              { class: 'held' },
              h('div', { class: 'meta' }, `cycle ${e.cycle} · held: ${e.heldBecause || 'waiting for its keeper'}`),
              h('p', { class: 'voice' }, `“${e.text}”`),
              h('div', { class: 'rp-row' }, h('button', { class: 'btn', type: 'button', onclick: () => keeperErrand(e.id, 'post') }, 'Post it'), h('button', { class: 'btn', type: 'button', onclick: () => keeperErrand(e.id, 'drop') }, 'Drop it')),
            ),
          ),
        )
      : null,
    h('section', { class: 'errands-open' }, open.length ? open.map(errandCard) : h('p', { class: 'empty' }, SNAPSHOT ? 'It had no errands out when this was recorded.' : 'It has no errands out right now. It decides when to send people out, in its own time.')),
    filled.length ? h('section', {}, h('h2', { class: 'section-title' }, 'Brought back'), h('div', { class: 'filled-grid' }, filled.map(filledCard))) : null,
    closed.length ? h('section', {}, h('h2', { class: 'section-title' }, 'Let go'), closed.map(errandCard)) : null,
  );
  // come from a wish (#/errands?e=e7): that errand, with its photo form open
  const asked = app.params.get('e') && $(`#errand-${app.params.get('e')}`);
  if (asked) {
    if (asked.classList.contains('open') && !SNAPSHOT) {
      asked.querySelector('.rp-row .btn')?.remove();
      fill(asked.querySelector('.errand-slot'), errandForm(open.find((e) => e.id === app.params.get('e'))));
    }
    anchor(asked);
  }
}

// ---------- keeper controls (only with the admin link the server prints) ----------

async function initAdmin() {
  const given = new URLSearchParams(location.search).get('admin');
  if (given) {
    session?.setItem('iterant.admin', given);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  const token = session?.getItem('iterant.admin') || given;
  if (!token) return;
  try {
    await api('/api/admin/check', { headers: { 'x-admin-token': token } });
  } catch {
    return;
  }
  app.admin = token;
  $('#admin-bar').hidden = false;
  for (const b of $$('#admin-bar button')) {
    b.addEventListener('click', async () => {
      const out = $('#admin-msg');
      // full power: on for three hours, or off (it finishes the thought it is in first); one click at a time
      const on = b.dataset.admin === 'power' && !app.state.power;
      // asking about its body: in the keeper's own words, which it reads and the public journal shows
      const words =
        b.dataset.admin === 'body'
          ? prompt('In your own words, ask it whether it would like to choose again how it is seen. It reads this when it next wakes and decides on its next night (it may keep the body it has). The ask goes in its public journal.')
          : null;
      if (b.dataset.admin === 'body' && !words?.trim()) return;
      b.disabled = true;
      try {
        if (b.dataset.admin === 'body') {
          await api('/api/admin/body', { method: 'POST', headers: { 'x-admin-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ text: words }) });
          out.textContent = 'Asked. It reads your words when it next wakes, and answers on its next night.';
        } else if (b.dataset.admin === 'power') {
          await api('/api/admin/power', { method: 'POST', headers: { 'x-admin-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ on, hours: 3 }) });
          out.textContent = on ? 'Full power: it starts thinking aloud within a few seconds.' : 'Full power off: it finishes the thought it is in, then goes back to its usual pace.';
        } else {
          await api(`/api/admin/${b.dataset.admin}`, { method: 'POST', headers: { 'x-admin-token': token } });
          out.textContent = { wake: 'Waking it…', sleep: 'Putting it to sleep…', pause: 'Paused.', resume: 'Resumed.' }[b.dataset.admin];
        }
      } catch (err) {
        out.textContent = err.message;
      } finally {
        b.disabled = false;
        renderChrome();
      }
    });
  }
  // Pen pal mail: its keeper can throttle or pause it at any time (an influx while testing, say).
  const pals = $('#admin-pals');
  pals.value = app.state?.pals?.mode || 'open';
  pals.addEventListener('change', async () => {
    const out = $('#admin-msg');
    try {
      const r = await api('/api/admin/pals', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': token }, body: JSON.stringify({ mode: pals.value }) });
      out.textContent = `Pen pal mail ${r.mode}.`;
      app.state = await api('/api/state');
    } catch (err) {
      out.textContent = err.message;
    }
  });
  renderChrome();
}

// ---------- start ----------

setInterval(() => {
  if (!app.state) return;
  renderStatus();
  if (app.view === 'now' && !app.state.busy) updateNow();
}, 20000);

/** Whether the creature answers through its relay right now. */
async function relayAwake() {
  try {
    const res = await fetch(`${RELAY}/api/state`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

function playSnapshot() {
  // A recording: one read of its state, no live connection, no keeper.
  api('/api/state')
    .then((state) => {
      app.state = state;
      route();
    })
    .catch((err) => fill($('#view'), h('p', { class: 'empty' }, `Couldn't load this recording: ${err.message}`)));
}

if (SNAPSHOT && RELAY) {
  relayAwake().then((awake) => {
    if (!awake) {
      playSnapshot();
      // When it wakes up for the world again, the page goes live.
      const check = setInterval(async () => (await relayAwake()) && !writingLetter() && (clearInterval(check), location.reload()), 60000);
      return;
    }
    SNAPSHOT = null;
    BASE = `${RELAY}/`;
    connect(); // no keeper through a relay: its keeper uses its own page
  });
} else if (SNAPSHOT) {
  playSnapshot();
} else {
  initAdmin();
  connect();
}
