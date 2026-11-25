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
import { cleanGif, fetchGiphy, giphyId, lzw, moments, motion, parseGif, render, sheet, signatures, still, takeGif, telling } from '../server/gif.js';
import { Life, publicCycle } from '../server/life.js';
import * as mind from '../server/mind.js';
import { Recall } from '../server/recall.js';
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

/** A dot walking across a strip in `phases` steps, then back to the start, `rounds` times (frames of `delay`). */
function walking({ phases = 4, rounds = 2, delay = 25, w = 16, h = 4, reverse = false } = {}) {
  const frames = [];
  const step = Math.floor(w / phases);
  for (let r = 0; r < rounds; r++)
    for (let j = 0; j < phases; j++) {
      const k = reverse ? phases - 1 - j : j;
      const idx = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) idx.push(x >= k * step && x < (k + 1) * step ? 1 : 0);
      frames.push({ idx, delay });
    }
  return makeGif({ w, h, palette: [[245, 240, 225], RED], frames });
}

test('a quick repeating movement is not sampled at the same point every time: the moments show it moving', () => {
  // 8 frames of 250 ms, the same 4-step walk twice: evenly spaced moments all land on the same two steps
  const gif = parseGif(walking());
  const sigs = signatures(gif);
  const even = moments(gif, 4);
  assert.equal(new Set(even.map((k) => k % 4)).size, 2, 'evenly spaced in time, half the walk is never seen');
  const m = motion(gif, sigs);
  assert.equal(m.still, false);
  assert.equal(m.period, 4);
  assert.equal(m.repeatMs, 1000, 'the walk comes round every second');
  assert.equal(m.direction, 'left to right');
  assert.deepEqual(telling(sigs, 4, m.period), [0, 1, 2, 3], 'every step of one walk, in order');
  const s = sheet(walking(), { cell: 32 });
  assert.equal(s.shown, 4);
  assert.deepEqual(s.picked, [0, 1, 2, 3]);
  // going the other way, it says so
  assert.equal(motion(parseGif(walking({ reverse: true }))).direction, 'right to left');
});

/** A GIF of `w`×`h` on a pale ground, one frame per entry of `spots` (each a list of [x, y, w, h] red boxes). */
function boxes({ w, h, spots, delay = 10, palette = [[245, 240, 225], RED] }) {
  const frames = spots.map((list) => {
    const idx = new Array(w * h).fill(0);
    for (const [bx, by, bw, bh] of list) for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) if (x >= 0 && y >= 0 && x < w && y < h) idx[y * w + x] = 1;
    return { idx, delay };
  });
  return makeGif({ w, h, palette, frames });
}

test('small things moving in a large picture are seen to move, and shown across all of their way', () => {
  // a 12-pixel square crossing a 300×200 picture in 15 steps: too small a share of it to change the average much
  const crossing = boxes({ w: 300, h: 200, spots: Array.from({ length: 15 }, (_, k) => [[k * 20, 90, 12, 12]]) });
  const m = motion(parseGif(crossing));
  assert.equal(m.still, false, 'a small thing crossing it moves');
  assert.equal(m.direction, 'left to right');
  const s = sheet(crossing, { cell: 64 });
  assert.equal(s.shown, 4);
  assert.equal(s.picked[0], 0);
  assert.equal(s.picked.at(-1), 14, 'its last step too, not only its first few');
  // an eye blinking, and a cursor: small, but they move
  assert.equal(motion(parseGif(boxes({ w: 300, h: 300, spots: [[[140, 150, 12, 6]], [], [[140, 150, 12, 6]], []] }))).still, false);
  assert.equal(motion(parseGif(boxes({ w: 400, h: 200, spots: [[[200, 90, 3, 16]], [], [[200, 90, 3, 16]], []] }))).still, false);
  assert.equal(motion(parseGif(boxes({ w: 800, h: 600, spots: [[[400, 290, 3, 16]], [], [[400, 290, 3, 16]], []] }))).still, false, 'on a large picture too');
});

