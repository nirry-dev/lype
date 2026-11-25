// GIFs people send with a letter: read without trusting them, cleaned of everything but the picture, and turned into
// what its eyes can take (they see still pictures only): a few moments of it, in order, side by side on one sheet.
// Also a still of its first moment, for pages where nothing should move. No dependencies; Node's zlib makes the PNGs.
import { deflateSync } from 'node:zlib';

/** How large a GIF it will take: across, in frames, and in pixels decoded over all its frames. */
export const LIMITS = { side: 1200, frames: 400, pixels: 160e6 };

const fail = (why) => {
  throw Object.assign(new Error(`That GIF couldn't be read: ${why}.`), { status: 400 });
};

/** How long a frame shows, in milliseconds, as browsers show it (a delay of 0 or 10 ms is shown as 100 ms). */
export const frameMs = (f) => (f.delay > 1 ? f.delay * 10 : 100);

/**
 * A GIF's parts, read without trusting it: its screen, colours and frames (each frame's compressed picture is kept as
 * it was, not decoded). Comments, plain text and other programs' data (where XMP and colour profiles hide) are skipped.
 * Throws (status 400) on anything that is not a GIF it can take.
 */
export function parseGif(buf, limits = LIMITS) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 14) fail('it is too short');
  const sig = buf.toString('latin1', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') fail('it is not a GIF');
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  const packed = buf[10];
  if (!width || !height) fail('it has no size');
  if (width > limits.side || height > limits.side) fail(`it is more than ${limits.side} pixels across`);
  let i = 13;
  let gct = null;
  if (packed & 0x80) {
    const n = 3 * (1 << ((packed & 7) + 1));
    if (i + n > buf.length) fail('it is cut short');
    gct = buf.subarray(i, i + n);
    i += n;
  }
  /** The data sub-blocks starting at `at`: where they end, and their pieces. */
  const subBlocks = (at) => {
    const parts = [];
    for (let j = at; ; ) {
      if (j >= buf.length) fail('it is cut short');
      const n = buf[j];
      if (n === 0) return { end: j + 1, parts };
      if (j + 1 + n > buf.length) fail('it is cut short');
      parts.push(buf.subarray(j + 1, j + 1 + n));
      j += 1 + n;
    }
  };
  const frames = [];
  let loop = null;
  let control = null; // the graphic control extension for the next frame
  let area = 0;
  for (;;) {
    if (i >= buf.length) {
      if (frames.length) break; // a missing trailer, as many GIFs have: what came before still stands
      fail('it is cut short');
    }
    const b = buf[i];
    if (b === 0x3b) break;
    if (b === 0x21) {
      if (i + 1 >= buf.length) fail('it is cut short');
      const label = buf[i + 1];
      const { end, parts } = subBlocks(i + 2);
      if (label === 0xf9) {
        const d = parts[0];
        if (d && d.length >= 4) control = { disposal: (d[0] >> 2) & 7, transparent: d[0] & 1 ? d[3] : -1, delay: d.readUInt16LE(1) };
      } else if (label === 0xff) {
        const id = parts[0]?.toString('latin1');
        if ((id === 'NETSCAPE2.0' || id === 'ANIMEXTS1.1') && parts[1]?.length >= 3 && parts[1][0] === 1) loop = parts[1].readUInt16LE(1);
      }
      i = end;
      continue;
    }
    if (b === 0x2c) {
      if (i + 10 > buf.length) fail('it is cut short');
      const x = buf.readUInt16LE(i + 1);
      const y = buf.readUInt16LE(i + 3);
      const w = buf.readUInt16LE(i + 5);
      const h = buf.readUInt16LE(i + 7);
      const p = buf[i + 9];
      i += 10;
      let lct = null;
      if (p & 0x80) {
        const n = 3 * (1 << ((p & 7) + 1));
        if (i + n > buf.length) fail('it is cut short');
        lct = buf.subarray(i, i + n);
        i += n;
      }
      if (i >= buf.length) fail('it is cut short');
      const minCode = buf[i];
      if (minCode < 1 || minCode > 8) fail('it is damaged');
      const { end, parts } = subBlocks(i + 1);
      i = end;
      const g = control || { disposal: 0, transparent: -1, delay: 0 };
      control = null;
      if (!w || !h) continue; // a frame with no size draws nothing
      if (x + w > limits.side || y + h > limits.side) fail(`it is more than ${limits.side} pixels across`);
      if (!gct && !lct) fail('it has no colours');
      if (frames.length >= limits.frames) fail(`it has more than ${limits.frames} frames`);
      area += w * h;
      if (area > limits.pixels) fail('it is too large to look at');
      frames.push({ x, y, w, h, interlaced: Boolean(p & 0x40), lct, lctFlags: p & 0x87, minCode, data: Buffer.concat(parts), ...g });
      continue;
    }
    fail('it is damaged');
  }
  if (!frames.length) fail('it has no pictures in it');
  // A frame larger than the screen it says it has: browsers grow the picture to show it, so the screen is taken as
  // large as every frame (and written out so), and what is kept, shown still and shown to its eyes are the same picture.
  const W = Math.max(width, ...frames.map((f) => f.x + f.w));
  const H = Math.max(height, ...frames.map((f) => f.y + f.h));
  return { width: W, height: H, packed, bg: buf[11], aspect: buf[12], gct, loop, frames, ms: frames.reduce((a, f) => a + frameMs(f), 0) };
}

