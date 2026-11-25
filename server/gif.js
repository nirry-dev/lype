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
  const shown = new Map();
  play(gif, Math.max(...want), (k, canvas) => {
    if (want.has(k)) shown.set(k, canvas.slice());
  });
  return wanted.map((k) => shown.get(k));
}

/**
 * It played through as a browser plays it, up to frame `last`: `visit(k, canvas)` is called with the whole picture
 * (RGBA) as it stands once each frame is drawn, before that frame is cleared or put back.
 */
function play(gif, last, visit) {
  const W = gif.width;
  const H = gif.height;
  const canvas = new Uint8Array(W * H * 4);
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
    visit(k, canvas);
    if (f.disposal === 2) {
      // cleared to nothing (browsers clear to transparent, not to the background colour)
      for (let r = f.y; r < Math.min(H, f.y + f.h); r++) canvas.fill(0, (r * W + f.x) * 4, (r * W + Math.min(W, f.x + f.w)) * 4);
    } else if (saved) canvas.set(saved);
  }
}

// ---------- how it moves ----------

const GRID = 24; // each frame, to compare, as a grid at least this many cells across (more on a large GIF: see grid())
const GROUND = 236; // the pale ground its see-through parts are seen on
const MOVE = 0.05; // a cell that changes by more than this (0..1) has really changed, not just flickered with noise
const SAMPLES = 80e6; // at most this many pixels are read to make every frame's grid (a long GIF is read more sparsely)

/**
 * Each frame as a small grid of colours (at most GRID × GRID cells, each the average of the pixels it covers, on the
 * pale ground where it is see-through): enough to tell frames apart and see where they change, cheaply. A GIF with
 * many frames on a large screen has its pixels sampled, a few apart, so the work stays bounded.
 */
export function signatures(gif) {
  const W = gif.width;
  const H = gif.height;
  // cells of about ten pixels (so a blink or a cursor fills enough of one to count), between 24 and 64 across
  const across = Math.min(64, Math.max(GRID, Math.ceil(Math.max(W, H) / 10)));
  const gx = Math.min(across, W);
  const gy = Math.min(across, H);
  const stride = Math.max(1, Math.ceil(Math.sqrt((gif.frames.length * W * H) / SAMPLES)));
  const cols = Array.from({ length: W }, (_, x) => Math.min(gx - 1, Math.floor((x * gx) / W)));
  const out = [];
  play(gif, gif.frames.length - 1, (k, canvas) => {
    const sum = new Float64Array(gx * gy * 3);
    const count = new Float64Array(gx * gy);
    for (let y = 0; y < H; y += stride) {
      const row = Math.min(gy - 1, Math.floor((y * gy) / H)) * gx;
      for (let x = 0; x < W; x += stride) {
        const o = (y * W + x) * 4;
        const a = canvas[o + 3] / 255;
        const c = row + cols[x];
        sum[c * 3] += canvas[o] * a + GROUND * (1 - a);
        sum[c * 3 + 1] += canvas[o + 1] * a + GROUND * (1 - a);
        sum[c * 3 + 2] += canvas[o + 2] * a + GROUND * (1 - a);
        count[c]++;
      }
    }
    const cells = new Float32Array(gx * gy * 3);
    for (let c = 0; c < gx * gy; c++) for (let j = 0; j < 3; j++) cells[c * 3 + j] = count[c] ? sum[c * 3 + j] / count[c] / 255 : GROUND / 255;
    out.push({ gx, gy, cells });
  });
  return out;
}

/** How much each cell changed between two frames (0..1 each). */
const changed = (a, b) => {
  const out = new Float32Array(a.gx * a.gy);
  for (let c = 0; c < out.length; c++) out[c] = (Math.abs(a.cells[c * 3] - b.cells[c * 3]) + Math.abs(a.cells[c * 3 + 1] - b.cells[c * 3 + 1]) + Math.abs(a.cells[c * 3 + 2] - b.cells[c * 3 + 2])) / 3;
  return out;
};

/**
 * How different two frames look, 0 (the same) to 1: by the part that changed most, so a small thing moving (a blink,
 * a cursor, a ball crossing a wide picture) counts as fully as the whole picture changing.
 */
const differ = (a, b) => {
  let most = 0;
  for (const d of changed(a, b)) if (d > most) most = d;
  return most;
};

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/**
 * Which way something goes, from the steps of where the change is: one way, give or take a single jump back (a walk
 * starting over). Null when it goes both ways (a bounce, a sway) or hardly anywhere.
 */
function oneWay(deltas) {
  const ways = deltas.filter((d) => Math.abs(d) > 0.01);
  const fwd = ways.filter((d) => d > 0);
  const back = ways.filter((d) => d < 0);
  const [agree, against] = fwd.length >= back.length ? [fwd, back] : [back, fwd];
  if (agree.length < 2 || against.length > 1) return 0;
  const went = agree.reduce((a, b) => a + b, 0);
  return Math.abs(went) >= 0.15 ? went : 0;
}

/**
 * What can be measured of how it moves, from its frames alone: whether it moves at all; how often the very same
 * movement comes round again (`repeatMs`, and `period` in frames); which way what changes goes (`direction`); how
 * much of the picture changes over it (`part`: small, some or most); whether it holds still now and then (`pauses`);
 * and whether it loops (`loop`: null plays once, 0 forever, n so many more times).
 */
