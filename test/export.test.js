// The published page keeps what its site adds to it: the way home, the site's menu, its title, and its stylesheets.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig, ROOT } from '../server/config.js';
import { exportLife, withHeader, withHome, withPageMeta, withStyles } from '../server/export.js';
import { syncGitDir } from '../server/publish.js';

const page = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

test('a site\'s stylesheets are linked once each, after the page\'s own', () => {
  const out = withStyles(page, ['/art/illustrations.css', 'https://example.com/more.css']);
  const at = (s) => out.indexOf(s);
  assert.ok(at('href="style.css"') < at('href="/art/illustrations.css"'));
  assert.ok(at('href="/art/illustrations.css"') < at('href="https://example.com/more.css"'));
  assert.ok(at('href="https://example.com/more.css"') < at('</head>'));
  assert.equal(out.split('/art/illustrations.css').length, 2);
  assert.equal(out.split('</head>').length, 2);
});

test('no stylesheets, or ones that are not plain addresses, leave the page as it was', () => {
  for (const styles of [undefined, null, [], 'x.css', ['art.css', '//example.com/a.css', 'http://example.com/a.css', '/a.css"><script>', 7]]) {
    assert.equal(withStyles(page, styles), page);
  }
});

test('the way home and the stylesheets go together', () => {
  const out = withStyles(withHome(page, { url: 'https://example.com/', name: 'Example' }), ['/art/a.css']);
  assert.match(out, /<header class="top">\s*<a class="home-link" href="https:\/\/example\.com\/"/);
  assert.match(out, /<link rel="stylesheet" href="\/art\/a\.css" \/>\n {2}<\/head>/);
});

const site = `<!doctype html>
<body>\r
<header class="site-header">\r
  <a class="site-logo" href="/">Example</a>
  <a href="/journey/" aria-current="page">Journey</a>
  <a class="lype" href="/lype/#/place?lens=follow">It costs $1 or $& more</a>
</header>
<header class="hero">not this one</header>`;

test("the site's own menu goes above the page's header, with the link to this page marked", () => {
  const out = withHeader(page, site, 'https://example.com/lype/');
  assert.match(out, /<body>\n<header class="site-header">\n {2}<a class="site-logo" href="\/">/);
  assert.ok(out.indexOf('</header>') < out.indexOf('<header class="top">'));
  assert.match(out, /href="\/lype\/#\/place\?lens=follow" aria-current="page">It costs \$1 or \$& more</);
  assert.equal(out.split('aria-current=').length, page.split('aria-current=').length + 1); // and no other
  assert.ok(!out.includes('not this one'));
  assert.ok(!out.includes('\r'));
});

test('a page the menu has no link to marks none, and a site page without a menu changes nothing', () => {
  assert.equal(withHeader(page, site, 'https://example.com/sibling/').split('aria-current=').length, page.split('aria-current=').length);
  assert.equal(withHeader(page, site, 'https://example.com/').split('aria-current=').length, page.split('aria-current=').length);
  for (const none of ['', undefined, '<header class="top"></header>']) assert.equal(withHeader(page, none, 'https://example.com/lype/'), page);
});

test('withHeader keeps world-switch scripts, tolerates header attributes, and keeps every viewer hook world-switch needs', () => {
  const richSite = `<!doctype html><body>
<header class="site-header shared" data-nav="v2">
<script type="module" src="/world-switch.js"></script>
<div class="site-row">
  <a class="site-logo" href="/">Nirry Labs</a>
  <nav class="site-links" aria-label="Primary">
    <a href="/experiments/">Experiments</a>
    <a class="lype" href="/lype/#/place?lens=follow">Lype</a>
  </nav>
</div>
</header></body>`;
  const lypeOut = withHeader(page, richSite, 'https://nirry.net/lype/');
  const oreaOut = withHeader(page, richSite, 'https://nirry.net/sibling/');
  for (const out of [lypeOut, oreaOut]) {
    assert.match(out, /<script type="module" src="\/world-switch\.js"><\/script>/);
    assert.match(out, /<header class="top">\s*<a class="brand" href="#\/"/);
    assert.match(out, /id="brand-dot"/);
    assert.match(out, /id="brand-name"/);
    assert.match(out, /id="brand-version"/);
    assert.match(out, /<nav class="tabs" id="tabs"/);
    assert.match(out, /id="pal-tab"/);
    assert.match(out, /class="status" id="status"/);
  }
  assert.match(lypeOut, /class="lype" href="\/lype\/#\/place\?lens=follow" aria-current="page"/);
  assert.doesNotMatch(oreaOut, /aria-current="page"/);
});

