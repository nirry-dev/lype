// Its own place as a picture it can look at: the page's walkable world (#/place?still: from above, in daylight, the
// names on what it built and nothing of the page round it), drawn by a browser with no window and taken over the
// DevTools protocol. No packages: Edge or Chrome, as installed, drawing on the CPU so the graphics card is left to it.
// It never sees the world outside this way; only what it made, the way the people who visit see it.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './config.js';
import { killProcessTree } from './proc.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const activeProcs = new Set();

/** Terminate any in-flight headless browser capture subprocess trees. */
export function abortActiveCaptures() {
  const procs = [...activeProcs];
  activeProcs.clear();
  for (const p of procs) killProcessTree(p);
  return procs.length;
}

/** Canonical posed camera presets for multi-angle 3D architectural inspection. */
export const CANONICAL_VIEWS = {
  above: { yaw: 0.6, pitch: 0.52, distScale: 1.0, label: 'town overview' },
  horizon: { yaw: -0.88, pitch: 0.28, distScale: 1.0, label: 'town horizon elevation' },
  iso_ne: { yaw: 0.785, pitch: 0.46, distScale: 0.45, label: 'north-east 3/4 elevation' },
  iso_sw: { yaw: 3.927, pitch: 0.46, distScale: 0.45, label: 'south-west 3/4 elevation' },
  front: { yaw: 0.0, pitch: 0.22, distScale: 0.38, label: 'street facade elevation' },
  above_close: { yaw: 0.6, pitch: 1.18, distScale: 0.5, label: 'close overhead plan' },
};

/** Build a `#/place?still` snapshot URL targeting either the whole town or a specific structure from a canonical angle. */
export function sightUrl(baseUrl, { thingId = null, angle = 'above' } = {}) {
  const clean = String(baseUrl || '').replace(/#.*$/, '').replace(/\/?$/, '/');
  const params = ['still'];
  if (thingId) params.push(`inspect=${encodeURIComponent(thingId)}`);
  if (angle && CANONICAL_VIEWS[angle]) params.push(`angle=${encodeURIComponent(angle)}`);
  return `${clean}#/place?${params.join('&')}`;
}

/** Where a browser that can take the picture is installed (the one its keeper named first), or null. */
export function findBrowser(named = '') {
  const env = process.env;
  const places = [
    named,
    env['PROGRAMFILES(X86)'] && join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return places.find((p) => p && existsSync(p)) || null;
}

/** The browser's own folder for one life (by where its data lives), beside the code, never in the user's profile. */
export function profileFor(dataDir) {
  const id = createHash('sha256').update(String(dataDir)).digest('hex').slice(0, 12);
  return join(ROOT, '.cache', 'sight', id);
}

/** Build headless Chromium CLI flags for either hardware WebGL or CPU SwiftShader fallback. */
export function buildBrowserArgs({ profile, width = 1280, height = 860, software = false }) {
  return [
    '--headless=new',
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--ignore-gpu-blocklist', '--enable-webgl']),
    `--window-size=${width},${height}`,
    'about:blank',
  ];
}

async function captureOnce({ exe, url, profile, width = 1280, height = 860, timeoutMs = 180000, software = false, spawnImpl = spawn }) {
  mkdirSync(profile, { recursive: true });
  const portFile = join(profile, 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  const proc = spawnImpl(exe, buildBrowserArgs({ profile, width, height, software }), { stdio: 'ignore', windowsHide: true });
  activeProcs.add(proc);
  const until = Date.now() + timeoutMs;
  let ws = null;
  try {
    // the browser says which port it listens on in a file in its folder
    let port = null;
    while (!port) {
      if (Date.now() > until || proc.exitCode != null) throw new Error('the browser did not start');
      await sleep(200);
      if (existsSync(portFile)) port = Number(readFileSync(portFile, 'utf8').split('\n')[0]) || null;
    }
    let target = null;
    while (!target) {
      if (Date.now() > until) throw new Error('the browser had no page');
      target = await fetch(`http://127.0.0.1:${port}/json/list`)
        .then((r) => r.json())
        .then((list) => list.find((t) => t.type === 'page'))
        .catch(() => null);
      if (!target) await sleep(200);
    }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      ws.addEventListener('open', ok, { once: true });
      ws.addEventListener('error', () => fail(new Error('could not talk to the browser')), { once: true });
    });
    let n = 0;
    const waiting = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) {
        waiting.get(m.id)(m);
        waiting.delete(m.id);
      }
    });
    const call = (method, params = {}) =>
      new Promise((ok, fail) => {
        const id = ++n;
        const timer = setTimeout(() => fail(new Error(`the browser did not answer ${method}`)), Math.max(1000, until - Date.now()));
        waiting.set(id, (m) => {
          clearTimeout(timer);
          if (m.error) fail(new Error(`${method}: ${m.error.message}`));
          else ok(m.result);
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url });
    for (;;) {
      if (Date.now() > until) throw new Error('its place was not drawn in time');
      await sleep(500);
      const got = await call('Runtime.evaluate', { expression: 'document.documentElement.dataset.still || ""', returnByValue: true }).catch(() => null);
      const state = got?.result?.value;
      if (state === 'failed') throw new Error('the browser could not draw its place');
      if (state === 'ready') break;
    }
    await sleep(600); // the names settle over what they name
    const shot = await call('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
    return Buffer.from(shot.data, 'base64');
  } finally {
    try {
      ws?.close();
    } catch {}
    activeProcs.delete(proc);
    killProcessTree(proc);
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(5000)]);
  }
}

/**
 * A picture of the page at `url`, as a JPEG, once the page says it is drawn (data-still="ready" on its root).
 * Tries hardware WebGL first (fast, low CPU), falling back automatically to CPU SwiftShader when unavailable.
 * Throws when there is no browser, the page never gets there, or anything else goes wrong: then it simply doesn't look.
 * @param {{ url: string, browser?: string, profile: string, width?: number, height?: number, timeoutMs?: number, softwareOnly?: boolean, spawnImpl?: typeof spawn }} o
 */
export async function capture({ url, browser = '', profile, width = 1280, height = 860, timeoutMs = 180000, softwareOnly = false, spawnImpl = spawn }) {
  const exe = findBrowser(browser);
  if (!exe) throw new Error('there is no browser to draw its place with');
  if (softwareOnly) return captureOnce({ exe, url, profile, width, height, timeoutMs, software: true, spawnImpl });
  const started = Date.now();
  try {
    return await captureOnce({ exe, url, profile, width, height, timeoutMs: Math.min(timeoutMs, 45000), software: false, spawnImpl });
  } catch (err) {
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining < 1000) throw err;
    return captureOnce({ exe, url, profile, width, height, timeoutMs: remaining, software: true, spawnImpl });
  }
}

/** Capture multiple posed camera views of a newly built or reshaped structure for multi-angle visual inspection. */
export async function captureMultiView({ baseUrl, thingId = null, angles = ['iso_ne', 'front', 'above_close'], browser = '', profile, width = 896, height = 672, timeoutMs = 180000, softwareOnly = false }) {
  const shots = {};
  for (const angle of angles) {
    shots[angle] = await capture({
      url: sightUrl(baseUrl, { thingId, angle }),
      browser,
      profile,
      width,
      height,
      timeoutMs,
      softwareOnly,
    });
  }
  return shots;
}
