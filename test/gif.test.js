// GIFs sent with a letter: read without trusting them, cleaned, decoded the way a browser plays them, shown to its eyes
// as a few moments side by side, fetched from GIPHY only from GIPHY, and carried through a letter's life (held for its
// keeper, looked at, shown moving or still, and thrown away when turned down).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { after, test } from 'node:test';
import { createBrain } from '../server/brain.js';
import { loadConfig } from '../server/config.js';
import { cleanGif, fetchGiphy, giphyId, lzw, moments, parseGif, render, sheet, still, takeGif } from '../server/gif.js';
import { Life, publicCycle } from '../server/life.js';
import { createStore } from '../server/store.js';
import * as views from '../server/views.js';

// ---------- a small GIF writer, for the tests (real LZW, so the reader is tested on real streams) ----------

function lzwEncode(minCode, indexes) {
  const clear = 1 << minCode;
  const eoi = clear + 1;
  let size = minCode + 1;
  let next = eoi + 1;
  let dict = new Map();
  const out = [];
  let acc = 0;
  let bits = 0;
  const emit = (code) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  };
  emit(clear);
  let w = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const k = indexes[i];
    const key = w * 4096 + k;
    if (dict.has(key)) {
      w = dict.get(key);
      continue;
    }
    emit(w);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      size = minCode + 1;
      next = eoi + 1;
    }
    w = k;
  }
  emit(w);
  emit(eoi);
  if (bits > 0) out.push(acc & 0xff);
  return Buffer.from(out);
}

const subBlocks = (data) => {
  const out = [];
  for (let i = 0; i < data.length; i += 255) out.push(Buffer.from([Math.min(255, data.length - i)]), data.subarray(i, i + 255));
  out.push(Buffer.from([0]));
  return Buffer.concat(out);
};