/** Data as GIF sub-blocks (at most 255 bytes each), ended. */
function blocks(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 255) {
    const piece = data.subarray(i, i + 255);
    out.push(Buffer.from([piece.length]), piece);
  }
  out.push(Buffer.from([0]));
  return out;
}

/**
 * A GIF with nothing in it but its picture: its screen, colours, frames, their timing, and whether it loops. Every
 * comment and every other program's data is left behind. Returns the new bytes and what it is like.
 */
export function cleanGif(buf, limits = LIMITS) {
  const gif = parseGif(buf, limits);
  const out = [];
  const head = Buffer.alloc(13);
  head.write('GIF89a', 0, 'latin1');
  head.writeUInt16LE(gif.width, 6);
  head.writeUInt16LE(gif.height, 8);
  head[10] = gif.packed;
  head[11] = gif.bg;
  head[12] = gif.aspect;
  out.push(head);
  if (gif.gct) out.push(gif.gct);
  if (gif.loop != null) {
    const ext = Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0', 'latin1'), 0x03, 0x01, 0, 0, 0]);
    ext.writeUInt16LE(gif.loop, 16);
    out.push(ext);
  }
  for (const f of gif.frames) {
    const gce = Buffer.from([0x21, 0xf9, 0x04, ((f.disposal & 7) << 2) | (f.transparent >= 0 ? 1 : 0), 0, 0, f.transparent >= 0 ? f.transparent : 0, 0]);
    gce.writeUInt16LE(f.delay, 4);
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(f.x, 1);
    desc.writeUInt16LE(f.y, 3);
    desc.writeUInt16LE(f.w, 5);
    desc.writeUInt16LE(f.h, 7);
    desc[9] = (f.lct ? f.lctFlags : 0) | (f.interlaced ? 0x40 : 0);
    out.push(gce, desc);
    if (f.lct) out.push(f.lct);
    // (only as far as its picture goes: bytes hidden after it, which nothing shows, are left behind)
    out.push(Buffer.from([f.minCode]), ...blocks(f.data.subarray(0, lzw(f.minCode, f.data, f.w * f.h).used)));
  }
  out.push(Buffer.from([0x3b]));
  return { data: Buffer.concat(out), width: gif.width, height: gif.height, frames: gif.frames.length, ms: gif.ms, loop: gif.loop, gif };
}

/**
 * A frame's colour indexes, decompressed (GIF's LZW). A damaged stream stops early: what was read stands, the rest of
 * the frame stays at index 0 (and is drawn only if 0 is a colour it has). `used` on the result: how many bytes of the
 * stream made the picture (where it ended, or where the frame was full).
 */