test('withPageMeta and exportLife preserve site-customized title and description across nightly re-exports', () => {
  const existing = page
    .replace('<title>Lype</title>', () => '<title>Orea · Nirry Labs</title>')
    .replace(
      /<meta\b[^>]*\bname="description"[^>]*>/,
      () => '<meta name="description" content="Explore Orea’s world ($1 &amp; $&amp;) and follow the letters from Lype.">',
    );
  const kept = withPageMeta(page, existing);
  assert.match(kept, /<title>Orea · Nirry Labs<\/title>/);
  assert.match(kept, /content="Explore Orea’s world \(\$1 &amp; \$&amp;\) and follow the letters from Lype\."/);

  // Explicit publish.title / publish.description override when configured
  const overridden = withPageMeta(page, existing, { title: 'Custom · $1', description: 'Desc $& here' });
  assert.match(overridden, /<title>Custom · \$1<\/title>/);
  assert.match(overridden, /<meta name="description" content="Desc \$&amp; here" \/>/);

  // Full exportLife re-export test on demo-life
  const tmp = mkdtempSync(join(tmpdir(), 'lype-export-nav-'));
  try {
    const lifeDir = join(tmp, 'life');
    const siteDir = join(tmp, 'site');
    mkdirSync(siteDir, { recursive: true });
    const outDir = join(siteDir, 'sibling');
    cpSync(join(ROOT, 'examples', 'demo-life'), lifeDir, { recursive: true });
    const siteIndex = join(siteDir, 'index.html');
    writeFileSync(
      siteIndex,
      `<!doctype html><html><body><header class="site-header">\n<script type="module" src="/world-switch.js"></script>\n<div class="site-row"><a class="site-logo" href="/">Nirry Labs</a><nav class="site-links"><a class="lype" href="/lype/#/place?lens=follow">Lype</a></nav></div>\n</header></body></html>`,
    );
    const cfg = loadConfig(['--data', lifeDir]);
    cfg.publish = {
      dir: outDir,
      git: false,
      url: 'https://nirry.net/sibling/',
      home: { url: 'https://nirry.net/', name: 'Nirry' },
      header: siteIndex,
      styles: ['/art/illustrations.css', '/navigation.css'],
    };
    exportLife(cfg, outDir);
    // Simulate Astra customizing sibling/index.html title & description in the site repo
    const idxFile = join(outDir, 'index.html');
    const customized = readFileSync(idxFile, 'utf8')
      .replace('<title>Lype</title>', '<title>Orea · Nirry Labs</title>')
      .replace(
        /<meta name="description" content="[^"]*" \/>/,
        '<meta name="description" content="Explore Orea’s world and follow the letters from Lype that helped shape it. A creative project from Nirry Labs." />',
      );
    writeFileSync(idxFile, customized);

    // Next nightly sleep re-exports into outDir: must preserve title, description, world-switch.js, and /navigation.css
    exportLife(cfg, outDir);
    const afterNight = readFileSync(idxFile, 'utf8');
    assert.match(afterNight, /<title>Orea · Nirry Labs<\/title>/);
    assert.match(
      afterNight,
      /<meta name="description" content="Explore Orea’s world and follow the letters from Lype that helped shape it\. A creative project from Nirry Labs\." \/>/,
    );
    assert.match(afterNight, /<script type="module" src="\/world-switch\.js"><\/script>/);
    assert.match(afterNight, /<link rel="stylesheet" href="\/navigation\.css" \/>/);

    // Even if site/index.html is temporarily empty during an edit, fallback keeps existing site-header
    writeFileSync(siteIndex, '<!doctype html><html><body>editing...</body></html>');
    exportLife(cfg, outDir);
    const afterFallback = readFileSync(idxFile, 'utf8');
    assert.match(afterFallback, /<script type="module" src="\/world-switch\.js"><\/script>/);
    assert.match(afterFallback, /<title>Orea · Nirry Labs<\/title>/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('syncGitDir aborts cleanly on rebase conflict and re-exports cleanly if upstream updated header/index.html', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'lype-pub-nav-'));
  try {
    const calls = [];
    let rebaseTries = 0;
    let reExported = 0;
    const fakeGit = async (_dir, ...args) => {
      calls.push(args.join(' '));
      const cmd = args.join(' ');
      if (cmd === 'rev-parse --git-common-dir') return { stdout: tmp, stderr: '' };
      if (cmd === 'diff --cached --quiet -- .') throw new Error('has changes');
      if (cmd === 'rev-list --count HEAD..@{u}') return { stdout: rebaseTries === 0 ? '1\n' : '0\n', stderr: '' };
      if (cmd === 'pull -q --rebase') {
        rebaseTries++;
        if (rebaseTries === 1) throw new Error('CONFLICT (content): Merge conflict in sibling/index.html');
        return { stdout: '', stderr: '' };
      }
      return { stdout: '', stderr: '' };
    };
    const ok = await syncGitDir(tmp, 'Orea became version 156', {
      gitRunner: fakeGit,
      reExport: async () => {
        reExported++;
      },
    });
    assert.equal(ok, true);
    assert.equal(reExported, 1);
    assert.ok(calls.includes('rebase --abort'));
    assert.ok(calls.includes('reset --mixed HEAD~1'));
    assert.ok(calls.includes('push -q'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('exportLife stages data/ cleanly, removes stale files on swap, and leaves no .data-stage residue', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'lype-export-stage-'));
  try {
    const lifeDir = join(tmp, 'life');
    const outDir = join(tmp, 'out');
    cpSync(join(ROOT, 'examples', 'demo-life'), lifeDir, { recursive: true });
    mkdirSync(join(outDir, 'data', 'cycles'), { recursive: true });
    writeFileSync(join(outDir, 'data', 'stale.json'), '{"stale":true}');
    writeFileSync(join(outDir, 'data', 'cycles', '999999.json'), '{"stale":true}');

    const cfg = loadConfig(['--data', lifeDir]);
    exportLife(cfg, outDir, { allModels: false });

    assert.equal(existsSync(join(outDir, 'data', 'state.json')), true);
    assert.equal(existsSync(join(outDir, 'data', 'stale.json')), false);
    assert.equal(existsSync(join(outDir, 'data', 'cycles', '999999.json')), false);
    assert.deepEqual(
      readdirSync(outDir).filter((name) => name.startsWith('.data-stage-')),
      [],
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
