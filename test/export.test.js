// The published page keeps what its site adds to it: the way home and the site's own stylesheets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withHome, withStyles } from '../server/export.js';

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