test('a bounce, a sway or a cut has no one way; a cut or a fade changes most of it; doubled frames change nothing', () => {
  // up quickly, down slowly, over and over: up and down, not 'downward', wherever the GIF starts
  const ys = [80, 40, 0, 16, 32, 48, 64, 72];
  for (let start = 0; start < ys.length; start++) {
    const turn = [...ys.slice(start), ...ys.slice(0, start)];
    const bounce = boxes({ w: 32, h: 100, spots: [...turn, ...turn].map((y) => [[8, y, 16, 16]]) });
    assert.equal(motion(parseGif(bounce)).direction, null, `a bounce starting at step ${start}`);
  }
  // a cut from one picture to another, and a fade from dark to light: the whole of it changes
  const cut = boxes({ w: 24, h: 24, spots: [[], [], [], [], [[0, 0, 24, 24]], [[0, 0, 24, 24]], [[0, 0, 24, 24]], [[0, 0, 24, 24]]] });
  assert.equal(motion(parseGif(cut)).part, 'most');
  const greys = Array.from({ length: 32 }, (_, i) => [i * 8, i * 8, i * 8]);
  const fade = makeGif({ w: 24, h: 24, palette: greys, frames: Array.from({ length: 30 }, (_, i) => ({ idx: new Array(576).fill(i) })) });
  const faded = motion(parseGif(fade));
  assert.equal(faded.still, false, 'a slow fade moves, though no one step changes much');
  assert.equal(faded.part, 'most');
  assert.equal(faded.period, null, 'a slow fade does not come round again, though frames two apart look alike');
  // a walk with every frame shown twice is the same walk
  const twice = boxes({ w: 16, h: 4, spots: [0, 0, 4, 4, 8, 8, 12, 12, 0, 0, 4, 4, 8, 8, 12, 12].map((x) => [[x, 0, 4, 4]]) });
  const walked = motion(parseGif(twice));
  assert.equal(walked.direction, 'left to right');
  assert.equal(walked.part, 'most');
});

test('a repeat is a repeat only where everything comes back: a flicker does not hide a car driving through', () => {
  // the sky flickers every frame; a car crosses the bottom once
  const spots = Array.from({ length: 16 }, (_, k) => [...(k % 2 ? [[0, 0, 160, 40]] : []), [k * 10, 80, 12, 8]]);
  const gif = boxes({ w: 160, h: 100, spots });
  const m = motion(parseGif(gif));
  assert.equal(m.period, null, 'the car never comes back round');
  assert.equal(m.repeatMs, null);
  const s = sheet(gif, { cell: 64 });
  assert.ok(s.picked.at(-1) >= 12, 'the car is shown on its way, not only the first flicker');
});

