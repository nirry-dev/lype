// The published page keeps what its site adds to it: the way home and the site's own stylesheets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withHeader, withHome, withStyles } from '../server/export.js';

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