export function lzw(minCode, data, count) {
  const out = new Uint8Array(count);
  const clear = 1 << minCode;
  const eoi = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let c = 0; c < clear; c++) {
    prefix[c] = -1;
    suffix[c] = c & 0xff;
    first[c] = c & 0xff;
    length[c] = 1;
  }
  let size = minCode + 1;
  let next = eoi + 1;
  let prev = -1;
  let acc = 0;
  let bits = 0;
  let pos = 0;
  let p = 0;
  out.used = 0;
  while (p < count) {
    while (bits < size) {
      if (pos >= data.length) return Object.assign(out, { used: pos });
      acc |= data[pos++] << bits;
      bits += 8;
    }
    const code = acc & ((1 << size) - 1);
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCode + 1;
      next = eoi + 1;
      prev = -1;
      continue;
    }
    if (code === eoi) break;
    if (prev === -1) {
      if (code > clear) break; // a stream must start (after a clear) with a single colour
      out[p++] = suffix[code];
      prev = code;
      continue;
    }
    if (code > next || (code === next && next >= 4096)) break; // damaged
    if (next < 4096) {
      prefix[next] = prev;
      suffix[next] = code < next ? first[code] : first[prev];
      first[next] = first[prev];
      length[next] = length[prev] + 1;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    // the string for this code, written from its end back to its start
    const len = length[code];
    let q = p + len - 1;
    for (let c = code; c !== -1; c = prefix[c]) {
      if (q < count) out[q] = suffix[c];
      q--;
    }
    p += len;
    prev = code;
  }
  return Object.assign(out, { used: pos });
}

/** The rows of an interlaced frame, in the order they are stored. */
function rowOrder(h, interlaced) {
  if (!interlaced) return null;
  const rows = [];
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ])
    for (let r = start; r < h; r += step) rows.push(r);
  return rows;
}

/**
 * The whole picture as it stands at each of the frames asked for (RGBA, width × height), drawn in turn as a browser
 * would: each frame over what was left before it, then cleared or put back as it says.
 */
export function render(gif, wanted) {
  const want = new Set(wanted);
  const last = Math.max(...want);
  const W = gif.width;
  const H = gif.height;
  const canvas = new Uint8Array(W * H * 4);
  const shown = new Map();
  for (let k = 0; k <= last && k < gif.frames.length; k++) {
    const f = gif.frames[k];
    const saved = f.disposal === 3 ? canvas.slice() : null;
    const pal = f.lct || gif.gct;
    const idx = lzw(f.minCode, f.data, f.w * f.h);
    const rows = rowOrder(f.h, f.interlaced);
    for (let r = 0; r < f.h; r++) {
      const Y = f.y + (rows ? rows[r] : r);
      if (Y >= H) continue;
      for (let c = 0; c < f.w; c++) {
        const X = f.x + c;
        if (X >= W) break;
        const ci = idx[r * f.w + c];
        if (ci === f.transparent || ci * 3 + 2 >= pal.length) continue;
        const o = (Y * W + X) * 4;
        canvas[o] = pal[ci * 3];
        canvas[o + 1] = pal[ci * 3 + 1];
        canvas[o + 2] = pal[ci * 3 + 2];
        canvas[o + 3] = 255;
      }
    }
    if (want.has(k)) shown.set(k, canvas.slice());
    if (f.disposal === 2) {
      // cleared to nothing (browsers clear to transparent, not to the background colour)
      for (let r = f.y; r < Math.min(H, f.y + f.h); r++) canvas.fill(0, (r * W + f.x) * 4, (r * W + Math.min(W, f.x + f.w)) * 4);
    } else if (saved) canvas.set(saved);
  }
  return wanted.map((k) => shown.get(k));
}

/**
 * Which frames to show to stand for it: `n` moments spread evenly over the time it takes to play once (the frame
 * showing at each), without repeats. A GIF of one frame is one moment.
 */