test('a GIF that does not move is one moment, said to be still; one that plays once is said to', () => {
  const same = makeGif({ w: 4, h: 4, palette: [BLACK, RED], frames: [{ idx: Array(16).fill(1) }, { idx: Array(16).fill(1) }, { idx: Array(16).fill(1) }] });
  const s = sheet(same);
  assert.equal(s.motion.still, true);
  assert.equal(s.shown, 1);
  const prompt = mind.lookPrompt(null, { from: 'Wren', text: 'hi' }, { shown: 1, frames: 3, seconds: 0.3, loop: 0, motion: s.motion });
  assert.match(prompt, /this one does not move: it is a single picture/);
  assert.doesNotMatch(prompt, /"moves"/);
  const once = cleanGif(makeGif({ w: 16, h: 4, palette: [BLACK, RED], loop: null, frames: [{ idx: Array(64).fill(0) }, { idx: Array(64).fill(1) }] }));
  assert.equal(once.loop, null, 'no loop block: it plays once');
  assert.equal(mind.loopWords(null), 'it plays once and stops');
  assert.equal(mind.loopWords(0), 'it plays over and over');
  assert.equal(mind.loopWords(undefined), '', 'not known (a GIF kept from before this was): not said');
  assert.deepEqual(mind.motionWords({ still: false, repeatMs: 500, direction: 'left to right', part: 'small', pauses: true }), [
    'the same movement comes round again about every half a second',
    'what changes moves left to right',
    'only a small part of the picture changes',
    'now and then it holds still for a moment',
  ]);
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
  assert.deepEqual(took.gif.moving, { frames: 3, ms: 400, width: 4, height: 4, loop: 0 });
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
  assert.match(read.user, /They sent a GIF with it \(a moving picture: 0\.4 seconds long; it plays over and over; (most|part) of the picture changes\)/);
  assert.match(read.user, /How it moved: Something small slides/, 'how it moved, as its eyes said');
  assert.match(read.user, /What you made of it then: A real leaf/, 'and what it made of it then, in its own words');
  assert.match(look.user, /"moves": how it moves/);
  assert.equal(look.schema, mind.GIF_LOOK_SCHEMA);
  assert.match(look.user, /Measured from all of its frames: /);
  assert.equal(stored.look.moves, 'Something small slides from one side to the other, then starts again.');
  assert.equal(stored.look.motion, undefined, 'the measuring is kept with the GIF, not the look');
  assert.equal(stored.moving.motion.frames, 3);

  // what it saw goes on past the cycle: into its nights, into what it can recall, and into a conversation
  const night = mind.sleepPrompt(life.state, [{ n: stored.readCycle, what: 'read', diary: 'A day.', letters: life.store.read(`cycles/${String(stored.readCycle).padStart(6, '0')}.json`).letters }], { kept: [], faded: [], forgotten: [], moved: [], lost: [] }, null);
  assert.match(night, /read a letter from Wren: "This is my cat doing the thing\." It came with a GIF; you saw: "A green leaf lies flat/);
  assert.match(night, /How it moved: "Something small slides/);
  const recall = new Recall(life).build();
  const item = recall.items.find((it) => it.kind === 'letter' && it.letter === held.id);
  assert.match(item.text, /With it came a GIF; you saw: "A green leaf lies flat/, 'a sight can be recalled');
  const called = recall.cue({ letters: [{ id: 'L999', from: 'Someone', text: 'nothing much', seen: 'a torn green leaf, its pale veins' }], cycle: 999, avoid: [], seen: {}, dwell: new Set() });
  assert.ok(called.some((c) => c.id === item.id), 'and a new sight calls an old one up');
  stored.reply = { text: 'A leaf, then.', cycle: stored.readCycle };
  const back = life.addLetter({ from: 'Wren', text: 'Did you like it?', person: 'v1', inReplyTo: held.id });
  const turn = life.conversation(life.letters.find((l) => l.id === back.id))[0];
  assert.deepEqual(turn.saw, { see: stored.look.see, gif: true });
  // and nothing held back goes on: a look moderation withheld is not carried
  assert.equal(mind.sightOf({ look: { see: 'private', withheld: true } }), null);
  assert.equal(mind.sightOf({ look: { failed: true } }), null);
  // it is told truly what it can see
  assert.match(mind.systemPrompt(life.state, life.cfg), /eyes of a kind: they see only the pictures people show you, photos and GIFs that come with letters/);
  // only what it has been given: no letter photos, no GIFs, nothing at all
  const without = (...gone) => mind.sensesLine({ abilities: life.state.abilities.filter((x) => !gone.includes(x)) }, life.cfg);
  assert.doesNotMatch(without('photos'), /come with letters/);
  assert.doesNotMatch(without('gifs'), /GIFs/);
  assert.match(without('photos', 'errands', 'sight'), /^- You cannot see, hear, touch or search anything\./);
  assert.doesNotMatch(mind.systemPrompt(life.state, life.cfg), /You cannot see, hear, touch or search anything\./);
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
  assert.deepEqual({ ...shown.moving, motion: undefined }, { frames: 3, ms: 400, width: 4, height: 4, loop: 0, motion: undefined });
  assert.equal(shown.moving.motion.still, false, 'what was measured of how it moves is kept with it');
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
