// Publishes a static copy of its life to a folder after each night, and commits and pushes it if that folder is in a git
// repository, so a static site can follow a running creature without anyone reaching this machine.
// Enforces nirry-site publish rules before every commit/push: Nirry <labs@nirry.net> Git author/committer identity,
// preserved site-header / world-switch / stylesheets / page metadata, OPSEC & Track-2 air-gap checks, and tools/publish-check.py.
//   node server/publish.js     publish now (config.json "publish": { "dir": "../site/iterant", "git": true })
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ROOT, loadConfig } from './config.js';
import { scrubForagedText } from './forage.js';

export const PUBLISH_GIT_NAME = 'Nirry';
export const PUBLISH_GIT_EMAIL = 'labs@nirry.net';
const GIT_IDENTITY_ARGS = ['-c', `user.name=${PUBLISH_GIT_NAME}`, '-c', `user.email=${PUBLISH_GIT_EMAIL}`];
const GIT_IDENTITY_ENV = {
  GIT_AUTHOR_NAME: PUBLISH_GIT_NAME,
  GIT_AUTHOR_EMAIL: PUBLISH_GIT_EMAIL,
  GIT_COMMITTER_NAME: PUBLISH_GIT_NAME,
  GIT_COMMITTER_EMAIL: PUBLISH_GIT_EMAIL,
};