/** A GIF: `palette` (a power of two long), frames of colour indexes, and any extra blocks set in before the frames. */
function makeGif({ w, h, palette, frames, loop = 0, extras = [] }) {
  const bitsFor = (n) => Math.max(1, Math.ceil(Math.log2(n)));
  const pb = bitsFor(palette.length);
  const head = Buffer.alloc(13);
  head.write('GIF89a', 0, 'latin1');
  head.writeUInt16LE(w, 6);
  head.writeUInt16LE(h, 8);
  head[10] = 0x80 | (pb - 1);
  const gct = Buffer.alloc(3 * (1 << pb));
  palette.forEach((c, i) => gct.set(c, i * 3));
  const parts = [head, gct];
  if (loop != null) parts.push(Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0', 'latin1'), 3, 1, loop & 0xff, loop >> 8, 0]));
  parts.push(...extras);
  for (const f of frames) {
    const fw = f.w ?? w;
    const fh = f.h ?? h;
    const t = f.transparent ?? -1;
    parts.push(Buffer.from([0x21, 0xf9, 4, ((f.disposal ?? 0) << 2) | (t >= 0 ? 1 : 0), (f.delay ?? 10) & 0xff, (f.delay ?? 10) >> 8, t >= 0 ? t : 0, 0]));
    const d = Buffer.alloc(10);
    d[0] = 0x2c;
    d.writeUInt16LE(f.x ?? 0, 1);
    d.writeUInt16LE(f.y ?? 0, 3);
    d.writeUInt16LE(fw, 5);
    d.writeUInt16LE(fh, 7);
    d[9] = f.interlaced ? 0x40 : 0;
    let idx = f.idx;
    if (f.interlaced) {
      const rows = [];
      for (const [s, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = s; r < fh; r += step) rows.push(r);
      idx = rows.flatMap((r) => idx.slice(r * fw, (r + 1) * fw));
    }
    const minCode = Math.max(2, pb);
    parts.push(d, Buffer.from([minCode]), subBlocks(lzwEncode(minCode, idx)));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];
const BLACK = [0, 0, 0];
const comment = Buffer.concat([Buffer.from([0x21, 0xfe]), subBlocks(Buffer.from('secret-comment: taken at home'))]);
const xmp = Buffer.concat([Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('XMP DataXMP', 'latin1'), subBlocks(Buffer.from('<x:xmpmeta>GPS 49.2827,-123.1207</x:xmpmeta>'))]);

/** Three frames: all red; then a green square in the middle, cleared after; then blue in one corner over see-through. */
const animated = () =>
  makeGif({
    w: 4,
    h: 4,
    palette: [BLACK, RED, GREEN, BLUE],
    extras: [comment, xmp],
    frames: [
      { idx: Array(16).fill(1), delay: 10 },
      { x: 1, y: 1, w: 2, h: 2, idx: Array(4).fill(2), delay: 20, disposal: 2 },
      { idx: Array.from({ length: 16 }, (_, i) => (i === 15 ? 3 : 0)), transparent: 0, delay: 0 },
    ],
  });

const px = (rgba, w, x, y) => Array.from(rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));

// ---------- reading and cleaning ----------

test('a GIF is read for what it is: its size, frames, timing and loop', () => {
  const g = parseGif(animated());
  assert.equal(g.width, 4);
  assert.equal(g.frames.length, 3);
  assert.deepEqual(
    g.frames.map((f) => [f.x, f.y, f.w, f.h, f.delay, f.disposal, f.transparent]),
    [
      [0, 0, 4, 4, 10, 0, -1],
      [1, 1, 2, 2, 20, 2, -1],
      [0, 0, 4, 4, 0, 0, 0],
    ],
  );
  assert.equal(g.ms, 100 + 200 + 100, 'a frame with no delay shows for 100 ms, as browsers show it');
  assert.equal(g.loop, 0);
});

test('cleaning keeps the picture and drops comments and other programs’ data (where places and cameras hide)', () => {
  const raw = animated();
  assert.ok(raw.includes('secret-comment') && raw.includes('GPS 49.2827'));
  const c = cleanGif(raw);
  assert.ok(!c.data.includes('secret-comment'), 'the comment is gone');
  assert.ok(!c.data.includes('GPS'), 'the XMP is gone');
  assert.ok(!c.data.includes('XMP DataXMP'));
  assert.ok(c.data.includes('NETSCAPE2.0'), 'it still loops');
  assert.deepEqual([c.width, c.height, c.frames, c.ms, c.loop], [4, 4, 3, 400, 0]);
  // and it plays exactly as before
  const before = render(parseGif(raw), [0, 1, 2]);
  const after_ = render(parseGif(c.data), [0, 1, 2]);
  assert.deepEqual(after_, before);
  // cleaning a clean GIF changes nothing
  assert.deepEqual(cleanGif(c.data).data, c.data);
});

test('anything that is not a GIF it can take is turned away, with a reason', () => {
  const no = (buf, why, limits) => assert.throws(() => parseGif(buf, limits), (err) => err.status === 400 && why.test(err.message));
  no(Buffer.from('\xff\xd8\xff\xe0 this is a jpeg, not a gif', 'latin1'), /not a GIF/);
  no(Buffer.from('GIF89a'), /too short/);
  no(animated().subarray(0, 40), /cut short/);
  const wide = animated();
  wide.writeUInt16LE(5000, 6);
  no(wide, /more than 1200 pixels/);
  no(animated(), /more than 2 frames/, { side: 1200, frames: 2, pixels: 1e9 });
  no(animated(), /too large to look at/, { side: 1200, frames: 400, pixels: 20 });
  const bad = animated();
  bad[bad.length - 1] = 0x99; // where its trailer was: something that is no block at all
  no(bad, /damaged/);
  // no colours anywhere
  const grey = makeGif({ w: 2, h: 2, palette: [BLACK, RED], frames: [{ idx: [0, 1, 1, 0] }] });
  grey[10] &= 0x7f;
  no(Buffer.concat([grey.subarray(0, 13), grey.subarray(19)]), /no colours/);
  // and a missing trailer is forgiven, as browsers forgive it
  assert.equal(parseGif(animated().subarray(0, -1)).frames.length, 3);
});

test('a frame larger than the screen it claims grows the screen (as browsers do), within the side limit', () => {
  const g = makeGif({ w: 2, h: 2, palette: [BLACK, RED], frames: [{ w: 6, h: 3, idx: Array(18).fill(1) }] });
  const p = parseGif(g);
  assert.deepEqual([p.width, p.height], [6, 3]);
  const c = cleanGif(g);
  assert.deepEqual([c.width, c.height, c.data.readUInt16LE(6), c.data.readUInt16LE(8)], [6, 3, 6, 3], 'and is written out so');
  assert.deepEqual(px(render(parseGif(c.data), [0])[0], 6, 5, 2), [...RED, 255], 'what is kept, shown still and shown to its eyes is the whole of it');
  const huge = makeGif({ w: 1, h: 1, palette: [BLACK, RED], frames: [{ x: 1199, w: 2, h: 1, idx: [1, 1] }] });
  assert.throws(() => parseGif(huge), /more than 1200 pixels/);
});

test('bytes hidden after a frame’s picture (which nothing shows) do not survive cleaning', () => {
  const g = makeGif({ w: 2, h: 2, palette: [BLACK, RED], frames: [{ idx: [1, 0, 0, 1] }] });
  // set a payload in after the end of its compressed picture, inside the frame's data
  const p = parseGif(g);
  const f = p.frames[0];
  const used = lzw(f.minCode, f.data, 4).used;
  assert.ok(used > 0 && used <= f.data.length);
  const payload = Buffer.from('<x:xmpmeta>GPS 49.28,-123.12 secret</x:xmpmeta>');
  const start = g.indexOf(Buffer.from([f.minCode, f.data.length])) + 1; // where its data's one sub-block begins
  const smuggled = Buffer.concat([g.subarray(0, start), Buffer.from([f.data.length + payload.length]), f.data, payload, g.subarray(start + 1 + f.data.length)]);
  assert.ok(smuggled.includes('secret'));
  assert.deepEqual(render(parseGif(smuggled), [0]), render(p, [0]), 'it shows the same');
  const c = cleanGif(smuggled);
  assert.ok(!c.data.includes('secret'), 'the payload is gone');
  assert.deepEqual(render(parseGif(c.data), [0]), render(p, [0]), 'and the picture is whole');
});

// ---------- playing it ----------

test('it is played as a browser plays it: frames over what was there, cleared where they say, see-through where they are', () => {
  const g = parseGif(animated());
  const [a, b, c] = render(g, [0, 1, 2]);
  assert.deepEqual(px(a, 4, 0, 0), [...RED, 255]);
  assert.deepEqual(px(b, 4, 1, 1), [...GREEN, 255], 'the green square over the red');
  assert.deepEqual(px(b, 4, 0, 0), [...RED, 255]);
  assert.deepEqual(px(c, 4, 1, 1), [0, 0, 0, 0], 'the square was cleared to nothing, and the next frame is see-through there');
  assert.deepEqual(px(c, 4, 0, 0), [...RED, 255], 'outside it, the red stays');
  assert.deepEqual(px(c, 4, 3, 3), [...BLUE, 255]);
});

test('an interlaced frame comes out in the right row order', () => {
  const rows = Array.from({ length: 10 }, (_, r) => r % 4);
  const gif = makeGif({ w: 1, h: 10, palette: [BLACK, RED, GREEN, BLUE], frames: [{ idx: rows, interlaced: true }] });
  const [frame] = render(parseGif(gif), [0]);
  const colours = [BLACK, RED, GREEN, BLUE];
  for (let r = 0; r < 10; r++) assert.deepEqual(px(frame, 1, 0, r).slice(0, 3), colours[rows[r]], `row ${r}`);
});

test('its decompression takes long streams whole (codes growing to 12 bits, a full table, cleared and begun again)', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xff;
  const idx = Array.from({ length: 160 * 160 }, (_, i) => (i % 97 < 40 ? rand() : (i >> 3) & 0xff));
  const data = lzwEncode(8, idx);
  assert.deepEqual(Array.from(lzw(8, data, idx.length)), idx);
  // a damaged or short stream gives what it can, and never more than the frame
  const short = lzw(8, data.subarray(0, 300), idx.length);
  assert.equal(short.length, idx.length);
  assert.deepEqual(Array.from(short.subarray(0, 100)), idx.slice(0, 100));
  assert.doesNotThrow(() => lzw(8, Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 64));
});

// ---------- what its eyes are shown ----------

test('it is shown moments spread over one playing, in order, and a single frame is one moment', () => {
  const eight = parseGif(makeGif({ w: 2, h: 2, palette: [BLACK, RED], frames: Array.from({ length: 8 }, (_, i) => ({ idx: [i & 1, 1, 0, 1] })) }));
  assert.deepEqual(moments(eight, 4), [1, 3, 5, 7]);
  assert.deepEqual(moments(eight, 1), [4]);
  const one = parseGif(makeGif({ w: 2, h: 2, palette: [BLACK, RED], frames: [{ idx: [0, 1, 1, 0] }] }));
  assert.deepEqual(moments(one, 4), [0]);
});

/** A PNG's size and kind, and its pixels inflated. */
function readPng(buf) {
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const kind = buf[25];
  let i = 8;
  const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i);
    if (buf.toString('latin1', i + 4, i + 8) === 'IDAT') idat.push(buf.subarray(i + 8, i + 8 + len));
    i += 12 + len;
  }
  return { w, h, kind, raw: inflateSync(Buffer.concat(idat)) };
}

