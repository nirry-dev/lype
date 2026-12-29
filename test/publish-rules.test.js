// nirry-site push rule enforcement: Nirry <labs@nirry.net> Git identity, preserved site-header/world-switch/styles/meta,
// commit-message scrubbing, HTML + JSON OPSEC & Track-2 air-gap checks, and tools/publish-check.py compatibility.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { loadConfig, ROOT } from '../server/config.js';
import { exportLife } from '../server/export.js';
import { PUBLISH_GIT_EMAIL, PUBLISH_GIT_NAME, sanitizePublishMessage, syncGitDir, verifyPublishCompliance } from '../server/publish.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function exportFixtureSite() {
  const tmp = mkdtempSync(join(tmpdir(), 'iterant-pub-rules-'));
  dirs.push(tmp);
  const lifeDir = join(tmp, 'life');
  const siteDir = join(tmp, 'site');
  const outDir = join(siteDir, 'lype');
  mkdirSync(siteDir, { recursive: true });
  cpSync(join(ROOT, 'examples', 'demo-life'), lifeDir, { recursive: true });

  const siteIndex = join(siteDir, 'index.html');
  writeFileSync(
    siteIndex,
    `<!doctype html><html lang="en"><body>
<header class="site-header">
  <script type="module" src="/world-switch.js"></script>
  <div class="site-row">
    <a class="site-logo" href="/">Nirry Labs</a>
    <nav class="site-links"><a class="lype" href="/lype/">Lype</a><a href="/sibling/">Orea</a></nav>
  </div>
</header>
</body></html>`,
  );

  const cfg = loadConfig(['--data', lifeDir]);
  cfg.publish = {
    dir: outDir,
    git: false,
    url: 'https://nirry.net/lype/',
    home: { url: 'https://nirry.net/', name: 'Nirry Labs' },
    header: siteIndex,
    styles: ['/navigation.css', '/art/illustrations.css'],
    title: 'Lype · Nirry Labs',
    description: 'Follow Lype foraging and building in its 3D valley.',
  };
  exportLife(cfg, outDir);
  return { tmp, siteDir, outDir, cfg };
}

test('verifyPublishCompliance passes on a clean nirry-site export and blocks missing headers, OPSEC leaks, and Track-2 leaks', async () => {
  const { outDir, cfg } = exportFixtureSite();
  const clean = await verifyPublishCompliance(outDir, cfg);
  assert.equal(clean.ok, true, clean.problems.join('\n'));

  // 1. Missing /world-switch.js or site-header is caught
  const htmlPath = join(outDir, 'index.html');
  const goodHtml = readFileSync(htmlPath, 'utf8');
  writeFileSync(htmlPath, goodHtml.replace('/world-switch.js', '/broken.js'));
  const missingSwitch = await verifyPublishCompliance(outDir, cfg, { runPythonCheck: false });
  assert.equal(missingSwitch.ok, false);
  assert.ok(missingSwitch.problems.some((p) => p.includes('/world-switch.js')));

  // 2. Forbidden publish-check.py patterns in HTML text/attributes are caught (internal route, source file, IP, key, port)
  for (const leak of ['/v1/chat/completions', 'worker.py', '127.0.0.1', 'sk-secretkey1234567890', 'localhost:8420', '/Users/alice/secret', 'study_spine.v1']) {
    writeFileSync(htmlPath, goodHtml.replace('</body>', `<p>${leak}</p></body>`));
    const res = await verifyPublishCompliance(outDir, cfg, { runPythonCheck: false });
    assert.equal(res.ok, false, `expected HTML leak to fail compliance: ${leak}`);
  }
  writeFileSync(htmlPath, goodHtml);

  // 3. Critical OPSEC & private-study leaks inside exported data/*.json are caught before commit
  const statePath = join(outDir, 'data', 'state.json');
  const goodState = readFileSync(statePath, 'utf8');
  for (const jsonLeak of ['/Users/private/path', '127.0.0.1', 'sk-live1234567890abcdef', 'study_spine']) {
    writeFileSync(statePath, JSON.stringify({ ...JSON.parse(goodState), leak: jsonLeak }));
    const res = await verifyPublishCompliance(outDir, cfg, { runPythonCheck: false });
    assert.equal(res.ok, false, `expected JSON leak to fail compliance: ${jsonLeak}`);
  }
  writeFileSync(statePath, goodState);
  assert.equal((await verifyPublishCompliance(outDir, cfg)).ok, true);
});

test('syncGitDir enforces Nirry <labs@nirry.net> commit identity, runs preCommitCheck, and scrubs commit messages', async () => {
  const seal = 'a'.repeat(64);
  const scrubbed = sanitizePublishMessage(`Lype became version 173: Tested /v1/models on 127.0.0.1:8420 with helper.py\n\nLatest seal: ${seal}`);
  assert.ok(!scrubbed.includes('/v1'));
  assert.ok(!scrubbed.includes('127.0.0.1'));
  assert.ok(!scrubbed.includes(':8420'));
  assert.ok(!scrubbed.includes('helper.py'));
  assert.ok(scrubbed.includes(`Latest seal: ${seal}`));

  const tmp = mkdtempSync(join(tmpdir(), 'iterant-git-id-'));
  dirs.push(tmp);
  const calls = [];
  let checks = 0;
  const fakeGit = async (_dir, ...args) => {
    calls.push(args);
    const cmd = args.join(' ');
    if (cmd === 'rev-parse --git-common-dir') return { stdout: tmp, stderr: '' };
    if (cmd === 'diff --cached --quiet -- .') throw new Error('has changes');
    if (cmd === 'rev-list --count HEAD..@{u}') return { stdout: '0\n', stderr: '' };
    return { stdout: '', stderr: '' };
  };

  await syncGitDir(tmp, `Lype became version 173: Quiet Stone\n\nLatest seal: ${seal}`, {
    gitRunner: fakeGit,
    preCommitCheck: async () => {
      checks++;
    },
  });

  assert.equal(checks, 1);
  const commitCall = calls.find((a) => a.includes('commit'));
  assert.ok(commitCall, 'commit was invoked');
  assert.ok(commitCall.includes(`user.name=${PUBLISH_GIT_NAME}`));
  assert.ok(commitCall.includes(`user.email=${PUBLISH_GIT_EMAIL}`));
  assert.equal(commitCall.at(-1), '.');
});