const run = promisify(execFile);
const git = (dir, ...args) =>
  run('git', ['-C', dir, ...args], {
    windowsHide: true,
    env: { ...process.env, ...GIT_IDENTITY_ENV },
  });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function hostDenyTerms() {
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

const HOST_DENY = hostDenyTerms();
const EMAIL_ALLOW = new Set(['requests@nirry.net', 'labs@nirry.net']);
const SOURCE_ALLOW = new Set(['publish-check.py']);
const CSS_VAR_RE = /var\(--|--[a-z][\w-]*\s*:|--jv-|--fg|--bg|--line|--muted|--accent/;

const HTML_CHECKS = [
  ['internal route', /(?<![\w.])\/(v1|api|mcp)(\/[\w./-]*)?(?![\w])/g],
  ['source file name', /\b[\w-]+\.(py|swift|mjs|cjs|ts|sh|ps1|plist|toml|conf|ini)\b/g],
  ['command-line flag', /(?<![\w-])--[a-z][a-z0-9]*(-[a-z0-9]+)*(?==|\b)/g],
  ['IP address', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ['home-folder path', /(\/Users\/|\/home\/|[A-Za-z]:\\+Users\\+|~\/)/g],
  ['e-mail address', /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g],
  ['key-like string', /\b(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{12,}|xox[bp]-[A-Za-z0-9-]{8,})/g],
  ['port number', /\bport\s*(?:\+\s*)?\d{1,5}\b|\blocalhost:\d{2,5}\b|(?<!["\d\w]):\d{4,5}\b/gi],
  ['environment variable', /\b[A-Z][A-Z0-9]+_[A-Z0-9_]{2,}\b/g],
];

const JSON_CRITICAL_CHECKS = [
  ['home-folder path', /(\/Users\/|\/home\/|[A-Za-z]:\\+Users\\+)/],
  ['loopback address', /\b127\.0\.0\.1\b/],
  ['key-like string', /\b(sk-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{12,}|xox[bp]-[A-Za-z0-9-]{10,})/],
  ['private study identifier', /\b(?:study_spine|TRACK_2_PRIVATE)\b/i],
];

function loadPrivateDenyList() {
  const file = process.env.NIRRY_SITE_DENY || join(homedir(), '.config', 'nirry-site', 'deny.txt');
  if (!existsSync(file)) return [];
  try {
    return readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  } catch {
    return [];
  }
}

/** Mirrors nirry-site/tools/publish-check.py text_parts(): keeps page text, attributes, and application/json blocks. */
export function htmlTextParts(html) {
  const blank = (m) => '\n'.repeat((m.match(/\n/g) || []).length);
  const noStyle = String(html).replace(/<style\b[\s\S]*?<\/style>/gi, blank);
  return noStyle.replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi, (m, attrs) =>
    /type\s*=\s*["']application\/json["']/i.test(attrs) ? m : blank(m),
  );
}

function listExportedHtmlFiles(dir) {
  const out = [];
  if (existsSync(join(dir, 'index.html'))) out.push(join(dir, 'index.html'));
  const ancDir = join(dir, 'ancestors');
  if (existsSync(ancDir)) {
    for (const entry of readdirSync(ancDir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(ancDir, entry.name, 'index.html'))) {
        out.push(join(ancDir, entry.name, 'index.html'));
      }
    }
  }
  return out;
}

function listExportedJsonFiles(dir) {
  const dataDir = join(dir, 'data');
  if (!existsSync(dataDir)) return [];
  const out = [];
  for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json')) out.push(join(dataDir, entry.name));
  }
  for (const sub of ['cycles', 'nights']) {
    const subDir = join(dataDir, sub);
    if (!existsSync(subDir)) continue;
    const files = readdirSync(subDir).filter((f) => f.endsWith('.json')).sort().slice(-16);
    for (const f of files) out.push(join(subDir, f));
  }
  return out;
}

/** Sanitizes the automated git commit message so LLM-authored release titles can never leak forbidden tokens into git log. */
export function sanitizePublishMessage(message) {
  const lines = String(message || 'Its life, published').split(/\r?\n/);
  const head = scrubForagedText(lines[0], 140) || 'Its life, published';
  const rest = lines
    .slice(1)
    .map((l) => (/^(?:Latest|Last) seal:\s*[0-9a-f]{64}$|^$/i.test(l.trim()) ? l.trim() : scrubForagedText(l, 140)))
    .join('\n')
    .trim();
  return rest ? `${head}\n\n${rest}` : head;
}

/**
 * Verifies an exported creature folder satisfies all nirry-site publish rules before staging or pushing:
 * 1. Site header (<header class="site-header"> & /world-switch.js), stylesheets, snapshot meta, and non-empty <title>.
 * 2. All 9 generic publish-check.py rules + private deny list + local host OPSEC & Track-2 air-gap checks on HTML.
 * 3. Critical OPSEC & Track-2 air-gap checks across exported data/*.json and recent cycle/night records.
 * 4. Runs <siteRoot>/tools/publish-check.py directly when present in the target site repository.
 */
export async function verifyPublishCompliance(dir, cfg = {}, { runPythonCheck = true } = {}) {
  const problems = [];
  const mainHtmlPath = join(dir, 'index.html');
  if (!existsSync(mainHtmlPath)) {
    return { ok: false, problems: [`missing exported index.html in ${dir}`] };
  }
  const mainHtml = readFileSync(mainHtmlPath, 'utf8');
  if (!mainHtml.includes('<meta name="iterant-snapshot" content="data/" />')) {
    problems.push(`${mainHtmlPath}: missing iterant-snapshot meta tag`);
  }
  if (!/<title>[^<]+<\/title>/.test(mainHtml)) {
    problems.push(`${mainHtmlPath}: missing or empty <title>`);
  }
  if (cfg?.publish?.header && existsSync(cfg.publish.header)) {
    const siteSource = readFileSync(cfg.publish.header, 'utf8');
    if (/<header\b[^>]*\bclass="[^"]*\bsite-header\b/.test(siteSource)) {
      if (!/<header\b[^>]*\bclass="[^"]*\bsite-header\b/.test(mainHtml)) {
        problems.push(`${mainHtmlPath}: missing preserved <header class="site-header"> from ${cfg.publish.header}`);
      }
      if (siteSource.includes('/world-switch.js') && !mainHtml.includes('/world-switch.js')) {
        problems.push(`${mainHtmlPath}: missing /world-switch.js from shared site header`);
      }
    }
  }
  for (const href of Array.isArray(cfg?.publish?.styles) ? cfg.publish.styles : []) {
    if (/^(https:\/\/[\w.-]+(:\d+)?)?\/(?!\/)[\w./-]+\.css$/.test(href) && !mainHtml.includes(`href="${href}"`)) {
      problems.push(`${mainHtmlPath}: missing configured site stylesheet ${href}`);
    }
  }

  const deny = loadPrivateDenyList();
  const htmlFiles = listExportedHtmlFiles(dir);
  for (const htmlFile of htmlFiles) {
    const text = htmlTextParts(readFileSync(htmlFile, 'utf8'));
    const lines = text.split('\n');
    lines.forEach((line, idx) => {
      for (const [name, re] of HTML_CHECKS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line)) !== null) {
          const hit = m[0];
          if (name === 'e-mail address' && EMAIL_ALLOW.has(hit)) continue;
          if (name === 'source file name' && SOURCE_ALLOW.has(hit)) continue;
          if (name === 'command-line flag') {
            const window = line.slice(Math.max(0, m.index - 6), m.index + hit.length + 2);
            if (CSS_VAR_RE.test(window)) continue;
          }
          problems.push(`${htmlFile}:${idx + 1}: ${name}: ${JSON.stringify(hit)}`);
        }
      }
      const low = line.toLowerCase();
      for (const d of deny) {
        if (low.includes(d.toLowerCase())) problems.push(`${htmlFile}:${idx + 1}: private deny list matched`);
      }
      for (const term of HOST_DENY) {
        if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(term)}($|[^\\p{L}\\p{N}])`, 'iu').test(line)) {
          problems.push(`${htmlFile}:${idx + 1}: local host identifier matched`);
        }
      }
      if (/\b(?:study_spine|TRACK_2_PRIVATE)\b/i.test(line)) {
        problems.push(`${htmlFile}:${idx + 1}: private study identifier matched`);
      }
    });
  }

  for (const jsonFile of listExportedJsonFiles(dir)) {
    const raw = readFileSync(jsonFile, 'utf8');
    for (const [name, re] of JSON_CRITICAL_CHECKS) {
      if (re.test(raw)) problems.push(`${jsonFile}: ${name} matched in exported JSON`);
    }
    for (const d of deny) {
      if (raw.toLowerCase().includes(d.toLowerCase())) problems.push(`${jsonFile}: private deny list matched in exported JSON`);
    }
    for (const term of HOST_DENY) {
      if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(term)}($|[^\\p{L}\\p{N}])`, 'iu').test(raw)) {
        problems.push(`${jsonFile}: local host identifier matched in exported JSON`);
      }
    }
  }

  if (!problems.length && runPythonCheck && htmlFiles.length) {
    const candidateScripts = [
      join(dirname(resolve(dir)), 'tools', 'publish-check.py'),
      cfg?.publish?.header ? join(dirname(resolve(cfg.publish.header)), 'tools', 'publish-check.py') : '',
    ].filter(Boolean);
    const checkScript = candidateScripts.find((p) => existsSync(p));
    if (checkScript) {
      const pyBins = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
      let ran = false;
      for (const py of pyBins) {
        try {
          await run(py, ['-I', checkScript, ...htmlFiles], { windowsHide: true });
          ran = true;
          break;
        } catch (err) {
          if (err?.code === 'ENOENT') continue;
          const out = `${err?.stdout || ''}\n${err?.stderr || err?.message || ''}`.trim();
          problems.push(`publish-check.py failed: ${out.slice(0, 400)}`);
          ran = true;
          break;
        }
      }
      if (!ran) problems.push(`could not execute python for ${checkScript}`);
    }
  }

  return { ok: problems.length === 0, problems };
}