test('its eyes get one sheet of its moments, side by side; pages that keep still get its first moment', () => {
  const s = sheet(animated(), { n: 4, cell: 8 }); // (a 4-pixel GIF made twice as large: 8-pixel cells)
  assert.equal(s.shown, 3, 'three frames: three moments, not four');
  assert.equal(s.frames, 3);
  const p = readPng(s.png);
  assert.equal(p.kind, 2, 'RGB');
  assert.equal(p.w, 8 * 2 + 12);
  assert.equal(p.h, 8 * 2 + 12);
  assert.equal(readPng(sheet(animated(), { cell: 400 }).png).w, 16 * 2 + 12, 'a tiny GIF is made at most four times as large');
  assert.equal(p.raw.length, (p.w * 3 + 1) * p.h);
  const at = (x, y) => Array.from(p.raw.subarray(y * (p.w * 3 + 1) + 1 + x * 3, y * (p.w * 3 + 1) + 1 + x * 3 + 3));
  assert.deepEqual(at(1, 1), RED, 'the first moment, top left');
  assert.deepEqual(at(20 + 4, 4), GREEN, 'the second, top right: the green square');
  assert.deepEqual(at(20 + 1, 1), RED);
  assert.deepEqual(at(4, 20 + 4), [236, 236, 236], 'the third, bottom left: see-through where it was cleared, on a pale ground');
  assert.deepEqual(at(7, 20 + 7), BLUE);

  const one = readPng(still(animated()));
  assert.equal(one.kind, 6, 'RGBA: see-through where it is');
  assert.deepEqual([one.w, one.h], [4, 4]);
  assert.deepEqual(Array.from(one.raw.subarray(1, 5)), [...RED, 255]);
});

