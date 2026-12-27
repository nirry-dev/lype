// Publishes a static copy of its life to a folder after each night, and commits and pushes it if that folder is in a git
// repository, so a static site can follow a running creature without anyone reaching this machine.
//   node server/publish.js     publish now (config.json "publish": { "dir": "../site/iterant", "git": true })
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ROOT, loadConfig } from './config.js';

const run = promisify(execFile);
const git = (dir, ...args) => run('git', ['-C', dir, ...args], { windowsHide: true });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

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
export async function syncGitDir(dir, message, { gitRunner = git, lockOptions = {}, reExport = null } = {}) {
  const lockFile = await resolveRepoLockPath(dir, gitRunner);
  return withRepoLock(
    lockFile,
    async () => {
      await gitRetry(dir, gitRunner, 'add', '-A', '--', '.');
      const changed = await gitRunner(dir, 'diff', '--cached', '--quiet', '--', '.').then(
        () => false,
        () => true,
      );
      if (!changed) return true;
      await gitRetry(dir, gitRunner, 'commit', '-q', '-m', message, '--', '.');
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
          await gitRetry(dir, gitRunner, 'add', '-A', '--', '.');
          const stillChanged = await gitRunner(dir, 'diff', '--cached', '--quiet', '--', '.').then(
            () => false,
            () => true,
          );
          if (!stillChanged) return true;
          await gitRetry(dir, gitRunner, 'commit', '-q', '-m', message, '--', '.');
        }
      }
      await gitRetry(dir, gitRunner, 'push', '-q');
      return true;
    },
    lockOptions,
  );
}

let queue = Promise.resolve();

/** Export, then (if asked) commit just that folder and push. One publish at a time; a failure is logged, never thrown. */
export function publish(cfg, message = 'Its life, published') {
  const { dir, git: useGit } = cfg.publish || {};
  if (!dir) return Promise.resolve(false);
  queue = queue.then(async () => {
    try {
      const relay = cfg.relay?.url ? ['--relay', cfg.relay.url] : [];
      const config = cfg.configFile ? ['--config', cfg.configFile] : []; // its own settings, not those of the folder's config.json
      const runExport = () => run(process.execPath, [join(ROOT, 'server', 'export.js'), '--out', dir, ...config, '--data', cfg.dataDir, ...relay], { windowsHide: true });
      // The site's menu is read from its page here (publish.header), so that page is brought up to date first, serialized under the repo lock.
      if (useGit && cfg.publish.header) {
        const headerDir = dirname(cfg.publish.header);
        const headerLock = await resolveRepoLockPath(headerDir).catch(() => null);
        const pullHeader = () => gitRetry(headerDir, git, 'pull', '-q', '--ff-only').catch(() => {});
        if (headerLock) await withRepoLock(headerLock, pullHeader).catch(() => {});
        else await pullHeader();
      }
      await runExport();
      if (!useGit) return true;
      await syncGitDir(dir, message, { reExport: runExport });
      console.log(`published to ${dir}: ${message}`);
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