/** Two creatures can publish into one repository at the same moment; git's lock is waited out, not fought. */
async function gitRetry(dir, gitRunner, ...args) {
  for (let i = 0; ; i++) {
    try {
      return await gitRunner(dir, ...args);
    } catch (err) {
      if (i >= 5 || !/index\.lock|cannot lock ref|Unable to create/i.test(String(err.stderr || err.message))) throw err;
      await pause(3000);
    }
  }
}

/**
 * Cross-process file lock so multiple creatures publishing sibling folders inside one git checkout never race on
 * commit/rebase/push. Stale lockfiles older than `staleMs` are cleared safely.
 */
export async function withRepoLock(lockFile, fn, { timeoutMs = 90_000, pollMs = 150, staleMs = 10 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let fd = null;
  while (fd === null) {
    try {
      fd = openSync(lockFile, 'wx');
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const age = Date.now() - statSync(lockFile).mtimeMs;
        if (age > staleMs) unlinkSync(lockFile);
      } catch {}
      if (Date.now() >= deadline) throw new Error(`timed out waiting for repo publish lock: ${lockFile}`);
      await pause(pollMs);
    }
  }
  try {
    return await fn();
  } finally {
    try {
      closeSync(fd);
    } catch {}
    try {
      unlinkSync(lockFile);
    } catch {}
  }
}

async function resolveRepoLockPath(dir, gitRunner = git) {
  const common = (await gitRunner(dir, 'rev-parse', '--git-common-dir')).stdout.trim();
  const gitDir = isAbsolute(common) ? common : resolve(dir, common);
  return join(gitDir, 'lype-publish.lock');
}

/**
 * Commits only `dir`, fetches, rebases if behind upstream (aborting cleanly if a conflict occurs so HEAD is never left
 * detached, and re-exporting on top of upstream if `reExport` is provided so upstream navigation/title edits always win),
 * and pushes—serialized across sibling creature processes by `<git-common-dir>/lype-publish.lock`.
 */