// ---------- GIPHY ----------

test('a GIPHY link is known by its page, embed or file; anything else is not one', () => {
  const id = 'JIX9t2j0ZTN9S';
  for (const link of [
    `https://giphy.com/gifs/cat-funny-${id}`,
    `https://giphy.com/gifs/${id}`,
    `https://www.giphy.com/gifs/cat-${id}/`,
    `https://giphy.com/embed/${id}`,
    `https://media.giphy.com/media/${id}/giphy.gif`,
    `https://media3.giphy.com/media/v1.Y2lkPTc5MGI3NjEx/${id}/giphy.gif`,
    `https://i.giphy.com/${id}.gif`,
    `https://i.giphy.com/media/${id}/giphy.webp`,
    `  https://giphy.com/gifs/${id}?utm_source=share  `,
  ])
    assert.equal(giphyId(link), id, link);
  for (const link of [
    `http://giphy.com/gifs/${id}`,
    `https://giphy.com.evil.example/gifs/${id}`,
    `https://evil.example/giphy.com/gifs/${id}`,
    `https://user:pw@giphy.com/gifs/${id}`,
    `https://giphy.com:8443/gifs/${id}`,
    `https://giphy.com/stickers/${id}`,
    `https://giphy.com/clips/${id}`,
    `https://tenor.com/view/cat-${id}`,
    `https://media.giphy.com/media/${id}/../../etc/passwd`,
    'javascript:alert(1)',
    '',
    null,
  ])
    assert.equal(giphyId(link), null, String(link));
});

