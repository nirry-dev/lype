// Writes a static, read-only copy of a life: the same viewer plus its public records, for any static host.
//   node server/export.js --out ../site/lype                 export ./data
//   node server/export.js --out ../site/lype --data demo     export another life
// Only what the public may see is written (screened letters, no visitor keys, no withheld replies).
// The lives that lived here before it (data/ancestors/) are exported beside it, each replayable at ancestors/<k>/.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadConfig } from './config.js';
import { Life } from './life.js';
import { createStore, pad } from './store.js';
import { loadCatalogue } from './models.js';
import { outbox } from './pals.js';
import * as views from './views.js';

/** The page with a way back to the site it lives on at the left of its header (publish.home), if there is one. */
export function withHome(page, home) {
  if (!/^https:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(home?.url || '') || !home.name) return page;
  const name = escapeHtml(home.name);
  const link = `<a class="home-link" href="${home.url}" aria-label="${name}, home"><span class="home-mark" aria-hidden="true">◢</span>${name}</a><span class="home-sep" aria-hidden="true">/</span>`;
  return page.replace('<header class="top">', `<header class="top">
      ${link}`);
}

/**
 * The page under its site's own menu: the `<header class="site-header">` of one of that site's pages (publish.header), with
 * the link to this page marked. Read again at every export, so the menu here is the site's as it is now. Without one the
 * page is left as it was.
 */