export function moments(gif, n = 4) {
  const total = gif.ms;
  const picked = [];
  for (let j = 0; j < n; j++) {
    const t = (total * (j + 0.5)) / n;
    let at = 0;
    let k = 0;
    for (; k < gif.frames.length - 1; k++) {
      at += frameMs(gif.frames[k]);
      if (at > t) break;
    }
    if (!picked.includes(k)) picked.push(k);
  }
  return picked;
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** A PNG of `pixels` (RGB, or RGBA when `alpha`), `w` × `h`. */
export function png(w, h, pixels, alpha = false) {
  const ch = alpha ? 4 : 3;
  const raw = Buffer.alloc((w * ch + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * ch + 1)] = 0;
    raw.set(pixels.subarray(y * w * ch, (y + 1) * w * ch), y * (w * ch + 1) + 1);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Its moments side by side on one sheet, for its eyes: in reading order (left to right, then the next row), each scaled
 * to fit `cell` pixels, on a pale ground where the GIF is see-through. Returns the PNG and how many moments it holds.
 */
export function sheet(buf, { n = 4, cell = 360, limits = LIMITS } = {}) {
  const gif = parseGif(buf, limits);
  const picked = moments(gif, n);
  const frames = render(gif, picked);
  const scale = Math.min(cell / Math.max(gif.width, gif.height), 4);
  const cw = Math.max(1, Math.round(gif.width * scale));
  const chh = Math.max(1, Math.round(gif.height * scale));
  const cols = frames.length === 1 ? 1 : 2;
  const rows = Math.ceil(frames.length / cols);
  const gap = frames.length === 1 ? 0 : 12;
  const W = cols * cw + (cols - 1) * gap;
  const H = rows * chh + (rows - 1) * gap;
  const out = new Uint8Array(W * H * 3).fill(236);
  frames.forEach((rgba, i) => {
    const ox = (i % cols) * (cw + gap);
    const oy = Math.floor(i / cols) * (chh + gap);
    for (let y = 0; y < chh; y++) {
      // each cell pixel averages the block of the frame it covers (or repeats one, when it is made larger)
      const y0 = Math.floor((y * gif.height) / chh);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * gif.height) / chh));
      for (let x = 0; x < cw; x++) {
        const x0 = Math.floor((x * gif.width) / cw);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * gif.width) / cw));
        let r = 0;
        let g = 0;
        let b = 0;
        let n2 = 0;
        for (let sy = y0; sy < y1; sy++)
          for (let sx = x0; sx < x1; sx++) {
            const o = (sy * gif.width + sx) * 4;
            const a = rgba[o + 3] / 255;
            r += rgba[o] * a + 236 * (1 - a);
            g += rgba[o + 1] * a + 236 * (1 - a);
            b += rgba[o + 2] * a + 236 * (1 - a);
            n2++;
          }
        const d = ((oy + y) * W + ox + x) * 3;
        out[d] = Math.round(r / n2);
        out[d + 1] = Math.round(g / n2);
        out[d + 2] = Math.round(b / n2);
      }
    }
  });
  return { png: png(W, H, out), shown: frames.length, frames: gif.frames.length, ms: gif.ms };
}

/** Its first moment, as a PNG (see-through where it is), for pages where nothing should move. */
export function still(buf, limits = LIMITS) {
  const gif = parseGif(buf, limits);
  const [rgba] = render(gif, [0]);
  return png(gif.width, gif.height, rgba, true);
}

// ---------- GIPHY ----------

const GIPHY_MEDIA = /^(?:media\d?|i)\.giphy\.com$/;

/**
 * The id of a GIF on GIPHY from a link someone pasted: its page (giphy.com/gifs/…-id), its embed, or its file
 * (media.giphy.com/media/id/giphy.gif, i.giphy.com/id.gif). Null for anything else (stickers, clips, other sites).
 */