/** A pretend GIPHY: each URL answered as set out, and every URL asked for kept. */
function fakeGiphy(routes) {
  const asked = [];
  const get = async (url, opts) => {
    asked.push(url);
    assert.equal(opts.redirect, 'manual', 'redirects are never followed blindly');
    const r = routes[url];
    if (!r) return new Response('nope', { status: 404 });
    if (r === 'down') throw new TypeError('fetch failed');
    if (r.to) return new Response(null, { status: 302, headers: { location: r.to } });
    const headers = r.length === false ? {} : { 'content-length': String(r.body.length) };
    return new Response(r.body, { status: 200, headers: { 'content-type': 'image/gif', ...headers } });
  };
  return { asked, get };
}

test('a GIF is fetched from GIPHY only: the original if it is small enough, else a smaller copy; redirects stay on GIPHY', async () => {
  const id = 'abcDEF123';
  const small = animated();
  const big = Buffer.alloc(5000, 1);
  const media = (name) => `https://media.giphy.com/media/${id}/${name}`;

  let g = fakeGiphy({ [media('giphy.gif')]: { body: small } });
  assert.deepEqual(await fetchGiphy(id, { maxBytes: 4000, fetch: g.get }), small);

  // too large (said so up front, or found out while reading): a smaller copy
  g = fakeGiphy({ [media('giphy.gif')]: { body: big }, [media('giphy-downsized-medium.gif')]: { body: big, length: false }, [media('giphy-downsized.gif')]: { body: small } });
  assert.deepEqual(await fetchGiphy(id, { maxBytes: 4000, fetch: g.get }), small);
  assert.deepEqual(g.asked, [media('giphy.gif'), media('giphy-downsized-medium.gif'), media('giphy-downsized.gif')]);
  g = fakeGiphy({ [media('giphy.gif')]: { body: big }, [media('giphy-downsized-medium.gif')]: { body: big }, [media('giphy-downsized.gif')]: { body: big }, [media('200.gif')]: { body: big } });
  await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: g.get }), (err) => err.status === 413 && /smaller copy/.test(err.message));

  // redirects: on to another of GIPHY's media hosts, yes; anywhere else, never
  g = fakeGiphy({ [media('giphy.gif')]: { to: `https://media2.giphy.com/media/${id}/giphy.gif` }, [`https://media2.giphy.com/media/${id}/giphy.gif`]: { body: small } });
  assert.deepEqual(await fetchGiphy(id, { maxBytes: 4000, fetch: g.get }), small);
  for (const to of ['https://evil.example/x.gif', 'http://media2.giphy.com/x.gif', 'http://127.0.0.1:8420/api/admin/state', 'https://giphy.com.evil.example/x.gif']) {
    g = fakeGiphy({ [media('giphy.gif')]: { to } });
    await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: g.get }), (err) => err.status === 424, to);
    assert.equal(g.asked.length, 1, `${to} is never asked`);
  }
  // a redirect loop is given up
  g = fakeGiphy({ [media('giphy.gif')]: { to: media('giphy.gif') } });
  await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: g.get }), (err) => err.status === 424);

  // no such GIF; GIPHY down; an id that is not one
  await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: fakeGiphy({}).get }), (err) => err.status === 404);
  await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: fakeGiphy({ [media('giphy.gif')]: 'down' }).get }), (err) => err.status === 424, 'GIPHY down is GIPHY’s trouble (424), never read as its own being down');
  // one deadline for everything: a GIPHY that never answers is given up on in time, not once per copy
  const hang = async (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const t0 = Date.now();
  const awake = setTimeout(() => {}, 5000); // (an abort timer alone does not keep a test's process going; a server does)
  await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: hang, timeoutMs: 300 }), (err) => err.status === 424);
  clearTimeout(awake);
  assert.ok(Date.now() - t0 < 1500, 'well inside the relay’s wait');
  // a body that stops part way is the same trouble, not an unreadable GIF
  const broken = async () => new Response(new ReadableStream({ pull: (c) => c.error(new Error('reset')) }), { status: 200 });
  await assert.rejects(fetchGiphy(id, { maxBytes: 4000, fetch: broken }), (err) => err.status === 424);
  await assert.rejects(fetchGiphy('../../admin', { maxBytes: 4000, fetch: fakeGiphy({}).get }), (err) => err.status === 400);
});