export function motion(gif, sigs = signatures(gif)) {
  const n = sigs.length;
  const base = { frames: gif.frames.length, ms: gif.ms, loop: gif.loop ?? null };
  if (n < 2) return { ...base, still: true };
  const { gx, gy } = sigs[0];
  // each cell: the most it changed in one step, and the most it ever stood apart from the first frame (a slow fade)
  const most = new Float32Array(gx * gy);
  const steps = [];
  for (let k = 1; k < n; k++) {
    const d = changed(sigs[k - 1], sigs[k]);
    const e = changed(sigs[0], sigs[k]);
    for (let c = 0; c < d.length; c++) most[c] = Math.max(most[c], d[c], e[c]);
    steps.push(d);
  }
  if (Math.max(...most) <= MOVE) return { ...base, still: true };

  // the same movement again: the smallest lag at which every frame comes back to just what it was (seen twice)
  let period = null;
  for (let L = 2; L <= Math.floor(n / 2) && !period; L++) {
    let same = true;
    for (let k = 0; k + L < n && same; k++) same = differ(sigs[k], sigs[k + L]) <= MOVE;
    if (!same) continue;
    // ...and within one turn it really changes (else it is only moving too slowly to tell frames L apart)
    let turns = false;
    for (let k = 0; k < L && !turns; k++) for (let j = k + 1; j < L && !turns; j++) turns = differ(sigs[k], sigs[j]) > MOVE;
    if (turns) period = L;
  }
  const starts = [];
  let t = 0;
  for (const f of gif.frames) {
    starts.push(t);
    t += frameMs(f);
  }
  let repeatMs = null;
  if (period) {
    let sum = 0;
    for (let k = 0; k + period < n; k++) sum += starts[k + period] - starts[k];
    repeatMs = Math.round(sum / (n - period));
  }

  // where the change is, step by step (only what really changed), and which way that goes over one turn, or all of it
  const where = steps.map((d) => {
    let total = 0;
    let cx = 0;
    let cy = 0;
    for (let c = 0; c < d.length; c++) {
      if (d[c] <= MOVE) continue;
      total += d[c];
      cx += d[c] * ((c % gx) + 0.5);
      cy += d[c] * (Math.floor(c / gx) + 0.5);
    }
    return total ? [cx / total / gx, cy / total / gy] : null;
  });
  const span = where.slice(0, period || where.length).filter(Boolean); // (steps where nothing changed are passed over)
  const dx = [];
  const dy = [];
  for (let k = 1; k < span.length; k++) {
    dx.push(span[k][0] - span[k - 1][0]);
    dy.push(span[k][1] - span[k - 1][1]);
  }
  const wx = oneWay(dx);
  const wy = oneWay(dy);
  let direction = null;
  if (wx && Math.abs(wx) >= 1.5 * Math.abs(wy)) direction = wx > 0 ? 'left to right' : 'right to left';
  else if (wy && Math.abs(wy) >= 1.5 * Math.abs(wx)) direction = wy > 0 ? 'downward' : 'upward';

  // how much of the picture changes, over the whole of it
  let lit = 0;
  for (const m of most) if (m > 0.08) lit++;
  const share = lit / most.length;
  const part = share < 0.15 ? 'small' : share < 0.5 ? 'some' : 'most';
  const delays = gif.frames.map(frameMs);
  const pauses = delays.some((d) => d >= 300 && d >= 3 * median(delays));
  return { ...base, still: false, repeatMs, period, direction, part, pauses };
}

/**
 * Which frames tell how it moves: up to `n`, each as unlike the ones already chosen as it can be, and among frames
 * about as unlike, the one furthest in time from those chosen (so a thing crossing the picture is shown across all of
 * its way, not only its start). From within one turn of its movement when it has one (so a quick repeating movement
 * is not sampled at the same point each time), in the order they happen. A frame that looks the same as one already
 * chosen is not shown twice.
 */
export function telling(sigs, n = 4, period = null) {
  const pool = Array.from({ length: period ? Math.min(period, sigs.length) : sigs.length }, (_, k) => k);
  const chosen = [pool[0]];
  while (chosen.length < n) {
    const left = pool
      .filter((k) => !chosen.includes(k))
      .map((k) => ({ k, near: Math.min(...chosen.map((c) => differ(sigs[k], sigs[c]))), gap: Math.min(...chosen.map((c) => Math.abs(k - c))) }));
    if (!left.length) break;
    const best = Math.max(...left.map((x) => x.near));
    if (best <= MOVE) break;
    const pick = left.filter((x) => x.near >= best * 0.9).sort((a, b) => b.gap - a.gap || a.k - b.k)[0];
    chosen.push(pick.k);
  }
  return chosen.sort((a, b) => a - b);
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
 * to fit `cell` pixels, on a pale ground where the GIF is see-through. The moments are the frames that tell how it
 * moves (see telling()); one, when it does not move. Returns the PNG, how many moments it holds and which frames, and
 * what was measured of how it moves (see motion()).
 */
export function sheet(buf, { n = 4, cell = 360, limits = LIMITS } = {}) {
  const gif = parseGif(buf, limits);
  const sigs = signatures(gif);
  const moves = motion(gif, sigs);
  // (were one turn of it somehow to show nothing changing, the whole of it is looked through instead)
  let picked = moves.still ? [0] : telling(sigs, n, moves.period);
  if (!moves.still && picked.length < 2) picked = telling(sigs, n);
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
  return { png: png(W, H, out), shown: frames.length, picked, frames: gif.frames.length, ms: gif.ms, motion: moves };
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
    return { gif: { data: clean.data, still: still(clean.data), moving: { frames: clean.frames, ms: clean.ms, width: clean.width, height: clean.height, loop: clean.loop ?? null, ...(via ? { via } : {}) } } };
  } catch (err) {
    return { error: err.status ? err.message : "That GIF couldn't be read.", status: err.status || 400 };
  }
}