export function giphyId(text) {
  let u;
  try {
    u = new URL(String(text || '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const host = u.hostname.toLowerCase();
  const path = u.pathname;
  let m = null;
  if (host === 'giphy.com' || host === 'www.giphy.com') m = /^\/gifs\/(?:[\w-]*-)?([A-Za-z0-9]{6,40})\/?$/.exec(path) || /^\/embed\/([A-Za-z0-9]{6,40})\/?$/.exec(path);
  else if (host === 'i.giphy.com') m = /^\/(?:media\/(?:v1\.[\w.=-]+\/)?)?([A-Za-z0-9]{6,40})(?:\/[\w.-]+)?\.(?:gif|webp)$/.exec(path);
  else if (GIPHY_MEDIA.test(host)) m = /^\/media\/(?:v1\.[\w.=-]+\/)?([A-Za-z0-9]{6,40})\/[\w.-]+\.(?:gif|webp)$/.exec(path);
  return m ? m[1] : null;
}

/** A GIF's page on GIPHY, to credit where it came from. */
export const giphyPage = (id) => `https://giphy.com/gifs/${id}`;

/**
 * The GIF on GIPHY with this id, as bytes no larger than `maxBytes`: the original if it is small enough, else one of
 * GIPHY's smaller copies of it. Only GIPHY's own media hosts are asked, over HTTPS, and a redirect anywhere else is
 * not followed. Throws (with a status and words for the person) when there is none it can take.
 */
export async function fetchGiphy(id, { maxBytes, fetch: get = globalThis.fetch, timeoutMs = 15000 } = {}) {
  if (!/^[A-Za-z0-9]{6,40}$/.test(String(id))) fail('that is not a GIPHY link');
  const tooBig = Object.assign(new Error(`That GIF is larger than ${Math.round(maxBytes / 1048576)} MB, even GIPHY's smaller copy of it.`), { status: 413 });
  // one deadline for every copy and redirect, well inside the 25 s a public page's relay waits for an answer
  const signal = AbortSignal.timeout(timeoutMs);
  let lastError = null;
  for (const name of ['giphy.gif', 'giphy-downsized-medium.gif', 'giphy-downsized.gif', '200.gif']) {
    try {
      const data = await fetchCapped(`https://media.giphy.com/media/${id}/${name}`, { maxBytes, get, signal });
      if (data) return data;
      lastError = tooBig;
    } catch (err) {
      if (err.status === 404) {
        lastError ??= Object.assign(new Error('GIPHY has no GIF at that link.'), { status: 404 });
        if (name === 'giphy.gif') throw lastError; // no original: no smaller copies either
        continue;
      }
      throw err;
    }
  }
  throw lastError || tooBig;
}

/** GIPHY failing (down, slow, odd): its trouble, not this letter's; said so with 424, not as if it were down itself. */
const giphyTrouble = (words) => Object.assign(new Error(words), { status: 424 });
const unreachable = () => giphyTrouble('GIPHY could not be reached just now. Try again later, or send the GIF itself.');

/** One file from GIPHY's media hosts, or null when it is larger than `maxBytes`. */
async function fetchCapped(url, { maxBytes, get, signal }) {
  let res;
  for (let hop = 0; ; hop++) {
    res = await get(url, { redirect: 'manual', headers: { accept: 'image/gif' }, signal }).catch(() => {
      throw unreachable();
    });
    if (res.status < 300 || res.status >= 400) break;
    const to = res.headers.get('location');
    let next = null;
    try {
      next = new URL(to, url);
    } catch {}
    if (hop >= 3 || !next || next.protocol !== 'https:' || !GIPHY_MEDIA.test(next.hostname.toLowerCase())) {
      throw giphyTrouble('GIPHY sent that link somewhere else. Try another, or send the GIF itself.');
    }
    url = next.href;
  }
  if (res.status === 404 || res.status === 403) throw Object.assign(new Error('GIPHY has no GIF at that link.'), { status: 404 });
  if (!res.ok) throw giphyTrouble('GIPHY would not give that GIF just now. Try again later, or send the GIF itself.');
  if (Number(res.headers.get('content-length')) > maxBytes) {
    await res.body?.cancel?.().catch(() => {});
    return null;
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > maxBytes) return null; // (leaving the loop lets the rest of it go)
      chunks.push(Buffer.from(chunk));
    }
  } catch {
    throw unreachable(); // it stopped, or ran out of time, part way
  }
  return Buffer.concat(chunks);
}

// ---------- a GIF with a letter ----------

/**
 * A GIF sent with a letter, as base64 (`gif`) or a GIPHY link (`giphy`, fetched from GIPHY when `giphy` is allowed):
 * cleaned of all but its picture, with a still of its first moment and what it is like ({ gif }), or why it can't be
 * taken ({ error, status }). Never throws.
 */
export async function takeGif(sent, { maxMb, giphy = false, fetch: get } = {}) {
  const max = maxMb * 1024 * 1024;
  let raw;
  let via = null;
  try {
    if (sent.gif) {
      raw = Buffer.from(String(sent.gif).replace(/^data:image\/gif;base64,/, ''), 'base64');
      if (!raw.length) return { error: 'That GIF was empty.', status: 400 };
      if (raw.length > max) return { error: `That GIF is larger than ${maxMb} MB.`, status: 413 };
    } else {
      if (!giphy) return { error: 'It does not take GIPHY links; send the GIF itself.', status: 403 };
      const id = giphyId(sent.giphy);
      if (!id) return { error: 'That is not a link to a GIF on GIPHY. Open the GIF on GIPHY and copy its address, or the link from its Share button.', status: 400 };
      raw = await fetchGiphy(id, { maxBytes: max, ...(get ? { fetch: get } : {}) });
      via = { name: 'GIPHY', url: giphyPage(id) };
    }
    const clean = cleanGif(raw);
    return { gif: { data: clean.data, still: still(clean.data), moving: { frames: clean.frames, ms: clean.ms, width: clean.width, height: clean.height, ...(via ? { via } : {}) } } };
  } catch (err) {
    return { error: err.status ? err.message : "That GIF couldn't be read.", status: err.status || 400 };
  }
}