export async function syncGitDir(dir, message, { gitRunner = git, lockOptions = {}, reExport = null, preCommitCheck = null } = {}) {
  const cleanMessage = sanitizePublishMessage(message);
  const lockFile = await resolveRepoLockPath(dir, gitRunner);
  return withRepoLock(
    lockFile,
    async () => {
      if (preCommitCheck) await preCommitCheck();
      await gitRetry(dir, gitRunner, 'add', '-A', '--', '.');
      const changed = await gitRunner(dir, 'diff', '--cached', '--quiet', '--', '.').then(
        () => false,
        () => true,
      );
      if (!changed) return true;
      await gitRetry(dir, gitRunner, ...GIT_IDENTITY_ARGS, 'commit', '-q', '-m', cleanMessage, '--', '.');
      await gitRunner(dir, 'fetch', '-q');
      const behind = Number((await gitRunner(dir, 'rev-list', '--count', 'HEAD..@{u}')).stdout.trim());
      if (behind > 0) {
        try {
          await gitRetry(dir, gitRunner, 'pull', '-q', '--rebase');
        } catch (err) {
          await gitRunner(dir, 'rebase', '--abort').catch(() => {});
          if (!reExport) throw err;
          // Upstream changed this creature's exported page (e.g. a site navigation/title update): step back, pull upstream cleanly, and re-export on top.
          await gitRetry(dir, gitRunner, 'reset', '--mixed', 'HEAD~1');
          await gitRetry(dir, gitRunner, 'checkout', '--', '.');
          await gitRetry(dir, gitRunner, 'clean', '-fd', '--', '.');
          try {
            await gitRetry(dir, gitRunner, 'pull', '-q', '--rebase');
          } catch (pullErr) {
            await gitRunner(dir, 'rebase', '--abort').catch(() => {});
            throw pullErr;
          }
          await reExport();
          if (preCommitCheck) await preCommitCheck();
          await gitRetry(dir, gitRunner, 'add', '-A', '--', '.');
          const stillChanged = await gitRunner(dir, 'diff', '--cached', '--quiet', '--', '.').then(
            () => false,
            () => true,
          );
          if (!stillChanged) return true;
          await gitRetry(dir, gitRunner, ...GIT_IDENTITY_ARGS, 'commit', '-q', '-m', cleanMessage, '--', '.');
        }
      }
      await gitRetry(dir, gitRunner, 'push', '-q');
      return true;
    },
    lockOptions,
  );
}

let queue = Promise.resolve();

/** Export, verify nirry-site publish rules, then (if asked) commit just that folder as Nirry <labs@nirry.net> and push. */
export function publish(cfg, message = 'Its life, published') {
  const { dir, git: useGit } = cfg.publish || {};
  if (!dir) return Promise.resolve(false);
  queue = queue.then(async () => {
    try {
      const relay = cfg.relay?.url ? ['--relay', cfg.relay.url] : [];
      const config = cfg.configFile ? ['--config', cfg.configFile] : []; // its own settings, not those of the folder's config.json
      const runExport = () => run(process.execPath, [join(ROOT, 'server', 'export.js'), '--out', dir, ...config, '--data', cfg.dataDir, ...relay], { windowsHide: true });
      const assertCompliant = async () => {
        const check = await verifyPublishCompliance(dir, cfg);
        if (!check.ok) {
          throw new Error(`nirry-site publish check refused export:\n${check.problems.slice(0, 8).join('\n')}`);
        }
      };
      // The site's menu is read from its page here (publish.header), so that page is brought up to date first, serialized under the repo lock.
      if (useGit && cfg.publish.header) {
        const headerDir = dirname(cfg.publish.header);
        const headerLock = await resolveRepoLockPath(headerDir).catch(() => null);
        const pullHeader = () => gitRetry(headerDir, git, 'pull', '-q', '--ff-only').catch(() => {});
        if (headerLock) await withRepoLock(headerLock, pullHeader).catch(() => {});
        else await pullHeader();
      }
      await runExport();
      await assertCompliant();
      if (!useGit) return true;
      await syncGitDir(dir, message, { reExport: runExport, preCommitCheck: assertCompliant });
      console.log(`published to ${dir}: ${sanitizePublishMessage(message).split('\n')[0]}`);
      return true;
    } catch (err) {
      console.error(`publishing to ${dir} failed: ${(err.stderr || err.message || '').toString().trim()}`);
      return false;
    }
  });
  return queue;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cfg = loadConfig();
  if (!cfg.publish?.dir) {
    console.error('nothing to publish to: set "publish": { "dir": "<folder>", "git": true } in config.json');
    process.exit(1);
  }
  const chainFile = join(cfg.dataDir, 'chain.json');
  const head = existsSync(chainFile) ? JSON.parse(readFileSync(chainFile, 'utf8')).at(-1)?.hash : null;
  process.exit((await publish(cfg, `Its life, published by hand${head ? `\n\nLatest seal: ${head}` : ''}`)) ? 0 : 1);
}