test('a GIF with a letter is taken as a file or a GIPHY link, cleaned, with its still and how it moves; or turned away', async () => {
  const sent = animated().toString('base64');
  const took = await takeGif({ gif: `data:image/gif;base64,${sent}` }, { maxMb: 1 });
  assert.ok(took.gif && !took.error);
  assert.ok(!took.gif.data.includes('secret-comment'));
  assert.deepEqual(took.gif.moving, { frames: 3, ms: 400, width: 4, height: 4 });
  assert.equal(readPng(took.gif.still).kind, 6);

  assert.equal((await takeGif({ gif: Buffer.alloc(2 * 1048576, 7).toString('base64') }, { maxMb: 1 })).status, 413);
  assert.equal((await takeGif({ gif: Buffer.from('not a gif at all, sorry').toString('base64') }, { maxMb: 1 })).status, 400);
  assert.equal((await takeGif({ gif: '' + '=' }, { maxMb: 1 })).status, 400);
  assert.equal((await takeGif({ giphy: 'https://giphy.com/gifs/abcDEF123' }, { maxMb: 1, giphy: false })).status, 403, 'GIPHY links only when allowed');
  assert.match((await takeGif({ giphy: 'https://example.com/cat.gif' }, { maxMb: 1, giphy: true })).error, /not a link to a GIF on GIPHY/);

  const g = fakeGiphy({ 'https://media.giphy.com/media/abcDEF123/giphy.gif': { body: animated() } });
  const linked = await takeGif({ giphy: 'https://giphy.com/gifs/a-cat-abcDEF123' }, { maxMb: 1, giphy: true, fetch: g.get });
  assert.deepEqual(linked.gif.moving.via, { name: 'GIPHY', url: 'https://giphy.com/gifs/abcDEF123' }, 'where it came from, to credit it');
  const notGif = fakeGiphy({ 'https://media.giphy.com/media/abcDEF123/giphy.gif': { body: Buffer.from('<html>a page, not a gif</html>') } });
  assert.equal((await takeGif({ giphy: 'https://giphy.com/gifs/abcDEF123' }, { maxMb: 1, giphy: true, fetch: notGif.get })).status, 400);
});

// ---------- a letter with a GIF ----------

const dir = mkdtempSync(join(tmpdir(), 'iterant-gif-'));
after(() => rmSync(dir, { recursive: true, force: true }));

function makeLife() {
  const cfg = loadConfig(['--config', 'none.json', '--mock', '--data', dir]);
  cfg.rhythm.nightEvery = 50;
  cfg.courtesy.enabled = false;
  cfg.courtesy.maxGpuBusy = 101;
  const seed = join(dir, 'seed.md');
  writeFileSync(seed, '# Seed\n- You are new.\n');
  cfg.seedFile = seed;
  const brain = createBrain(cfg.brain);
  const asked = [];
  const complete = brain.complete;
  brain.complete = (req) => (asked.push(req), complete(req));
  return { life: new Life({ config: cfg, store: createStore(dir), brain }), asked };
}