export function withHeader(page, sitePage, url) {
  const header = sitePage?.match(/<header\b[^>]*\bclass="[^"]*\bsite-header\b[^"]*"[^>]*>[\s\S]*?<\/header>/)?.[0];
  if (!header) return page;
  const here = /^https:\/\/[^/]+(\/[^?#]*)/.exec(url || '')?.[1];
  const marked = header
    .replace(/\r\n/g, '\n')
    .replace(/ aria-current="[^"]*"/g, '')
    .replace(/<a\b[^>]*?\shref="([^"?#]*)[^"]*"/g, (link, path) => (here && here !== '/' && path === here ? `${link} aria-current="page"` : link));
  return page.replace('<body>', () => `<body>\n${marked}`);
}

/**
 * Keeps the title and description its site gave this page (or those set in publish.title / publish.description), so a
 * nightly export does not overwrite "Orea · Nirry Labs" or a page-specific description back to web/index.html's defaults.
 */
export function withPageMeta(page, existingPage = '', publish = {}) {
  let out = page;
  const prevTitle = existingPage?.match(/<title>[\s\S]*?<\/title>/)?.[0];
  if (publish?.title) out = out.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(publish.title)}</title>`);
  else if (prevTitle) out = out.replace(/<title>[\s\S]*?<\/title>/, () => prevTitle);

  const descRe = /<meta\b[^>]*\bname="description"[^>]*>/i;
  const prevDesc = existingPage?.match(descRe)?.[0];
  if (publish?.description) out = out.replace(descRe, () => `<meta name="description" content="${escapeHtml(publish.description)}" />`);
  else if (prevDesc) out = out.replace(descRe, () => prevDesc);
  return out;
}

/** The page with the stylesheets of the site it is published in after its own (publish.styles): paths on that site, or https addresses. */
export function withStyles(page, styles) {
  const links = (Array.isArray(styles) ? styles : [])
    .filter((href) => /^(https:\/\/[\w.-]+(:\d+)?)?\/(?!\/)[\w./-]+\.css$/.test(href))
    .map((href) => `<link rel="stylesheet" href="${href}" />`);
  return links.length ? page.replace('</head>', `  ${links.join('\n    ')}\n  </head>`) : page;
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const RM_OPTS = { recursive: true, force: true, maxRetries: 8, retryDelay: 250 };
function replaceDir(stageDir, targetDir) {
  rmSync(targetDir, RM_OPTS);
  try {
    renameSync(stageDir, targetDir);
  } catch (err) {
    if (!['EPERM', 'EBUSY', 'EACCES', 'EXDEV'].includes(err.code)) throw err;
    cpSync(stageDir, targetDir, { recursive: true });
    rmSync(stageDir, RM_OPTS);
  }
}

/** Writes one life (cfg.dataDir) to `out`, and the lives before it to out/ancestors/<k>/. Returns what it wrote. */
export function exportLife(cfg, out, { relayUrl = '', allModels = true } = {}) {
  const store = createStore(cfg.dataDir);
  const files = store.list('cycles');
  const lastRecord = files.length ? store.read(`cycles/${files.at(-1)}`) : null;
  const life = new Life({ config: cfg, store, brain: { label: lastRecord?.brain || 'unknown', kind: 'recorded' } });

  const dataStage = join(out, `.data-stage-${process.pid}`);
  const write = (rel, data) => {
    const file = rel.startsWith('data/') ? join(dataStage, rel.slice(5)) : join(out, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  };

  // Stage all data/ files first, then swap cleanly so a transient Windows file lock can't leave out/data half-deleted.
  mkdirSync(out, { recursive: true });
  rmSync(dataStage, RM_OPTS);
  mkdirSync(dataStage, { recursive: true });

  const snapshotAt = new Date().toISOString();
  const gpu = lastRecord?.senses?.gpu;
  const state = {
    ...life.publicState(),
    phase: 'recorded',
    detail: '',
    busy: false,
    paused: false,
    nextWakeAt: null,
    live: null,
    senses: lastRecord ? { ...lastRecord.senses, gpu: gpu ? { tempC: gpu.tempC, util: gpu.util, memUsedMb: gpu.memUsedMb, memTotalMb: gpu.memTotalMb, name: gpu.name } : null } : null,
    snapshotAt,
  };
  try {
    write('data/state.json', state);
    write('data/journey.json', life.journey());
    const letters = views.letters(life);
    write('data/letters.json', letters);
    write('data/works.json', views.works(life, store));
    write('data/life.json', views.replay(life, store));
    write('data/atlas.json', views.atlas(life, store));
    write('data/world.json', views.world(life));
    const errands = views.errands(life);
    write('data/errands.json', errands);
    // the photos people brought back for its errands or sent with a letter (only those its keeper let through)
    for (const photo of [...errands.flatMap((e) => e.returns).map((r) => r.photo), ...letters.flatMap((l) => [l.photo, l.still])]) {
      if (!photo) continue;
      mkdirSync(join(dataStage, 'returns'), { recursive: true });
      copyFileSync(store.path(photo), join(dataStage, photo));
    }
    // the last picture of its place it was shown, beside what it saw there
    const seen = views.world(life).sight;
    if (seen && existsSync(store.path(seen.image))) {
      mkdirSync(join(dataStage, 'sights'), { recursive: true });
      copyFileSync(store.path(seen.image), join(dataStage, seen.image));
    }
    write('data/chain.json', views.chain(life));
    write('data/outbox.json', outbox(life, { file: true }));
    write('data/thread.json', views.thread(life));
    write('data/neighbor.json', life.neighbor ? { ...life.neighbor, holds: false } : null);
    for (const night of life.nights) write(`data/nights/${pad(night.n, 4)}.json`, views.night(store, night.n));
    const copyWork = (n) => {
      const svg = store.path(`works/${pad(n)}.svg`);
      if (!existsSync(svg)) return;
      mkdirSync(join(dataStage, 'works'), { recursive: true });
      copyFileSync(svg, join(dataStage, `works/${pad(n)}.svg`));
    };
    for (const c of life.cycles) {
      const to = life.addressee(c.n)?.name;
      write(`data/cycles/${pad(c.n)}.json`, to ? { ...views.cycle(store, c.n), to } : views.cycle(store, c.n));
      copyWork(c.n);
    }
    // What it asked to be made, once made (and never the pictures they were made from).
    for (const t of life.state.world.things) {
      for (const p of t.form?.parts || []) {
        const bin = p.made && store.path(`made/${p.made}.bin`);
        if (!bin || !existsSync(bin)) continue;
        mkdirSync(join(dataStage, 'made'), { recursive: true });
        copyFileSync(bin, join(dataStage, `made/${p.made}.bin`));
      }
    }
    // Drawings it inherited with its place were made by its parent, not in any of its own cycles.
    for (const t of life.state.world.things) if (t.sprite) copyWork(t.sprite);

    replaceDir(dataStage, join(out, 'data'));
  } finally {
    if (existsSync(dataStage)) rmSync(dataStage, RM_OPTS);
  }

  // The viewer itself, told to read the snapshot instead of the live API.
  const web = join(ROOT, 'web');
  // Stamped URLs, so a browser (or a CDN) holding the previous export's files can't pair them with this page.
  const stamp = snapshotAt.replace(/\D/g, '').slice(0, 14);
  const relayMeta = /^https:\/\/[\w.-]+(:\d+)?\/?$|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(relayUrl || '') ? `\n    <meta name="iterant-relay" content="${relayUrl.replace(/\/$/, '')}" />` : '';
  const bare = readFileSync(join(web, 'index.html'), 'utf8');
  const prev = existsSync(join(out, 'index.html')) ? readFileSync(join(out, 'index.html'), 'utf8') : '';
  const site = cfg.publish?.header && existsSync(cfg.publish.header) ? readFileSync(cfg.publish.header, 'utf8') : '';
  let under = withHeader(bare, site, cfg.publish?.url);
  if (under === bare && prev) under = withHeader(bare, prev, cfg.publish?.url);
  // The site's menu has its own way home; without that menu, the page gets one.
  const titled = withPageMeta(under === bare ? withHome(bare, cfg.publish?.home) : under, prev, cfg.publish);
  const page = withStyles(titled, cfg.publish?.styles)
    .replace('<meta name="color-scheme" content="dark" />', `<meta name="color-scheme" content="dark" />\n    <meta name="iterant-snapshot" content="data/" />${relayMeta}`)
    .replace('href="style.css"', `href="style.css?v=${stamp}"`)
    .replace('src="app.js"', `src="app.js?v=${stamp}"`);
  write('index.html', page);
  // The modules it imports are stamped too: a browser holding last night's world.js must not run it under tonight's app.js.
  const stamped = (src) => src.replace(/(\bfrom\s+'\.{1,2}\/[^'?]+\.js)'/g, `$1?v=${stamp}'`);
  for (const rel of ['app.js', 'atlas.js', 'presence.js', 'world.js', 'style.css', 'lib/svgclean.js', 'lib/seal.js', 'lib/form.js', 'lib/town.js', 'lib/route.js', 'lib/terrain.js']) {
    if (!existsSync(join(web, rel))) continue;
    const src = readFileSync(join(web, rel), 'utf8');
    write(rel, rel.endsWith('.js') ? stamped(src) : src);
  }

  // The things it can borrow: all of them for a life that may still borrow more while people watch; for a life that
  // has ended, only what it borrowed.
  const catalogue = loadCatalogue();
  const used = new Set(life.state.world?.things.flatMap((t) => [...(t.form?.parts || []).map((p) => p.model), ...(t.around || []).map((a) => a.model)].filter(Boolean)) || []);
  for (const q of life.state.world?.quarters || []) for (const name of q.street || []) used.add(catalogue.byName.get(name)?.id); // what lines its streets
  if (catalogue.models.length) write('models/catalogue.json', readFileSync(join(web, 'models', 'catalogue.json'), 'utf8'));
  for (const m of catalogue.models) {
    if (!allModels && !used.has(m.id)) continue;
    mkdirSync(dirname(join(out, 'models', `${m.id}.bin`)), { recursive: true });
    copyFileSync(join(web, 'models', `${m.id}.bin`), join(out, 'models', `${m.id}.bin`));
  }

  // The lives before it: each its own read-only page, with no relay (they will never be live again).
  const ancestors = life.lineage.filter((a) => existsSync(join(cfg.dataDir, a.dir, 'state.json')));
  for (const a of ancestors) exportLife({ ...cfg, dataDir: join(cfg.dataDir, a.dir) }, join(out, a.dir), { allModels: false });
  return { name: state.name, cycles: life.cycles.length, nights: life.nights.length, ancestors: ancestors.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const outArg = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
  if (!outArg) {
    console.error('usage: node server/export.js --out <folder> [--data <life folder>]');
    process.exit(1);
  }
  const cfg = loadConfig(argv);
  if (!existsSync(join(cfg.dataDir, 'state.json'))) {
    console.error(`there is no life in ${cfg.dataDir} to export`);
    process.exit(1);
  }
  // --relay <url>: when the creature is reachable through that relay, the page goes live; when not, it plays this copy.
  const relayUrl = argv.includes('--relay') ? argv[argv.indexOf('--relay') + 1] : '';
  const out = resolve(outArg);
  // Ensure the shared site page we read `<header class="site-header">` from is up to date even if a sibling creature briefly held git's lock.
  if (cfg.publish?.git && cfg.publish?.header && cfg.publish?.dir && out === resolve(cfg.publish.dir) && existsSync(dirname(cfg.publish.header))) {
    for (let i = 0; i < 4; i++) {
      try {
        execFileSync('git', ['-C', dirname(cfg.publish.header), 'pull', '-q', '--ff-only'], { windowsHide: true, stdio: 'ignore' });
        break;
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
      }
    }
  }
  const done = exportLife(cfg, out, { relayUrl });
  console.log(`Exported ${done.cycles} cycles and ${done.nights} nights of ${done.name || 'an unnamed life'}${done.ancestors ? ` (and the ${done.ancestors} before it)` : ''} to ${out}`);
}