test('a letter with a GIF waits for its keeper, is looked at as moments in order, and is shown moving (or still)', async () => {
  const { life, asked } = makeLife();
  life.birth();
  life.welcome();
  assert.ok(life.state.abilities.includes('gifs'), 'born able to take GIFs');
  // one born before GIFs, with photos: told of them on its next waking
  life.state.abilities = life.state.abilities.filter((a) => a !== 'gifs' && a !== 'photos');
  life.welcome();
  assert.deepEqual(life.state.abilities.slice(-2), ['photos', 'gifs'], 'photos first, then GIFs, on the same waking');
  const { gif } = await takeGif({ gif: animated().toString('base64') }, { maxMb: 1 });
  const held = life.addLetter({ from: 'Wren', text: 'This is my cat doing the thing.', person: 'v1', gif });
  assert.equal(held.status, 'held', 'a GIF always waits for a person');
  assert.equal(held.photo, null, 'nobody sees it before its keeper lets it through');
  assert.equal(held.still, undefined);
  assert.equal(held.moving, undefined);
  assert.equal(held.gif, true);
  assert.ok(existsSync(life.store.path(`returns/${held.id}.gif`)));
  assert.ok(existsSync(life.store.path(`returns/${held.id}.still.png`)));
  assert.equal(life.keeperQueue().find((l) => l.id === held.id).heldPhoto, `returns/${held.id}.gif`, 'its keeper sees the GIF');
  assert.ok(life.decide(held.id, 'allow').ok);

  const stored = life.letters.find((l) => l.id === held.id);
  for (let i = 0; i < 3 && !stored.readAt; i++) assert.ok((await life.wake('test')).ok);
  clearTimeout(life.timer);
  assert.ok(stored.readAt, 'it read the letter');
  assert.ok(stored.look?.see, 'it looked at the GIF');
  const look = asked.find((r) => r.kind === 'look');
  assert.equal(look.image.type, 'image/png', 'its eyes get the sheet of moments');
  assert.equal(readPng(Buffer.from(look.image.data, 'base64')).w, 2 * 16 + 12);
  assert.match(look.user, /sent you a letter with a GIF/);
  assert.match(look.user, /shown 3 moments of it side by side, in the order they happen/);
  const read = asked.find((r) => r.user?.includes('This is my cat doing the thing.') && r.kind !== 'look' && r.kind !== 'screen');
  assert.match(read.user, /They sent a GIF with it \(a moving picture, 0\.4 seconds long/);
  assert.match(life.state.milestones.find((m) => m.kind === 'first-moving')?.text || '', /saw something move for the first time: a GIF Wren sent/);

  // the cycle that read it keeps what makes it a GIF (so the page plays it, or keeps it still, and credits it)
  const record = life.store.read(`cycles/${String(stored.readCycle).padStart(6, '0')}.json`).letters.find((l) => l.id === held.id);
  assert.deepEqual([record.photo, record.still, record.moving.frames], [`returns/${held.id}.gif`, `returns/${held.id}.still.png`, 3]);
  // and a look moderation held back stays held back in the public cycle
  const withheld = publicCycle({ letters: [{ ...record, look: { see: 'private', verdict: 'private', withheld: true, reason: 'test' } }] });
  assert.deepEqual(withheld.letters[0].look, { withheld: true });

  const shown = views.letters(life).find((l) => l.id === held.id);
  assert.equal(shown.photo, `returns/${held.id}.gif`);
  assert.equal(shown.still, `returns/${held.id}.still.png`);
  assert.deepEqual(shown.moving, { frames: 3, ms: 400, width: 4, height: 4 });
  assert.ok(shown.look.verdict);

  // one its keeper turns away is not kept, nor its still
  const { gif: again } = await takeGif({ gif: animated().toString('base64') }, { maxMb: 1 });
  const turned = life.addLetter({ from: 'Wren', text: 'And another.', person: 'v1', gif: again });
  assert.ok(life.decide(turned.id, 'reject').ok);
  assert.ok(!existsSync(life.store.path(`returns/${turned.id}.gif`)));
  assert.ok(!existsSync(life.store.path(`returns/${turned.id}.still.png`)));
  assert.equal(life.letters.find((l) => l.id === turned.id).photo, null);
  assert.equal(life.letters.find((l) => l.id === turned.id).still, null);

  // an errand is answered with a photo, never a GIF
  const errandLetter = life.addLetter({ from: 'Wren', text: 'For your errand.', person: 'v1', errand: { id: 'e1', text: 'Bring me a leaf.' }, gif: again });
  assert.ok(!existsSync(life.store.path(`returns/${errandLetter.id}.gif`)));
});
