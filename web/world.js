// Its place as a small world you can walk around, in plain WebGL (no libraries).
// What it built stands where it built it, stacked out of the solids it chose, with its drawing on a sign beside it.
// Things from before it could build in three dimensions are still only drawings, on cards of paper. The graphics card
// it lives on lies in the middle of a square, its fans turning as fast as the real ones are worked; a small town grows
// round what it has built, streets between its lots and avenues between its blocks, with trees and lamps it did not
// build, and only as far as what it built reaches; the sky follows its clock. It moves about its place as itself: in the body it chose (or, before it
// chose one, as a light), wandering from thing to thing while it rests, at its card while it thinks, at its building
// site while it builds, and settled on the card at night. What it borrowed (ready-made models
// from the catalogue in models/) stands among its own solids, in the colours it came in.
import { COLORS, LOT, MADE, expand, formHeight, hasWalkthroughPortal, inlay, isMesh, normalizeSpan, partialParts } from './lib/form.js';
import { clear as clearOf, route as routeOf } from './lib/route.js';
import { WATER_LEVEL, elevationAtTile, isWaterTile, lotElevation, terrainNormalAtTile } from './lib/terrain.js';
import { BLOCK, avenue } from './lib/town.js';

/** Which mesh a part stands as: a borrowed model's id, or "made:<id>" for something made from its words. */
const meshRef = (p) => (p.shape === MADE ? (p.made ? `made:${p.made}` : null) : p.model);
import { moodRGB } from './presence.js';

const PAPER = '#efe4d0';
const INK = [0.1, 0.09, 0.11, 1];
const ORIGIN_PITCH = 0.52;
const FOV = 0.6; // narrow, and from a little higher, so its place reads as a small town seen whole
const SPAN = 0.9; // how wide a lot is, in world units
const PITCH = 1.4; // how far apart the tiles are: a lot, and a street round it
const WANDER = 14000; // with no moment to go by, how long it stays with each thing it wanders to (ms, by the clock)
const BODY = 0.042; // its body's steps, in world units: a body 24 steps tall stands about as high as a small house's door
// Three ways to see its place: from above, the whole town at once; following it, low behind it as it goes about; and at
// eye level, walking its streets yourself, a visitor a little shorter than its doors.
export const LENSES = ['above', 'follow', 'eyes', 'architect'];
const EYE = 0.2; // a visitor's eyes, in world units (a door is 0.3 tall)
const LENS = {
  above: { fov: FOV, near: 0.1 },
  follow: { fov: 0.85, near: 0.04, dist: 2.2, pitch: 0.42, fog: [4.5, 17] },
  eyes: { fov: 1.1, near: 0.02, fog: [3.5, 17] },
  architect: { fov: 0.64, near: 0.05 },
};
const spanSpan = (nLots) => nLots * PITCH - (PITCH - SPAN);
// At eye level it plays like a first-person game: the mouse looks (radians per pixel), and you can jump a little.
const LOOK = 0.0022;
const TILT = 1.45; // how far up or down you can look, short of straight up
const JUMP = 1.1; // how fast a jump leaves the ground, in world units a second
const FALL = 6; // and how fast it comes back

// ---------- small matrix kit (column-major, as WebGL wants) ----------

const mat = {
  perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  },
  ortho(r, near, far) {
    const nf = 1 / (near - far);
    return [1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, 2 * nf, 0, 0, 0, (far + near) * nf, 1];
  },
  lookAt(eye, at, up = [0, 1, 0]) {
    let z = norm(sub(eye, at));
    let x = norm(cross(up, z));
    const y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
  },
  mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  },
  // translate · rotateY(yaw) · rotateZ(tilt) · scale(sx, sy, sz)
  model([tx, ty, tz], yaw = 0, tilt = 0, [sx, sy, sz] = [1, 1, 1]) {
    const cy = Math.cos(yaw);
    const syw = Math.sin(yaw);
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    return [cy * ct * sx, st * sx, -syw * ct * sx, 0, -cy * st * sy, ct * sy, syw * st * sy, 0, syw * sz, 0, cy * sz, 0, tx, ty, tz, 1];
  },
  apply(m, [x, y, z]) {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w, w];
  },
  /** The matrix that carries normals: the cofactors of the model's upper 3×3 (its inverse transpose, up to scale). */
  normal(m) {
    const [a00, a10, a20, , a01, a11, a21, , a02, a12, a22] = m;
    return [
      a11 * a22 - a12 * a21, a02 * a21 - a01 * a22, a01 * a12 - a02 * a11,
      a12 * a20 - a10 * a22, a00 * a22 - a02 * a20, a02 * a10 - a00 * a12,
      a10 * a21 - a11 * a20, a01 * a20 - a00 * a21, a00 * a11 - a01 * a10,
    ];
  },
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** A stable 0..1 from a string, so the same part always weathers the same way. */
function hash(s) {
  let x = 2166136261;
  for (const ch of String(s)) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  return ((x >>> 0) % 10007) / 10007;
}

// ---------- the sky, from its clock ----------

/** Sky, ground light and fog for an hour of its day (0-24). */
function skyAt(hour) {
  const keys = [
    [0, [12, 14, 32], [20, 24, 48], 0.42],
    [5, [22, 22, 46], [70, 52, 70], 0.5],
    [7, [96, 120, 168], [214, 160, 120], 0.8],
    [10, [104, 148, 196], [176, 204, 226], 1],
    [16, [96, 136, 186], [196, 196, 206], 0.98],
    [19, [70, 60, 110], [228, 140, 104], 0.74],
    [21, [20, 22, 50], [52, 40, 72], 0.5],
    [24, [12, 14, 32], [20, 24, 48], 0.42],
  ];
  let i = 0;
  while (keys[i + 1][0] <= hour) i++;
  const [h0, top0, low0, l0] = keys[i];
  const [h1, top1, low1, l1] = keys[i + 1];
  const t = (hour - h0) / (h1 - h0);
  const mix = (a, b) => a.map((v, k) => Math.round(lerp(v, b[k], t)));
  return { top: mix(top0, top1), low: mix(low0, low1), light: lerp(l0, l1, t) };
}

/** Where the sun is at an hour (rising at 6 in the east, highest at noon), and the moon opposite it. */
function sunAt(hour) {
  const a = ((hour - 6) / 12) * Math.PI;
  const sun = norm([Math.cos(a), Math.sin(a) * 0.9, -0.45]);
  const day = clamp(sun[1] * 3 + 0.2, 0, 1);
  return { sun, moon: [-sun[0], -sun[1], -sun[2]], day };
}

// ---------- textures drawn on a canvas ----------

function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function glowTexture() {
  const [c, g] = canvas2d(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return c;
}

function shadowTexture() {
  const [c, g] = canvas2d(64, 64);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

/** The town's tiles: every one within a step of its card or of something it built (including multi-lot footprints & riverbanks). */
function townTiles(world) {
  const built = new Map([[`${world.card.x},${world.card.y}`, { card: true }]]);
  const seeds = [world.card];
  for (const t of world.things) {
    const [sw, sd] = normalizeSpan(t.span);
    for (let dx = 0; dx < sw; dx++) {
      for (let dy = 0; dy < sd; dy++) {
        built.set(`${t.x + dx},${t.y + dy}`, t);
        seeds.push({ x: t.x + dx, y: t.y + dy });
      }
    }
  }
  if (world?.terrain && world.terrain !== 'flat') {
    for (let y = 1; y < world.h - 1; y++) {
      for (let x = 1; x < world.w - 1; x++) {
        if (isWaterTile(x, y, world)) seeds.push({ x, y });
      }
    }
  }
  const tiles = new Map();
  for (const b of seeds) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const x = b.x + dx;
        const y = b.y + dy;
        const key = `${x},${y}`;
        if (tiles.has(key)) continue;
        const t = built.get(key);
        const water = isWaterTile(x, y, world);
        const kind = t?.card ? 'square' : t ? (t.bridge ? 'bridge' : t.ruin ? 'ruin' : 'built') : water ? 'water' : avenue(x, y, world.card) ? 'avenue' : 'lot';
        tiles.set(key, { x, y, kind, water, along: (y - world.card.y) % BLOCK === 0, across: (x - world.card.x) % BLOCK === 0 });
      }
    }
  }
  return [...tiles.values()];
}

/**
 * The ground: a small town round what it has built, and only as far as that reaches. Its card stands in a paved
 * square; lots of grass, with streets between them; avenues between the blocks (web/lib/town.js); a lot whose thing
 * fell into a ruin is bare earth. Past the town, a little meadow, thinning into the dark.
 */
function groundTexture(world, margin) {
  const px = 64;
  const W = world.w + margin * 2;
  const H = world.h + margin * 2;
  const [c, g] = canvas2d(W * px, H * px);
  g.fillStyle = '#161d19';
  g.fillRect(0, 0, c.width, c.height);
  const tiles = townTiles(world);
  const at = (x, y) => [(x + margin) * px, (y + margin) * px];
  for (const t of tiles) {
    const [x, y] = at(t.x + 0.5, t.y + 0.5);
    const r = px * 2.6;
    const grad = g.createRadialGradient(x, y, px * 0.5, x, y, r);
    grad.addColorStop(0, 'rgba(76, 96, 62, 0.5)');
    grad.addColorStop(1, 'rgba(76, 96, 62, 0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // the town, drawn apart so its edge can be softened into the meadow
  const [town, tg] = canvas2d(c.width, c.height);
  const lot = px * (SPAN / PITCH);
  const o = (px - lot) / 2;
  for (const t of tiles) {
    const [x, y] = at(t.x, t.y);
    tg.fillStyle = t.kind === 'square' ? '#aaa08b' : '#8b8374';
    tg.fillRect(x, y, px, px);
    if (t.kind === 'square') {
      tg.strokeStyle = 'rgba(70, 64, 56, 0.35)';
      tg.lineWidth = 2;
      for (const r of [0.2, 0.32, 0.44]) {
        tg.beginPath();
        tg.arc(x + px / 2, y + px / 2, px * r, 0, Math.PI * 2);
        tg.stroke();
      }
    } else if (t.kind === 'water') {
      tg.fillStyle = '#253c4c';
      tg.fillRect(x, y, px, px);
    } else if (t.kind === 'avenue' || t.kind === 'bridge') {
      tg.fillStyle = '#6e6961';
      if (t.along || t.kind === 'bridge') tg.fillRect(x, y + px * 0.32, px, px * 0.36);
      if (t.across) tg.fillRect(x + px * 0.32, y, px * 0.36, px);
    } else {
      tg.fillStyle = t.kind === 'built' ? '#6c8755' : t.kind === 'ruin' ? '#5b5248' : '#5b7849';
      tg.fillRect(x + o, y + o, lot, lot);
      tg.strokeStyle = 'rgba(56, 52, 46, 0.6)';
      tg.lineWidth = 2;
      tg.strokeRect(x + o - 1, y + o - 1, lot + 2, lot + 2);
    }
  }
  // Desire paths worn by repeated footsteps
  if (world.traffic) {
    for (const [k, count] of Object.entries(world.traffic)) {
      if (count < 2) continue;
      const [tx, ty] = k.split(',').map(Number);
      const [px0, py0] = at(tx + 0.5, ty + 0.5);
      const alpha = Math.min(0.55, count * 0.045);
      const pgrad = tg.createRadialGradient(px0, py0, 2, px0, py0, px * 0.55);
      pgrad.addColorStop(0, `rgba(176, 158, 128, ${alpha})`);
      pgrad.addColorStop(1, 'rgba(176, 158, 128, 0)');
      tg.fillStyle = pgrad;
      tg.fillRect(px0 - px * 0.55, py0 - px * 0.55, px * 1.1, px * 1.1);
    }
  }
  const [rawMask, rmg] = canvas2d(c.width, c.height);
  rmg.fillStyle = '#fff';
  for (const t of tiles) rmg.fillRect(...at(t.x, t.y), px, px);
  const [mask, mg] = canvas2d(c.width, c.height);
  mg.filter = 'blur(7px)';
  mg.drawImage(rawMask, 0, 0);
  tg.globalCompositeOperation = 'destination-in';
  tg.drawImage(mask, 0, 0);
  g.drawImage(town, 0, 0);
  // speckle, so it reads as ground rather than paint
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < W * H * 10; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '230,226,210' : '0,0,0'}, ${0.03 + rnd() * 0.05})`;
    g.fillRect(rnd() * c.width, rnd() * c.height, 2, 2);
  }
  return c;
}

/**
 * What the town has that it did not build, so its streets are not bare: trees on the empty lots and along the avenues,
 * and lamps, lit at night, where the streets between what it built cross. The same every visit.
 */
function townScenery(world) {
  const tiles = townTiles(world);
  const kind = new Map(tiles.map((t) => [`${t.x},${t.y}`, t.kind]));
  const out = [];
  const add = (key, x, y, dx, dz, parts) =>
    out.push({ x, y, pos: [(x - world.card.x) * PITCH + dx, 0, (y - world.card.y) * PITCH + dz], placed: placedParts({ id: key, condition: 1 }, { parts: parts.flatMap(expand) }) });
  const tree = (key) => {
    const w = 3 + hash(`${key}w`) * 2.5;
    const h = 5.5 + hash(`${key}h`) * 3.5;
    return { shape: hash(`${key}k`) < 0.35 ? 'pine' : 'tree', x: 5 - w / 2, z: 5 - w / 2, y: 0, w, d: w, h, color: hash(`${key}c`) < 0.5 ? 'leaf' : 'moss', glow: false };
  };
  const lamp = { shape: 'lamp', x: 4.4, z: 4.4, y: 0, w: 1.2, d: 1.2, h: 6.5, color: 'gold', glow: true };
  for (const t of tiles) {
    const key = `town${t.x},${t.y}`;
    if (t.kind === 'lot') {
      const n = [0, 1, 1, 2, 2, 3][Math.floor(hash(key) * 6)];
      const spots = [];
      for (let i = 0; i < n * 4 && spots.length < n; i++) {
        const spot = [(hash(`${key}x${i}`) - 0.5) * SPAN * 0.7, (hash(`${key}z${i}`) - 0.5) * SPAN * 0.7];
        if (spots.every((q) => Math.hypot(q[0] - spot[0], q[1] - spot[1]) > 0.3)) spots.push(spot);
      }
      spots.forEach(([dx, dz], i) => add(`${key}|${i}`, t.x, t.y, dx, dz, [tree(`${key}|${i}`)]));
    } else if (t.kind === 'avenue' && t.along !== t.across) {
      // a tree to one side of the road, and a tree or a lamp to the other
      const side = PITCH * 0.36;
      const off = (hash(`${key}o`) - 0.5) * 0.3;
      const [ax, az] = t.along ? [off, side] : [side, off];
      add(`${key}|a`, t.x, t.y, ax, az, [tree(`${key}|a`)]);
      add(`${key}|b`, t.x, t.y, -ax, -az, [hash(`${key}l`) < 0.4 ? lamp : tree(`${key}|b`)]);
    }
  }
  // lamps where the streets between its lots cross, beside what it built (the avenues have their own)
  const corners = new Set();
  for (const t of tiles) {
    if (t.kind !== 'built') continue;
    for (const [cx, cy] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
      const x = t.x + cx;
      const y = t.y + cy;
      const key = `${x},${y}`;
      if (corners.has(key)) continue;
      corners.add(key);
      const round = [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x - 0.5, y + 0.5], [x + 0.5, y + 0.5]].map(([a, b]) => kind.get(`${a},${b}`));
      if (round.includes('avenue') || round.includes('square')) continue;
      const near = round.filter((k) => k === 'built').length;
      if (near >= 2 || hash(`lamp${key}`) < 0.35) add(`lamp${key}`, x, y, 0, 0, [lamp]);
    }
  }
  return out;
}

/**
 * What lines the streets of its quarters: the ready-made things it chose for a quarter when it named it, out at the
 * street's edge on each side of every lot in that quarter (toward the corners, clear of what it set down beside the
 * thing), facing the street. Not on every spot, and small, like what it sets down.
 */
function streetScenery(world, dimsOf = () => null) {
  const kits = new Map((world.quarters || []).filter((q) => q.street?.length).map((q) => [q.id, q.street]));
  const out = [];
  for (const t of world.things) {
    const kit = kits.get(t.quarter);
    if (!kit) continue;
    const c = [(t.x - world.card.x) * PITCH, (t.y - world.card.y) * PITCH];
    for (let side = 0; side < 4; side++) {
      const [sx, sz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][side];
      for (const end of [-1, 1]) {
        const key = `${t.id}|street${side}${end}`;
        if (hash(`${key}k`) > 0.45) continue;
        const pick = kit[Math.floor(hash(key) * kit.length)];
        const dims = dimsOf(pick.model);
        if (!dims) continue;
        let size = dims.map((v) => v * AROUND_SCALE);
        const fit = Math.min(1, 0.24 / Math.max(size[0], size[2]), 0.5 / size[1]);
        size = size.map((v) => v * fit);
        const off = SPAN / 2 + 0.2;
        const along = end * SPAN * 0.52;
        const at = [c[0] + sx * off + (sz ? along : 0), 0, c[1] + sz * off + (sx ? along : 0)];
        const fade = t.ruin ? 0.75 : 0;
        out.push({ model: pick.model, at, size, yaw: Math.atan2(sx, sz) + (hash(`${key}y`) - 0.5) * 0.3, color: [1, 1, 1].map((v, k) => lerp(v, GREY[k], fade)) });
      }
    }
  }
  return out;
}

/** Where each quarter's name stands, seen from above: over the middle of the lots in it. */
function quarterMiddles(world) {
  return (world.quarters || [])
    .map((q) => {
      const own = world.things.filter((t) => t.quarter === q.id);
      if (!own.length) return null;
      const x = own.reduce((a, t) => a + t.x, 0) / own.length;
      const y = own.reduce((a, t) => a + t.y, 0) / own.length;
      return { id: q.id, name: q.name, about: q.about, pos: [(x - world.card.x) * PITCH, 0, (y - world.card.y) * PITCH] };
    })
    .filter(Boolean);
}

/** A drawing as it stands in the world: on a card of paper, greyed if it is a ruin. */
async function thingTexture(src, svgText, ruin) {
  const [c, g] = canvas2d(256, 256);
  g.fillStyle = PAPER;
  roundRect(g, 6, 6, 244, 244, 18);
  g.fill();
  g.strokeStyle = 'rgba(70, 52, 30, 0.35)';
  g.lineWidth = 4;
  g.stroke();
  const img = await svgImage(src, svgText).catch(() => null);
  if (img) g.drawImage(img, 24, 20, 208, 208);
  if (ruin) {
    const d = g.getImageData(0, 0, 256, 256);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = (d.data[i] * 0.3 + d.data[i + 1] * 0.59 + d.data[i + 2] * 0.11) * 0.7;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    }
    g.putImageData(d, 0, 0);
    g.strokeStyle = 'rgba(30, 20, 20, 0.8)';
    g.lineWidth = 5;
    g.beginPath();
    let [cx, cy] = [52, 170];
    g.moveTo(cx, cy);
    for (const [dx, dy] of [[28, -36], [20, 24], [24, -44], [24, 32], [32, -24]]) g.lineTo((cx += dx), (cy += dy));
    g.stroke();
  }
  return c;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** An SVG as an image with a real size (a bare viewBox would be drawn at 300 by 150 and squashed). */
async function svgImage(src, svgText) {
  const text = svgText ?? (await (await fetch(src)).text());
  if (!/<svg[\s>]/.test(text)) throw new Error('not a drawing');
  const sized = text.replace(/<svg\b/, '<svg width="256" height="256"');
  // A data: URL, which the page's content policy allows for images (blob: it does not).
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
  await img.decode();
  return img;
}

// ---------- WebGL ----------

const VS = `
attribute vec3 aPos; attribute vec2 aUv; attribute vec3 aNorm; attribute vec3 aColor;
uniform mat4 uProj, uView, uModel, uLightVP; uniform mat3 uNormal;
varying vec2 vUv; varying float vDepth; varying vec3 vNorm; varying vec3 vColor; varying vec4 vShadow; varying float vY;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vec4 p = uView * w;
  vUv = aUv; vDepth = -p.z; vNorm = uNormal * aNorm; vColor = aColor;
  vShadow = uLightVP * w; vY = w.y;
  gl_Position = uProj * p;
}`;
// uShade 0: lit only by the hour (paper, glows, the ground); 1: lit by the sun or moon and the sky, like a solid.
// Shadows: uShadowMap holds, for the sun (or moon), how far it can see in every direction, packed into RGBA (no
// extension needed). A surface it can't see is in shadow: the sun's light leaves it, and the ground darkens there.
// Softer light: the sun wraps a little round edges, and things darken a little where they meet the ground. Mist lies
// low on the ground in the early morning.
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex, uShadowMap; uniform vec4 uTint; uniform vec3 uFog; uniform float uFogNear, uFogFar, uLight, uShade, uGlow;
uniform vec3 uSun, uSunColor, uSky, uGround; uniform float uShadowOn, uShadowStrength, uReceive, uMist;
varying vec2 vUv; varying float vDepth; varying vec3 vNorm; varying vec3 vColor; varying vec4 vShadow; varying float vY;
float unpack(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
float sunlit(float bias) {
  vec3 p = vShadow.xyz / vShadow.w * 0.5 + 0.5;
  if (uShadowOn < 0.5 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float lit = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
    float d = unpack(texture2D(uShadowMap, p.xy + vec2(float(i), float(j)) / 2048.0));
    lit += p.z - bias > d ? 0.0 : 1.0;
  }
  return lit / 9.0;
}
void main() {
  vec4 c = texture2D(uTex, vUv) * uTint * vec4(vColor, 1.0);
  if (c.a < 0.02) discard;
  vec3 n = normalize(vNorm);
  float ndl = dot(n, uSun);
  float sh = (uShade > 0.5 || uReceive > 0.5) ? sunlit(0.0015 + 0.004 * (1.0 - clamp(abs(ndl), 0.0, 1.0))) : 1.0;
  float ao = mix(0.74, 1.0, clamp(vY / 0.35, 0.0, 1.0));
  vec3 amb = mix(uGround, uSky, n.y * 0.5 + 0.5) * ao;
  vec3 solid = amb + uSunColor * clamp(ndl * 0.85 + 0.15, 0.0, 1.0) * mix(1.0, sh, uShadowStrength);
  vec3 lit = c.rgb * mix(vec3(uLight), solid, uShade);
  lit *= mix(1.0, 1.0 - 0.5 * uShadowStrength * (1.0 - sh), uReceive);
  lit = mix(lit, c.rgb * 1.45, uGlow);
  float f = clamp((vDepth - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
  f = max(f, uMist * (1.0 - clamp(vY / 0.5, 0.0, 1.0)) * clamp(vDepth / 6.0, 0.0, 1.0));
  gl_FragColor = vec4(mix(lit, uFog, f * (1.0 - uGlow * 0.5)), c.a);
}`;
// The light's view: how far it sees, packed into a colour.
const DEPTH_VS = `
attribute vec3 aPos; uniform mat4 uModel, uLightVP; varying float vZ;
void main() { gl_Position = uLightVP * uModel * vec4(aPos, 1.0); vZ = gl_Position.z * 0.5 + 0.5; }`;
const DEPTH_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying float vZ;
void main() {
  vec4 c = fract(vZ * vec4(1.0, 255.0, 65025.0, 16581375.0));
  gl_FragColor = c - c.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}`;

function compile(gl, vs = VS, fs = FS, names = ['uProj', 'uView', 'uModel', 'uNormal', 'uTex', 'uTint', 'uFog', 'uFogNear', 'uFogFar', 'uLight', 'uShade', 'uGlow', 'uSun', 'uSunColor', 'uSky', 'uGround', 'uLightVP', 'uShadowMap', 'uShadowOn', 'uShadowStrength', 'uReceive', 'uMist']) {
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = (n) => gl.getUniformLocation(p, n);
  return {
    p,
    aPos: gl.getAttribLocation(p, 'aPos'),
    aUv: gl.getAttribLocation(p, 'aUv'),
    aNorm: gl.getAttribLocation(p, 'aNorm'),
    aColor: gl.getAttribLocation(p, 'aColor'),
    ...Object.fromEntries(names.map((n) => [n, u(n)])),
  };
}

function mesh(gl, data) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  return { buf, count: data.length / 8, inward: inward(data) };
}

/**
 * Whether a mesh's triangles are wound the other way round from how they face (most of them, going by the normals
 * they carry). Its ink outline is drawn from its far side, and which side that is depends on it.
 */
function inward(data) {
  let votes = 0;
  for (let i = 0; i + 23 < data.length; i += 24) {
    const a = [data[i + 8] - data[i], data[i + 9] - data[i + 1], data[i + 10] - data[i + 2]];
    const b = [data[i + 16] - data[i], data[i + 17] - data[i + 1], data[i + 18] - data[i + 2]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const d = n[0] * data[i + 5] + n[1] * data[i + 6] + n[2] * data[i + 7];
    votes += d > 0 ? 1 : d < 0 ? -1 : 0;
  }
  return votes < 0;
}

// ---------- shapes, each standing on the ground in a unit box (x and z from -0.5 to 0.5, y from 0 to 1) ----------
// Every vertex: x, y, z, u, v, and its normal.

const vert = (v, p, n, uv = [0, 0]) => v.push(p[0], p[1], p[2], uv[0], uv[1], n[0], n[1], n[2]);
function quad(v, a, b, c, d, n, uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]) {
  for (const i of [0, 1, 2, 0, 2, 3]) vert(v, [a, b, c, d][i], n, uvs[i]);
}
const tri = (v, a, b, c, n) => [a, b, c].forEach((p) => vert(v, p, n));

const UP = [0, 1, 0];
const QUAD_UPRIGHT = (() => {
  const v = [];
  quad(v, [-0.5, 0, 0], [0.5, 0, 0], [0.5, 1, 0], [-0.5, 1, 0], [0, 0, 1], [[0, 1], [1, 1], [1, 0], [0, 0]]);
  return v;
})();
const QUAD_CENTERED = QUAD_UPRIGHT.map((x, i) => (i % 8 === 1 ? x - 0.5 : x));
const QUAD_FLAT = (() => {
  const v = [];
  quad(v, [-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], UP);
  return v;
})();

function boxMesh() {
  const v = [];
  const [x0, x1, y0, y1, z0, z1] = [-0.5, 0.5, 0, 1, -0.5, 0.5];
  quad(v, [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], UP);
  quad(v, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
  quad(v, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
  quad(v, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
  quad(v, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
  quad(v, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
  return v;
}

const SIDES = 20;
const ring = (i) => [Math.cos((i / SIDES) * Math.PI * 2) * 0.5, Math.sin((i / SIDES) * Math.PI * 2) * 0.5];

function cylinderMesh() {
  const v = [];
  for (let i = 0; i < SIDES; i++) {
    const [ax, az] = ring(i);
    const [bx, bz] = ring(i + 1);
    const na = norm([ax, 0, az]);
    const nb = norm([bx, 0, bz]);
    for (const [p, n] of [[[ax, 0, az], na], [[bx, 0, bz], nb], [[bx, 1, bz], nb], [[ax, 0, az], na], [[bx, 1, bz], nb], [[ax, 1, az], na]]) vert(v, p, n);
    tri(v, [0, 1, 0], [ax, 1, az], [bx, 1, bz], UP);
    tri(v, [0, 0, 0], [bx, 0, bz], [ax, 0, az], [0, -1, 0]);
  }
  return v;
}

function coneMesh() {
  const v = [];
  for (let i = 0; i < SIDES; i++) {
    const [ax, az] = ring(i);
    const [bx, bz] = ring(i + 1);
    const na = norm([ax * 2, 0.5, az * 2]);
    const nb = norm([bx * 2, 0.5, bz * 2]);
    vert(v, [ax, 0, az], na);
    vert(v, [bx, 0, bz], nb);
    vert(v, [0, 1, 0], norm([(ax + bx) * 2, 0.5, (az + bz) * 2]));
    tri(v, [0, 0, 0], [bx, 0, bz], [ax, 0, az], [0, -1, 0]);
  }
  return v;
}

function ballMesh() {
  const v = [];
  const LAT = 10;
  const at = (i, j) => {
    const th = (i / LAT) * Math.PI;
    const ph = (j / SIDES) * Math.PI * 2;
    const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    return [[n[0] * 0.5, n[1] * 0.5 + 0.5, n[2] * 0.5], n];
  };
  for (let i = 0; i < LAT; i++) {
    for (let j = 0; j < SIDES; j++) {
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      for (const [p, n] of [a, b, c, a, c, d]) vert(v, p, n);
    }
  }
  return v;
}

function roofMesh() {
  const v = [];
  const f = norm([0, 0.5, 1]);
  const b = norm([0, 0.5, -1]);
  quad(v, [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 1, 0], f);
  quad(v, [0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 1, 0], b);
  tri(v, [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0], [-1, 0, 0]);
  tri(v, [0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, 0], [1, 0, 0]);
  quad(v, [-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [0, -1, 0]);
  return v;
}

function pyramidMesh() {
  const v = [];
  const top = [0, 1, 0];
  tri(v, [-0.5, 0, 0.5], [0.5, 0, 0.5], top, norm([0, 0.5, 1]));
  tri(v, [0.5, 0, -0.5], [-0.5, 0, -0.5], top, norm([0, 0.5, -1]));
  tri(v, [-0.5, 0, -0.5], [-0.5, 0, 0.5], top, norm([-1, 0.5, 0]));
  tri(v, [0.5, 0, 0.5], [0.5, 0, -0.5], top, norm([1, 0.5, 0]));
  quad(v, [-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [0, -1, 0]);
  return v;
}

/** A ramp: full height at its back, down to the ground at its front. */
function wedgeMesh() {
  const v = [];
  quad(v, [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5], norm([0, 1, 1]));
  quad(v, [0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5], [0, 0, -1]);
  tri(v, [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, -0.5], [-1, 0, 0]);
  tri(v, [0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [1, 0, 0]);
  quad(v, [-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [0, -1, 0]);
  return v;
}

/** Triangles filling a simple polygon (ear by ear); a polygon that crosses itself is filled as its outline's hull. */
function triangulate(pts) {
  const area = pts.reduce((a, p, i) => a + p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1], 0) / 2;
  const idx = pts.map((_, i) => i);
  if (area < 0) idx.reverse();
  const crossAt = (a, b, c) => (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[b][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[b][0]);
  const side = (p, u, w) => (p[0] - pts[w][0]) * (pts[u][1] - pts[w][1]) - (pts[u][0] - pts[w][0]) * (p[1] - pts[w][1]);
  const inside = (p, a, b, c) => {
    const [d1, d2, d3] = [side(p, a, b), side(p, b, c), side(p, c, a)];
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const out = [];
  for (let guard = 0; idx.length > 3 && guard < 400; guard++) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const [a, b, c] = [idx[(i + idx.length - 1) % idx.length], idx[i], idx[(i + 1) % idx.length]];
      if (crossAt(a, b, c) <= 1e-9) continue;
      if (idx.some((j) => j !== a && j !== b && j !== c && inside(pts[j], a, b, c))) continue;
      out.push([a, b, c]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) return null;
  }
  if (idx.length === 3) out.push(idx.slice());
  return out;
}

/**
 * A flat shape given thickness: `poly` (u, v points, any winding) stood along its third axis from `w0` to `w1`;
 * `to(u, v, w)` says where each lands in the unit box.
 */
function prism(poly, to, w0 = -0.5, w1 = 0.5) {
  const v = [];
  const area = poly.reduce((a, p, i) => a + p[0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * p[1], 0);
  const ccw = area > 0;
  let tris = triangulate(poly);
  if (!tris) {
    // crossing itself: its hull instead
    const hull = [...poly].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const side = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => list.reduce((h, p) => {
      while (h.length >= 2 && side(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      return [...h, p];
    }, []);
    const lower = half(hull);
    const upper = half([...hull].reverse());
    return prism([...lower.slice(0, -1), ...upper.slice(0, -1)], to, w0, w1);
  }
  const n = (nu, nv, nw) => norm(sub(to(nu, nv, nw), to(0, 0, 0)));
  for (const [a, b, c] of tris) {
    const [pa, pb, pc] = [poly[a], poly[b], poly[c]];
    tri(v, to(pa[0], pa[1], w1), to(pb[0], pb[1], w1), to(pc[0], pc[1], w1), n(0, 0, 1));
    tri(v, to(pc[0], pc[1], w0), to(pb[0], pb[1], w0), to(pa[0], pa[1], w0), n(0, 0, -1));
  }
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
    const [du, dv] = [b[0] - a[0], b[1] - a[1]];
    const out = ccw ? [dv, -du] : [-dv, du];
    quad(v, to(a[0], a[1], w0), to(b[0], b[1], w0), to(b[0], b[1], w1), to(a[0], a[1], w1), n(out[0], out[1], 0));
  }
  // the mapping may mirror the shape: then every triangle faces the wrong way round, so turn them back
  const flip = dot(cross(sub(to(1, 0, 0), to(0, 0, 0)), sub(to(0, 1, 0), to(0, 0, 0))), sub(to(0, 0, 1), to(0, 0, 0))) < 0;
  if (flip) for (let i = 0; i < v.length; i += 24) for (let k = 0; k < 8; k++) [v[i + 8 + k], v[i + 16 + k]] = [v[i + 16 + k], v[i + 8 + k]];
  return v;
}

/** A wall with an arched way through it, front to back. */
function archMesh() {
  const poly = [[-0.5, 0], [-0.25, 0], [-0.25, 0.55]];
  for (let i = 1; i < 12; i++) {
    const a = Math.PI - (i / 12) * Math.PI;
    poly.push([Math.cos(a) * 0.25, 0.55 + Math.sin(a) * 0.25]);
  }
  poly.push([0.25, 0.55], [0.25, 0], [0.5, 0], [0.5, 1], [-0.5, 1]);
  return prism(poly, (u, v, w) => [u, v, w]);
}

/** Four steps, rising toward the back. */
function stairsMesh() {
  const poly = [[0.5, 0], [0.5, 0.25], [0.25, 0.25], [0.25, 0.5], [0, 0.5], [0, 0.75], [-0.25, 0.75], [-0.25, 1], [-0.5, 1], [-0.5, 0]];
  return prism(poly, (u, v, w) => [w, v, u]);
}

/** A hollow cylinder. */
function tubeMesh() {
  const v = [];
  const IN = 0.6;
  for (let i = 0; i < SIDES; i++) {
    const [ax, az] = ring(i);
    const [bx, bz] = ring(i + 1);
    const [na, nb] = [norm([ax, 0, az]), norm([bx, 0, bz])];
    for (const [p, nn] of [[[ax, 0, az], na], [[bx, 0, bz], nb], [[bx, 1, bz], nb], [[ax, 0, az], na], [[bx, 1, bz], nb], [[ax, 1, az], na]]) vert(v, p, nn);
    const [ia, ib] = [[ax * IN, az * IN], [bx * IN, bz * IN]];
    for (const [p, nn] of [[[ib[0], 0, ib[1]], nb.map((c) => -c)], [[ia[0], 0, ia[1]], na.map((c) => -c)], [[ia[0], 1, ia[1]], na.map((c) => -c)], [[ib[0], 0, ib[1]], nb.map((c) => -c)], [[ia[0], 1, ia[1]], na.map((c) => -c)], [[ib[0], 1, ib[1]], nb.map((c) => -c)]]) vert(v, p, nn);
    quad(v, [ia[0], 1, ia[1]], [ax, 1, az], [bx, 1, bz], [ib[0], 1, ib[1]], UP);
    quad(v, [ib[0], 0, ib[1]], [bx, 0, bz], [ax, 0, az], [ia[0], 0, ia[1]], [0, -1, 0]);
  }
  return v;
}

/** A ring lying flat (a torus as tall as its space). */
function ringMesh() {
  const v = [];
  const R = 0.35;
  const r = 0.15;
  const at = (i, j) => {
    const a = (i / SIDES) * Math.PI * 2;
    const t = (j / 12) * Math.PI * 2;
    const [ca, sa, ct, st] = [Math.cos(a), Math.sin(a), Math.cos(t), Math.sin(t)];
    return [[(R + r * ct) * ca, 0.5 + 0.5 * st, (R + r * ct) * sa], norm([ct * ca * 0.5, st * r, ct * sa * 0.5])];
  };
  for (let i = 0; i < SIDES; i++) {
    for (let j = 0; j < 12; j++) {
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      for (const [p, n] of [a, c, b, a, d, c]) vert(v, p, n);
    }
  }
  return v;
}

/** v2 Dome cupola: hollow hemispherical shell open underneath. */
function domeMesh() {
  const v = [];
  const LAT = 8;
  const IN = 0.82;
  const pt = (i, j, rad) => {
    const th = (i / LAT) * (Math.PI / 2); // 0 at apex (y=1) down to pi/2 at rim (y=0)
    const ph = (j / SIDES) * Math.PI * 2;
    const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    return [[n[0] * 0.5 * rad, n[1] * rad, n[2] * 0.5 * rad], n];
  };
  for (let i = 0; i < LAT; i++) {
    for (let j = 0; j < SIDES; j++) {
      const [a, b, c, d] = [pt(i, j, 1), pt(i + 1, j, 1), pt(i + 1, j + 1, 1), pt(i, j + 1, 1)];
      for (const [p, n] of [a, b, c, a, c, d]) vert(v, p, n);
      const [ia, ib, ic, id] = [pt(i, j, IN), pt(i + 1, j, IN), pt(i + 1, j + 1, IN), pt(i, j + 1, IN)];
      for (const [p, n] of [ia, ic, ib, ia, id, ic]) vert(v, p, n.map((k) => -k));
    }
  }
  for (let j = 0; j < SIDES; j++) {
    const [ax, az] = ring(j);
    const [bx, bz] = ring(j + 1);
    quad(v, [ax * IN, 0, az * IN], [bx * IN, 0, bz * IN], [bx, 0, bz], [ax, 0, az], [0, -1, 0]);
  }
  return v;
}

/** v2 Barrel vault / bridge arch span: wide hollow opening underneath (68% clear span). */
function vaultMesh() {
  const poly = [[-0.5, 0], [-0.34, 0], [-0.34, 0.35]];
  for (let i = 1; i < 14; i++) {
    const a = Math.PI - (i / 14) * Math.PI;
    poly.push([Math.cos(a) * 0.34, 0.35 + Math.sin(a) * 0.43]);
  }
  poly.push([0.34, 0.35], [0.34, 0], [0.5, 0], [0.5, 1], [-0.5, 1]);
  return prism(poly, (u, v, w) => [u, v, w]);
}

/** v2 Stepped/sloped gothic flying buttress pier. */
function buttressMesh() {
  const poly = [[-0.5, 0], [0.5, 0], [0.5, 0.35], [0.15, 0.65], [0.15, 1], [-0.5, 1]];
  return prism(poly, (u, v, w) => [u, v, w]);
}

/** v2 Tapered 8-sided steeple with flared base skirt. */
function steepleMesh() {
  return latheMesh([10, 0, 8, 2, 5, 4, 2.5, 7, 0.3, 10]);
}

/** 3D subdivided heightfield mesh + river water mesh for v2 terraced valley worlds. */
function buildValleyMeshes(gl, world, margin) {
  if (!world?.terrain || world.terrain === 'flat') return null;
  const W = world.w + margin * 2;
  const H = world.h + margin * 2;
  const SUB = 2; // 2x2 subdivisions per tile for smooth hillsides & riverbanks
  const NX = W * SUB;
  const NZ = H * SUB;
  const v = [];
  const wv = [];
  const ptAt = (ix, iz) => {
    const tx = ix / SUB - margin - 0.5;
    const tz = iz / SUB - margin - 0.5;
    const wx = (tx - world.card.x + 0.5) * PITCH;
    const wz = (tz - world.card.y + 0.5) * PITCH;
    const wy = elevationAtTile(tx + 0.5, tz + 0.5, world);
    const n = terrainNormalAtTile(tx + 0.5, tz + 0.5, world, PITCH);
    const uv = [ix / NX, iz / NZ];
    return { p: [wx, wy, wz], n, uv };
  };
  for (let ix = 0; ix < NX; ix++) {
    for (let iz = 0; iz < NZ; iz++) {
      const a = ptAt(ix, iz);
      const b = ptAt(ix + 1, iz);
      const c = ptAt(ix + 1, iz + 1);
      const d = ptAt(ix, iz + 1);
      for (const q of [a, d, c, a, c, b]) vert(v, q.p, q.n, q.uv);
      if (a.p[1] < WATER_LEVEL || b.p[1] < WATER_LEVEL || c.p[1] < WATER_LEVEL || d.p[1] < WATER_LEVEL) {
        const wa = [a.p[0], WATER_LEVEL, a.p[2]];
        const wb = [b.p[0], WATER_LEVEL, b.p[2]];
        const wc = [c.p[0], WATER_LEVEL, c.p[2]];
        const wd = [d.p[0], WATER_LEVEL, d.p[2]];
        quad(wv, wa, wd, wc, wb, UP);
      }
    }
  }
  return {
    ground: mesh(gl, v),
    water: wv.length ? mesh(gl, wv) : null,
  };
}

/** Its own outline (points across its space, 0-10), raised straight up into a solid. */
function outlineMesh(points) {
  const poly = [];
  for (let i = 0; i + 1 < points.length; i += 2) poly.push([points[i] / 10 - 0.5, points[i + 1] / 10 - 0.5]);
  return prism(poly, (u, v, w) => [u, w, v], 0, 1);
}

/** Its own profile (pairs of how far out, 0-10, and how high, 0-10) spun round its middle. */
function latheMesh(points) {
  const prof = [];
  for (let i = 0; i + 1 < points.length; i += 2) prof.push([(points[i] / 10) * 0.5, points[i + 1] / 10]);
  const v = [];
  for (let k = 0; k + 1 < prof.length; k++) {
    const [[r0, y0], [r1, y1]] = [prof[k], prof[k + 1]];
    const slope = [y1 - y0, -(r1 - r0)]; // outward in (r, y)
    const ln = Math.hypot(...slope) || 1;
    for (let i = 0; i < SIDES; i++) {
      const [ca, sa] = ring(i).map((c) => c * 2);
      const [cb, sb] = ring(i + 1).map((c) => c * 2);
      const na = norm([ca * slope[0], slope[1] / ln, sa * slope[0]]);
      const nb = norm([cb * slope[0], slope[1] / ln, sb * slope[0]]);
      for (const [p, n] of [[[ca * r0, y0, sa * r0], na], [[cb * r0, y0, sb * r0], nb], [[cb * r1, y1, sb * r1], nb], [[ca * r0, y0, sa * r0], na], [[cb * r1, y1, sb * r1], nb], [[ca * r1, y1, sa * r1], na]]) vert(v, p, n);
    }
  }
  const cap = ([r, y], up) => {
    if (r <= 0) return;
    for (let i = 0; i < SIDES; i++) {
      const [ca, sa] = ring(i).map((c) => c * 2 * r);
      const [cb, sb] = ring(i + 1).map((c) => c * 2 * r);
      if (up) tri(v, [0, y, 0], [ca, y, sa], [cb, y, sb], UP);
      else tri(v, [0, y, 0], [cb, y, sb], [ca, y, sa], [0, -1, 0]);
    }
  };
  cap(prof[0], false);
  cap(prof.at(-1), true);
  return v;
}

/**
 * A borrowed model, as scripts/models.js packs it: its real size, then its corners (place in a unit box, facing,
 * colour) and its triangles. Unpacked into plain triangles, with a colour for each corner.
 */
function unpackModel(buf) {
  const dv = new DataView(buf);
  if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'LYM1') throw new Error('not a model');
  const n = dv.getUint32(4, true);
  const ni = dv.getUint32(8, true);
  const dims = [0, 1, 2].map((k) => dv.getFloat32(12 + k * 4, true));
  const P = 24;
  const N = P + n * 6;
  const C = N + n * 4;
  const I = C + n * 4;
  const wide = n > 65535;
  const v = new Float32Array(ni * 8);
  const col = new Uint8Array(ni * 4);
  for (let t = 0; t < ni; t++) {
    const i = wide ? dv.getUint32(I + t * 4, true) : dv.getUint16(I + t * 2, true);
    const o = t * 8;
    v[o] = dv.getUint16(P + i * 6, true) / 65535 - 0.5;
    v[o + 1] = dv.getUint16(P + i * 6 + 2, true) / 65535;
    v[o + 2] = dv.getUint16(P + i * 6 + 4, true) / 65535 - 0.5;
    for (let k = 0; k < 3; k++) v[o + 5 + k] = dv.getInt8(N + i * 4 + k) / 127;
    for (let k = 0; k < 3; k++) col[t * 4 + k] = dv.getUint8(C + i * 4 + k);
    col[t * 4 + 3] = 255;
  }
  return { v, col, dims };
}

const GREY = [0.46, 0.45, 0.44];

/**
 * Where each part of a thing stands, in world units around its lot's middle, and its colour as the weather has left it.
 * Wearing away, parts lean and fade; a ruin keeps only stumps of what stood on the ground, the rest lying beside them.
 */
function placedParts(t, form, dimsOf = () => null) {
  const c = t.ruin ? 0 : t.condition ?? 1;
  const [sw, sd] = normalizeSpan(t.span || form?.span);
  const lotW = LOT * sw;
  const lotD = LOT * sd;
  const spanW = spanSpan(sw);
  const spanD = spanSpan(sd);
  const out = [];
  form.parts.forEach((p, i) => {
    const salt = `${t.id}|${i}`;
    const base = isMesh(p.shape) ? [1, 1, 1] : hex(COLORS[p.color] || COLORS.stone);
    const fade = t.ruin ? 0.75 : (1 - c) * 0.7;
    const color = base.map((v, k) => lerp(v, GREY[k], fade) * (t.ruin ? 0.8 : 1));
    const size = [(p.w / lotW) * spanW, p.h / LOT, (p.d / lotD) * spanD];
    // a borrowed model keeps its own proportions inside the space it was given
    const dims = isMesh(p.shape) && dimsOf(meshRef(p));
    if (dims) {
      const fit = Math.min(size[0] / dims[0], size[1] / dims[1], size[2] / dims[2]);
      for (let k = 0; k < 3; k++) size[k] = dims[k] * fit;
    }
    const at = [((p.x + p.w / 2) / lotW - 0.5) * spanW, p.y / LOT, ((p.z + p.d / 2) / lotD - 0.5) * spanD];
    // set flush into the face of a block (a window, a door), it is drawn a hair proud of it rather than in the same plane
    const face = form.parts.map((q) => inlay(p, q)).find(Boolean);
    if (face) at['xyz'.indexOf(face[0])] += face[1] * 0.004;
    let yaw = -((p.turn || 0) * Math.PI) / 180;
    let tilt = 0;
    if (t.ruin) {
      if (p.y === 0) size[1] *= 0.35 + hash(salt) * 0.25;
      else {
        if (i > 9) return; // the smallest pieces are gone
        at[0] = (hash(`${salt}x`) - 0.5) * SPAN * 0.9;
        at[2] = (hash(`${salt}z`) - 0.5) * SPAN * 0.9;
        at[1] = 0;
        yaw = hash(`${salt}y`) * Math.PI * 2;
        tilt = (hash(`${salt}t`) > 0.5 ? 1 : -1) * (1.25 + hash(`${salt}a`) * 0.3);
        // broken up: what fell lies in smaller pieces
        size[0] *= 0.55;
        size[2] *= 0.55;
        size[1] = Math.min(size[1] * 0.6, 0.4);
      }
    } else if (c < 1 && p.y > 0) {
      yaw = hash(`${salt}y`) * Math.PI * 2;
      tilt = (hash(`${salt}t`) - 0.5) * (1 - c) * 0.5;
    }
    out.push({ p, at, size, yaw, tilt, color, glow: p.glow && !t.ruin });
  });
  return out;
}

/**
 * What it set down round a thing (borrowed models, by id), each in one of eight places just out on the street round
 * its lot, two to a side, facing out. Small things stay small: a model is drawn at a quarter of its own size, and never
 * wider than the street or taller than a door and a half. They wear and fall with the thing they stand beside.
 */
const AROUND_SCALE = 0.24;
function placedAround(t, dimsOf = () => null) {
  const c = t.ruin ? 0 : t.condition ?? 1;
  const out = [];
  for (const a of t.around || []) {
    const dims = dimsOf(a.model);
    if (!dims) continue;
    const side = Math.floor(a.slot / 2) % 4;
    const along = (a.slot % 2 ? 1 : -1) * SPAN * 0.27;
    const off = SPAN / 2 + 0.12;
    const [sx, sz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][side];
    const at = [sx * off + (sz ? along : 0), 0, sz * off + (sx ? along : 0)];
    let size = dims.map((v) => v * AROUND_SCALE);
    const fit = Math.min(1, 0.22 / Math.max(size[0], size[2]), 0.45 / size[1]);
    size = size.map((v) => v * fit);
    const salt = `${t.id}|a${a.slot}`;
    const fade = t.ruin ? 0.75 : (1 - c) * 0.7;
    const color = [1, 1, 1].map((v, k) => lerp(v, GREY[k], fade) * (t.ruin ? 0.8 : 1));
    // facing out to the street; fallen over, in a ruin
    const yaw = Math.atan2(sx, sz) + (hash(`${salt}y`) - 0.5) * 0.3;
    const tilt = t.ruin ? (hash(`${salt}t`) > 0.5 ? 1 : -1) * 1.3 : c < 1 ? (hash(`${salt}t`) - 0.5) * (1 - c) * 0.4 : 0;
    out.push({ p: { shape: 'model', model: a.model, glow: false }, at, size, yaw, tilt, color, glow: false, slot: a.slot });
  }
  return out;
}

/**
 * @param {HTMLElement} host  an element to fill (it gets a canvas, a minimap and a layer of name labels)
 * @param {{ asset: (path: string) => string, onSelect: (id: string | null) => void, onArrive?: (n: number) => void, models?: string }} opts
 *   `onArrive`: told when its body gets to where a moment put it (the moment's number), so what is said of it can
 *   wait until it is there; `models`: where the borrowed models' catalogue and meshes are served from (default: models/)
 */
export function createWalk(host, { asset, onSelect, onLens = null, onArrive = null, models: modelsAt = 'models/' }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'walk-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Its place as a world you can walk around. Drag to look around, scroll to come closer, W A S D or the arrow keys to walk, Q and E to turn, and click a thing to read its sign. At eye level, click to look with the mouse, W A S D to move, Shift to run, Space to jump, and Escape to let go.');
  const labels = document.createElement('div');
  labels.className = 'walk-labels';
  labels.setAttribute('aria-hidden', 'true');
  const neighborLabel = document.createElement('a'); // the pal it shares its card with, over its town; opens its page
  neighborLabel.className = 'walk-label neighbor';
  neighborLabel.target = '_blank';
  neighborLabel.rel = 'noopener';
  neighborLabel.hidden = true;
  const sayLabel = document.createElement('div'); // what it says in a moment, over its head for a while
  sayLabel.className = 'walk-label say';
  sayLabel.hidden = true;
  const selfLabel = document.createElement('div');
  const mini = document.createElement('canvas');
  mini.className = 'walk-mini';
  mini.title = 'Its whole place, from above. Click to go there.';
  mini.setAttribute('aria-hidden', 'true');
  const focus = document.createElement('div');
  focus.className = 'walk-focus';
  // how to see it: from above, following it, at eye level
  const lensBar = document.createElement('div');
  lensBar.className = 'walk-lens';
  lensBar.setAttribute('role', 'group');
  lensBar.setAttribute('aria-label', 'How to see its place');
  for (const [l, text, title] of [
    ['above', 'Above', 'The whole town from above'],
    ['architect', 'Architect', 'Close 3/4 architectural view of the selected landmark'],
    ['follow', 'Follow', 'Low behind it, wherever it goes'],
    ['eyes', 'Eye level', 'Walk its streets yourself: click to look with the mouse, W A S D to move, Shift to run, Space to jump, Esc to let go'],
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.lens = l;
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-pressed', String(l === 'above'));
    b.addEventListener('click', () => {
      setLens(l);
      canvas.focus({ preventScroll: true });
    });
    lensBar.append(b);
  }
  const crosshair = document.createElement('div');
  crosshair.className = 'walk-crosshair';
  crosshair.setAttribute('aria-hidden', 'true');
  const hint = document.createElement('div');
  hint.className = 'walk-hint';
  hint.setAttribute('aria-hidden', 'true');
  host.append(canvas, focus, labels, mini, lensBar, crosshair, hint);
  host.dataset.lens = 'above';
  selfLabel.className = 'walk-label self';
  labels.append(selfLabel, sayLabel, neighborLabel);

  const isStill = document.documentElement.classList.contains('still');
  const gl = canvas.getContext('webgl', { antialias: !isStill, premultipliedAlpha: false, alpha: true });
  if (!gl) {
    host.classList.add('walk-unsupported');
    mini.remove();
    return null;
  }
  const prog = compile(gl);
  // The sun's view of the place, redrawn each frame from what the frame before drew (a frame late, which can't be seen).
  const SHADOW = 2048;
  const depthProg = compile(gl, DEPTH_VS, DEPTH_FS, ['uModel', 'uLightVP']);
  const shadow = isStill ? null : (() => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW, SHADOW, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW, SHADOW);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok ? { tex, depth, fb, casters: [], drawn: 0 } : null;
  })();
  let casting = []; // what this frame draws solid, for the next frame's shadows
  /** The sun's (or moon's) view of the whole place, never so low that shadows run off forever. */
  function lightView(dir) {
    const l = norm([dir[0], Math.max(dir[1], 0.3), dir[2]]);
    const c = [(world.w / 2 - world.card.x) * PITCH, 0, (world.h / 2 - world.card.y) * PITCH];
    const r = (Math.hypot(world.w, world.h) / 2) * PITCH + 2;
    return mat.mul(mat.ortho(r, 1, 120), mat.lookAt([c[0] + l[0] * 60, l[1] * 60, c[2] + l[2] * 60], c));
  }
  function drawShadows(lightVP) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.fb);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    // only its position: the scene's other arrays, still enabled from the frame before, would point past these meshes
    for (const a of [prog.aPos, prog.aUv, prog.aNorm, prog.aColor]) if (a >= 0) gl.disableVertexAttribArray(a);
    gl.useProgram(depthProg.p);
    gl.uniformMatrix4fv(depthProg.uLightVP, false, lightVP);
    gl.enableVertexAttribArray(depthProg.aPos);
    for (const c of shadow.casters) {
      gl.uniformMatrix4fv(depthProg.uModel, false, c.model);
      gl.bindBuffer(gl.ARRAY_BUFFER, c.mesh.buf);
      gl.vertexAttribPointer(depthProg.aPos, 3, gl.FLOAT, false, 32, 0);
      gl.drawArrays(gl.TRIANGLES, 0, c.mesh.count);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    shadow.drawn = shadow.casters.length;
  }
  const meshes = {
    upright: mesh(gl, QUAD_UPRIGHT),
    centered: mesh(gl, QUAD_CENTERED),
    flat: mesh(gl, QUAD_FLAT),
    block: mesh(gl, boxMesh()),
    cylinder: mesh(gl, cylinderMesh()),
    cone: mesh(gl, coneMesh()),
    ball: mesh(gl, ballMesh()),
    roof: mesh(gl, roofMesh()),
    pyramid: mesh(gl, pyramidMesh()),
    wedge: mesh(gl, wedgeMesh()),
    arch: mesh(gl, archMesh()),
    tube: mesh(gl, tubeMesh()),
    ring: mesh(gl, ringMesh()),
    stairs: mesh(gl, stairsMesh()),
    dome: mesh(gl, domeMesh()),
    vault: mesh(gl, vaultMesh()),
    buttress: mesh(gl, buttressMesh()),
    steeple: mesh(gl, steepleMesh()),
  };
  // solids from its own points, made once for each set of points
  const pointed = new Map();
  function meshFor(shape, points) {
    if (shape !== 'outline' && shape !== 'lathe') return meshes[shape] || meshes.block;
    if (!points?.length) return shape === 'lathe' ? meshes.cylinder : meshes.block;
    const key = `${shape}:${points.join(',')}`;
    if (!pointed.has(key)) pointed.set(key, mesh(gl, shape === 'outline' ? outlineMesh(points) : latheMesh(points)));
    return pointed.get(key);
  }
  const texture = (source) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return t;
  };
  // Borrowed models, fetched the first time something needs them; names (while it is still writing) via the catalogue.
  const models = new Map(); // id -> { mesh, colors, dims } | 'loading' | 'failed'
  let names = null;
  function modelFor(ref) {
    if (!ref) return null;
    let id = ref;
    if (ref.startsWith('made:')) {
      const got = models.get(ref);
      if (got) return typeof got === 'object' ? got : null;
      models.set(ref, 'loading');
      fetch(asset(`made/${ref.slice(5)}.bin`))
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((buf) => {
          const { v, col, dims } = unpackModel(buf);
          const colors = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, colors);
          gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
          models.set(ref, { mesh: mesh(gl, v), colors, dims });
          refit();
        })
        .catch(() => {
          models.set(ref, 'waiting');
          setTimeout(() => models.delete(ref), 60000);
        }); // not made yet: an empty frame, and ask again later
      return null;
    }
    if (!ref.includes('/')) {
      if (names === null) {
        names = 'loading';
        fetch(`${modelsAt}catalogue.json`)
          .then((r) => r.json())
          .then((c) => {
            names = new Map(c.models.map((m) => [m.name, m.id]));
            refit();
          })
          .catch(() => (names = new Map()));
      }
      id = names instanceof Map ? names.get(ref) : null;
      if (!id) return null;
    }
    const got = models.get(id);
    if (got) return typeof got === 'object' ? got : null;
    models.set(id, 'loading');
    fetch(`${modelsAt}${id}.bin`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((buf) => {
        const { v, col, dims } = unpackModel(buf);
        const colors = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, colors);
        gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
        models.set(id, { mesh: mesh(gl, v), colors, dims });
        refit();
      })
      .catch(() => models.set(id, 'failed'));
    return null;
  }
  const dimsOf = (ref) => modelFor(ref)?.dims || null;
  /** A model arrived: everything that borrowed it is placed again, now at its true proportions. */
  function refit() {
    for (const th of things) {
      if (th.form) th.placed = placedParts(th.t, th.form, dimsOf);
      th.around = placedAround(th.t, dimsOf);
    }
    if (world) street = streetScenery(world, dimsOf);
    dirty = true;
    schedule();
  }

  const [white] = canvas2d(2, 2);
  white.getContext('2d').fillStyle = '#fff';
  white.getContext('2d').fillRect(0, 0, 2, 2);
  const tex = { white: texture(white), glow: texture(glowTexture()), shadow: texture(shadowTexture()), ground: null };
  let valley = null; // { ground, water } 3D terrain relief meshes when world.terrain is active

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('still');
  const MARGIN = 10;
  let world = null;
  let look = { mood: { lonely: 0.5, warm: 0.5 }, hour: 12, asleep: false, gpu: null };
  let things = []; // { t, pos, tex, label, top }
  let town = []; // trees and lamps it did not build: { x, y, pos, placed }
  let street = []; // what lines its quarters' streets: { model, at, size, yaw, color }
  let quarterLabels = []; // its quarters' names, over each quarter: { el, pos }
  let selected = null;
  let site = null; // { x, y, id, name, pos, tex, label, svg, parts: [{ p, at }] }
  const cam = { yaw: 0.6, pitch: ORIGIN_PITCH, dist: 12, target: [0, 0.4, 0], goal: null };
  // Where it is and where it is going: a spot on the ground (x, z), a height it floats at, which way it faces.
  const creature = { pos: [0, 0.6, 0], heading: 0, goal: null, face: null, arrived: 0, next: 0, visiting: null, trail: [], born: [], way: null };
  const TALL = 0.2; // what stands taller than this it walks round, along the streets; lower, it floats over
  let placeVersion = 0; // counts each time what stands in its place changes, so its way round is worked out again
  let blocked = null; // what it walks round, for this version of its place
  let said = null; // its words from its last moment: { text, n, until } (shown from when it gets there)
  // A pal that shares its graphics card: its town, faint, past the edge of this one, lit while it has the card.
  let neighbor = null; // { name, page, at: [x, z] (its card), things: [{ pos, placed }] }
  let saidTimer = 0;  const keys = new Set();
  let fan = 0;
  let raf = 0;
  let last = performance.now();
  let dirty = true;
  let view = null;
  let proj = null;
  let eye = [0, 0, 0];
  let aim = [0, 0, 0]; // what the eye looks at
  let lens = 'above';
  const walker = { x: 0, z: 0, yaw: 0, pitch: 0, stride: 0, goal: null, lift: 0, rise: 0 }; // you, at eye level
  const follow = { yaw: 0, offset: 0, pitch: LENS.follow.pitch, dist: LENS.follow.dist, touched: 0 }; // the camera behind it

  // A sky of fixed stars, the same every visit.
  const stars = Array.from({ length: 160 }, (_, i) => {
    const a = hash(`star${i}`) * Math.PI * 2;
    const e = 0.08 + hash(`alt${i}`) * 1.3;
    return { dir: [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)], size: 0.35 + hash(`s${i}`) * 0.6, tw: hash(`t${i}`) * 6 };
  });

  const toWorld = (p) => {
    const [sw, sd] = normalizeSpan(p.span);
    const y0 = p.elevation != null ? p.elevation : lotElevation(p.x, p.y, world, [sw, sd]);
    return [(p.x + (sw - 1) / 2 - world.card.x) * PITCH, y0, (p.y + (sd - 1) / 2 - world.card.y) * PITCH];
  };
  const bounds = () => ({ x0: (-world.card.x - 1.5) * PITCH, x1: (world.w - world.card.x + 0.5) * PITCH, z0: (-world.card.y - 1.5) * PITCH, z1: (world.h - world.card.y + 0.5) * PITCH });

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(host.clientWidth * dpr));
    const h = Math.max(1, Math.round(host.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      dirty = true;
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  // ---------- drawing ----------

  const FLAT = { shade: 0, glow: 0 };
  function draw(model, m, texture, tint, { additive = false, depthWrite = true, shade = 0, glow = 0, colors = null } = FLAT) {
    gl.uniformMatrix4fv(prog.uModel, false, model);
    gl.uniformMatrix3fv(prog.uNormal, false, mat.normal(model));
    gl.uniform1f(prog.uShade, shade);
    gl.uniform1f(prog.uGlow, glow);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
    gl.vertexAttribPointer(prog.aPos, 3, gl.FLOAT, false, 32, 0);
    gl.vertexAttribPointer(prog.aUv, 2, gl.FLOAT, false, 32, 12);
    gl.vertexAttribPointer(prog.aNorm, 3, gl.FLOAT, false, 32, 20);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform4fv(prog.uTint, tint);
    gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(depthWrite);
    if (colors) {
      gl.bindBuffer(gl.ARRAY_BUFFER, colors);
      gl.enableVertexAttribArray(prog.aColor);
      gl.vertexAttribPointer(prog.aColor, 3, gl.UNSIGNED_BYTE, true, 4, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, m.count);
    if (colors) {
      gl.disableVertexAttribArray(prog.aColor);
      gl.vertexAttrib3f(prog.aColor, 1, 1, 1);
    }
  }
  /** Where its drawing hangs on what it built: the front of its widest block wall, if one is wide and tall enough. */
  function mural(th) {
    let best = null;
    for (const q of th.placed) {
      if (q.p.shape !== 'block' || q.yaw || q.tilt || q.p.w < 3 || q.p.h < 3) continue;
      if (!best || q.p.w * q.p.h > best.p.w * best.p.h) best = q;
    }
    if (!best) return null;
    const size = Math.min(best.size[0], best.size[1]) * 0.7;
    return { at: [best.at[0], best.at[1] + (best.size[1] - size) / 2, best.at[2] + best.size[2] / 2 + 0.004], size };
  }

  /** A solid: lit by the sun or moon and the sky. A borrowed model not here yet is a faint box where it will stand. */
  function solid(shape, at, size, color, { yaw = 0, tilt = 0, glow = 0, alpha = 1, model = null, points = null, castShadow = true, outline = true } = {}) {
    const m = isMesh(shape) ? modelFor(model) : null;
    if (isMesh(shape) && !m) {
      draw(mat.model(at, yaw, tilt, size), meshes.block, tex.white, [...color, 0.18 * alpha], { shade: 1, depthWrite: false });
      return;
    }
    const placed = mat.model(at, yaw, tilt, size);
    const shaped = m ? m.mesh : meshFor(shape, points);
    if (alpha >= 1 && castShadow) casting.push({ model: placed, mesh: shaped });
    draw(placed, shaped, tex.white, [...color, alpha], { shade: 1, glow, depthWrite: alpha >= 1, colors: m?.colors });
    if (alpha >= 1 && !glow && outline) inked.push({ at, yaw, tilt, size, mesh: shaped });
  }
  /**
   * Its place drawn the way it draws: every solid outlined in ink, as on paper. Each is drawn once more, a hair larger,
   * showing only its far side, so only the rim around it shows. Thicker from above, where everything is farther off.
   */
  let inked = [];
  function ink(light) {
    const w = lens === 'above' ? 0.011 : 0.0055;
    gl.uniform1f(prog.uLight, Math.max(0.35, light));
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    for (const q of inked) {
      if (Math.min(q.size[0], q.size[2]) < w * 1.5) continue; // too thin to outline: it would be all ink
      gl.cullFace(q.mesh.inward ? gl.BACK : gl.FRONT);
      draw(mat.model([q.at[0], q.at[1] - w, q.at[2]], q.yaw, q.tilt, q.size.map((v) => v + 2 * w)), q.mesh, tex.white, INK);
    }
    gl.cullFace(gl.BACK);
    gl.disable(gl.CULL_FACE);
    inked = [];
  }
  const halo = (at, size, color, alpha) => draw(mat.model(at, 0, 0, [size, 1, size]), meshes.flat, tex.glow, [...color, alpha], { additive: true, depthWrite: false });
  const spark = (at, size, color, alpha) => draw(mat.model(at, facing(), 0, [size, size, 1]), meshes.centered, tex.glow, [...color, alpha], { additive: true, depthWrite: false });
  const facing = () => Math.atan2(eye[0] - aim[0], eye[2] - aim[2]);

  /** The graphics card it lives on: a board, a shroud, two fans turning with the real card's load, a light along its edge. */
  function drawCard(light, night, mood, t) {
    const util = clamp((look.gpu?.util ?? 8) / 100, 0, 1);
    const temp = clamp(((look.gpu?.tempC ?? 45) - 35) / 50, 0, 1);
    const heat = [lerp(0.4, 1, temp), lerp(0.7, 0.45, temp), lerp(1, 0.3, temp)];
    const y0 = 0.05;
    for (const dx of [-0.4, 0.4]) for (const dz of [-0.22, 0.22]) solid('cylinder', [dx, 0, dz], [0.04, y0, 0.04], [0.75, 0.76, 0.78]);
    solid('block', [0, y0, 0], [0.96, 0.03, 0.56], [0.1, 0.24, 0.17]); // the board
    for (let i = 0; i < 10; i++) solid('block', [-0.3 + i * 0.05, y0 - 0.01, 0.29], [0.03, 0.035, 0.012], [0.85, 0.68, 0.25]); // its gold fingers
    solid('block', [-0.5, y0, 0], [0.025, 0.26, 0.58], [0.72, 0.74, 0.77]); // the bracket
    solid('block', [0.02, y0 + 0.03, 0], [0.9, 0.11, 0.5], [0.2, 0.21, 0.24]); // the shroud
    solid('block', [0.02, y0 + 0.14, 0], [0.9, 0.012, 0.5], [0.3, 0.31, 0.35]);
    // its light, along the edge
    solid('block', [0.02, y0 + 0.07, 0.252], [0.86, 0.02, 0.006], [...mood.map((v) => v * 0.6 + 0.4)], { glow: 1 });
    // two fans in round wells
    for (const fx of [-0.2, 0.24]) {
      const top = y0 + 0.152;
      solid('cylinder', [fx, top - 0.004, 0], [0.4, 0.008, 0.4], [0.08, 0.08, 0.09]);
      solid('cylinder', [fx, top, 0], [0.09, 0.02, 0.09], [0.26, 0.27, 0.3]);
      for (let b = 0; b < 7; b++) {
        const a = fan * (fx < 0 ? 1 : -1) + (b / 7) * Math.PI * 2;
        const r = 0.1;
        solid('block', [fx + Math.cos(a) * r, top + 0.004, -Math.sin(a) * r], [0.16, 0.008, 0.06], [0.16, 0.16, 0.18], { yaw: a, tilt: 0.25 });
      }
    }
    // warmth rising off it: blue when it is cool, amber when it is worked hot
    gl.uniform1f(prog.uLight, 1);
    halo([0, 0.02, 0], 2.4, heat, 0.18 + night * 0.12 + util * 0.15);
    if (!reduced && util > 0.2) for (let i = 0; i < 3; i++) spark([Math.sin(t * 0.7 + i * 2) * 0.25, 0.3 + ((t * 0.25 + i / 3) % 1) * 0.9, 0], 0.18, heat, 0.25 * util * (1 - ((t * 0.25 + i / 3) % 1)));
    gl.uniform1f(prog.uLight, light);
  }

  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const moving = step(dt);
    if (!world) return;
    resize();
    const sky = skyAt(look.hour);
    const light = look.asleep ? Math.min(sky.light, 0.5) : sky.light;
    const sun = sunAt(look.hour);
    const night = 1 - sun.day;
    host.style.setProperty('--sky-top', `rgb(${sky.top.join(',')})`);
    host.style.setProperty('--sky-low', `rgb(${sky.low.join(',')})`);

    const seen = see(dt);
    eye = seen.eye;
    aim = seen.aim;
    proj = mat.perspective(LENS[lens].fov, canvas.width / canvas.height, LENS[lens].near, 200);
    view = mat.lookAt(eye, aim);
    // Where the horizon falls on screen, so the sky behind the canvas meets the fogged ground there without a seam.
    const level = Math.hypot(aim[0] - eye[0], aim[2] - eye[2]) || 1;
    const ahead = [eye[0] + ((aim[0] - eye[0]) / level) * 150, 0, eye[2] + ((aim[2] - eye[2]) / level) * 150];
    const hy = mat.apply(mat.mul(proj, view), ahead)[1];
    host.style.setProperty('--horizon', `${clamp(((1 - hy) / 2) * 100, 0, 100).toFixed(1)}%`);
    const lightVP = lightView(sun.day > 0.05 ? sun.sun : sun.moon);
    if (shadow) drawShadows(lightVP);
    casting = [];
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.useProgram(prog.p);
    gl.enableVertexAttribArray(prog.aPos);
    gl.enableVertexAttribArray(prog.aUv);
    gl.enableVertexAttribArray(prog.aNorm);
    gl.disableVertexAttribArray(prog.aColor);
    gl.vertexAttrib3f(prog.aColor, 1, 1, 1);
    gl.uniformMatrix4fv(prog.uProj, false, proj);
    gl.uniformMatrix4fv(prog.uView, false, view);
    gl.uniformMatrix4fv(prog.uLightVP, false, lightVP);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shadow ? shadow.tex : tex.white);
    gl.uniform1i(prog.uShadowMap, 1);
    gl.uniform1f(prog.uShadowOn, shadow && shadow.drawn ? 1 : 0);
    // shadows are sharpest in full sun, faint by moonlight, and gone when it is too dark to tell
    gl.uniform1f(prog.uShadowStrength, sun.day > 0.05 ? 0.35 + 0.55 * sun.day : 0.3);
    gl.uniform1f(prog.uReceive, 0);
    // mist: low on the ground around dawn, thinning by mid-morning
    const h = look.hour;
    gl.uniform1f(prog.uMist, h > 3.5 && h < 10 ? 0.35 * Math.sin(((h - 3.5) / 6.5) * Math.PI) : 0.05);
    const fog = sky.low.map((v) => v / 255);
    gl.uniform3fv(prog.uFog, fog);
    gl.uniform1i(prog.uTex, 0);
    gl.activeTexture(gl.TEXTURE0);
    // The light solids are lit by: the sun by day, a cooler, dimmer moon by night, and the sky all round.
    const dim = look.asleep ? 0.6 : 1;
    gl.uniform3fv(prog.uSun, sun.day > 0.05 ? sun.sun : sun.moon);
    gl.uniform3fv(prog.uSunColor, (sun.day > 0.05 ? [1, 0.93, 0.82].map((v) => v * (0.25 + 0.7 * sun.day)) : [0.36, 0.42, 0.62]).map((v) => v * dim));
    gl.uniform3fv(prog.uSky, sky.top.map((v) => (v / 255) * 0.55 + 0.2 * dim));
    gl.uniform3fv(prog.uGround, sky.low.map((v) => (v / 255) * 0.3 + 0.06));

    const t = now / 1000;
    if (!reduced) fan += dt * (1.5 + clamp((look.gpu?.util ?? 8) / 100, 0, 1) * 22);
    const mood = moodRGB(look.mood).map((v) => v / 255);

    // the sky: stars by night, the sun or the moon (out past the fog)
    gl.uniform1f(prog.uFogNear, 1000);
    gl.uniform1f(prog.uFogFar, 2000);
    gl.uniform1f(prog.uLight, 1);
    if (night > 0.05) {
      for (const s of stars) {
        const tw = reduced ? 1 : 0.75 + 0.25 * Math.sin(t * 1.3 + s.tw);
        spark(s.dir.map((v, k) => v * 80 + aim[k]), s.size * 1.6, [0.85, 0.9, 1], night * 0.85 * tw);
      }
    }
    const orb = sun.day > 0.05 ? sun.sun : sun.moon;
    const orbAt = orb.map((v, k) => v * 90 + aim[k]);
    if (orb[1] > -0.1) {
      const tint = sun.day > 0.05 ? [1, 0.86, 0.62] : [0.82, 0.88, 1];
      spark(orbAt, 30, tint, 0.35);
      spark(orbAt, 7, [1, 1, 0.96], sun.day > 0.05 ? 0.95 : 0.75);
    }
    const [fogNear, fogFar] = LENS[lens].fog || [cam.dist * 0.95, neighbor ? Math.max(cam.dist * 3.6, 82) : cam.dist * 3.2];
    gl.uniform1f(prog.uFogNear, fogNear);
    gl.uniform1f(prog.uFogFar, fogFar);

    // the ground (3D heightfield + river water when valley topography is active, classic flat plane otherwise)
    gl.uniform1f(prog.uLight, light);
    const gw = world.w + MARGIN * 2;
    const gh = world.h + MARGIN * 2;
    const gx = (gw / 2 - world.card.x - MARGIN - 0.5) * PITCH;
    const gz = (gh / 2 - world.card.y - MARGIN - 0.5) * PITCH;
    draw(mat.model([0, -0.22, 0], 0, 0, [500, 1, 500]), meshes.flat, tex.white, [0.063, 0.075, 0.09, 1]);
    gl.uniform1f(prog.uReceive, 1);
    if (valley?.ground) {
      draw(mat.model([0, 0, 0], 0, 0, [1, 1, 1]), valley.ground, tex.ground, [1, 1, 1, 1], { shade: 1 });
      if (valley.water) {
        const shimmer = reduced ? 0 : 0.04 * Math.sin(t * 1.8);
        draw(mat.model([0, 0, 0], 0, 0, [1, 1, 1]), valley.water, tex.white, [0.22 + shimmer, 0.44 + shimmer, 0.62, 0.78], { shade: 1, depthWrite: false });
      }
    } else {
      draw(mat.model([gx, 0, gz], 0, 0, [gw * PITCH, 1, gh * PITCH]), meshes.flat, tex.ground, [1, 1, 1, 1]);
    }
    gl.uniform1f(prog.uReceive, 0);

    // pools of light on the ground: its light, you (seen from above)
    gl.uniform1f(prog.uLight, 1);
    if (lens === 'above') halo([cam.target[0], 0.014, cam.target[2]], 0.7, [1, 1, 1], 0.18);

    // shadows under what stands
    for (const th of things) {
      const h = th.top;
      draw(mat.model([th.pos[0] + 0.06, 0.016, th.pos[2] + 0.06], 0, 0, th.form ? [1.25, 1, 1.25] : [0.95, 1, 0.5]), meshes.flat, tex.shadow, [1, 1, 1, th.t.ruin ? 0.25 : clamp(0.3 + h * 0.15, 0.3, 0.6)], { depthWrite: false });
    }

    gl.uniform1f(prog.uLight, light);
    drawCard(light, night, mood, t);

    // what it built, as solids, and what it set down round it
    const glows = [];
    for (const th of things) {
      const yBase = th.pos[1] || 0;
      for (const q of th.around || []) solid('model', [th.pos[0] + q.at[0], yBase + q.at[1], th.pos[2] + q.at[2]], q.size, q.color, { yaw: q.yaw, tilt: q.tilt, model: q.p.model });
      if (!th.form || (site && site.id === th.t.id)) continue;
      const lift = th === selected ? 0.03 + (reduced ? 0 : 0.015 * Math.sin(t * 2.4)) : 0;
      for (const q of th.placed) {
        const at = [th.pos[0] + q.at[0], yBase + q.at[1] + lift, th.pos[2] + q.at[2]];
        solid(q.p.shape, at, q.size, q.color, { yaw: q.yaw, tilt: q.tilt, glow: q.glow ? 0.6 + night * 0.4 : 0, model: meshRef(q.p), points: q.p.points });
        if (q.glow) glows.push({ at: [at[0], at[1] + q.size[1] / 2, at[2]], r: Math.max(q.size[0], q.size[1], q.size[2]), color: q.color });
      }
      // its drawing, pinned to the front of its widest wall, as well as on its sign
      const wall = !th.t.ruin && th.t.sprite && th.tex && mural(th);
      if (wall) draw(mat.model([th.pos[0] + wall.at[0], yBase + wall.at[1] + lift, th.pos[2] + wall.at[2]], 0, 0, [wall.size, wall.size, 1]), meshes.upright, th.tex, [1, 1, 1, 1], { shade: 1 });
      // its sign: a post, and its drawing on a little card facing you
      if (th.signTex) {
        const [sw, sd] = normalizeSpan(th.t.span);
        const sx = th.pos[0] + spanSpan(sw) * 0.42;
        const sz = th.pos[2] + spanSpan(sd) * 0.5;
        solid('block', [sx, yBase, sz], [0.025, 0.24, 0.025], [0.42, 0.32, 0.22]);
      }
      if (th === selected) {
        gl.uniform1f(prog.uLight, 1);
        halo([th.pos[0], yBase + 0.02, th.pos[2]], 1.7, [0.55, 0.85, 0.8], 0.4);
        gl.uniform1f(prog.uLight, light);
      }
    }

    // what lines its quarters' streets, as it chose for each
    for (const q of street) solid('model', q.at, q.size, q.color, { yaw: q.yaw, model: q.model });

    // the town round it: trees, and lamps lit at night
    for (const sc of town) {
      if (site && sc.x === site.x && sc.y === site.y) continue;
      for (const q of sc.placed) {
        const at = [sc.pos[0] + q.at[0], q.at[1], sc.pos[2] + q.at[2]];
        solid(q.p.shape, at, q.size, q.color, { yaw: q.yaw, glow: q.glow ? night * 0.9 : 0 });
        if (q.glow && night > 0.25) glows.push({ at: [at[0], at[1] + q.size[1] / 2, at[2]], r: q.size[0], color: q.color });
      }
    }

    // the pal it shares the card with: its town past the edge of this one, faint, and lit while it has the card
    if (neighbor) {
      const holds = Boolean(look.palHolds);
      gl.uniform1f(prog.uLight, light);
      draw(mat.model(neighbor.groundAt, 0, 0, neighbor.groundSize), meshes.flat, neighbor.tex, [0.9, 0.9, 0.95, 0.9], { depthWrite: false });
      for (const th of neighbor.things) {
        for (const q of th.placed) {
          const at = [th.pos[0] + q.at[0], q.at[1], th.pos[2] + q.at[2]];
          const color = q.color.map((c) => c * 0.55 + 0.08);
          solid(q.p.shape, at, q.size, color, { yaw: q.yaw, tilt: q.tilt, glow: q.glow || holds ? (holds ? 0.35 : 0) + night * 0.4 : 0, points: q.p.points, castShadow: false, outline: false });
        }
      }
      gl.uniform1f(prog.uLight, 1);
      halo([neighbor.at[0], 0.02, neighbor.at[2]], holds ? 1.6 : 1, holds ? [1, 0.82, 0.55] : [0.6, 0.65, 0.75], holds ? 0.45 + night * 0.3 : 0.12);
      if (holds) spark([neighbor.at[0], 0.5, neighbor.at[2]], 1.4, [1, 0.85, 0.6], 0.35 + night * 0.3);
      gl.uniform1f(prog.uLight, light);
    }

    // while it builds: its lot marked out, and the parts it has written so far rising into place
    if (site) drawSite(t, light, night, mood, glows);

    ink(light);

    // paper: the drawings that have no shape yet, and every sign; back to front so their edges blend
    const cards = [];
    for (const th of things) {
      if (site && site.id === th.t.id) continue;
      if (!th.form) cards.push({ th, at: [th.pos[0], 0, th.pos[2]], size: 0.9, tex: th.tex });
      else if (th.signTex) cards.push({ th, at: [th.pos[0] + SPAN * 0.42, 0.2, th.pos[2] + SPAN * 0.5], size: 0.24, tex: th.signTex });
    }
    if (site?.tex) cards.push({ th: site, at: site.parts.length ? [site.pos[0] + SPAN * 0.42, 0.2, site.pos[2] + SPAN * 0.5] : [site.pos[0], 0, site.pos[2]], size: site.parts.length ? 0.24 : 0.9, tex: site.tex, site: true });
    cards.sort((a, b) => (b.at[0] - eye[0]) ** 2 + (b.at[2] - eye[2]) ** 2 - ((a.at[0] - eye[0]) ** 2 + (a.at[2] - eye[2]) ** 2));
    for (const c of cards) {
      const ruin = c.th.t?.ruin;
      const fade = c.site ? 0.75 + 0.25 * Math.sin(t * 3) : c.th.form ? 1 : ruin ? 0.8 : 0.55 + 0.45 * c.th.t.condition;
      const lift = !c.th.form && c.th === selected ? 0.06 + (reduced ? 0 : 0.03 * Math.sin(t * 2.4)) : 0;
      draw(mat.model([c.at[0], c.at[1] + (ruin && !c.th.form ? -0.06 : 0) + lift, c.at[2]], facing(), ruin && !c.th.form ? 0.22 : 0, [c.size, c.size, 1]), meshes.upright, c.tex, [1, 1, 1, fade]);
      if (!c.th.form && c.th === selected) {
        gl.uniform1f(prog.uLight, 1);
        halo([c.at[0], 0.02, c.at[2]], 1.4, [0.55, 0.85, 0.8], 0.45);
        gl.uniform1f(prog.uLight, light);
      }
    }

    // light: what glows in what it built, brighter at night
    gl.uniform1f(prog.uLight, 1);
    for (const g of glows) {
      spark(g.at, 0.35 + g.r * 2.2, g.color.map((v) => v * 0.6 + 0.4), 0.18 + night * 0.5);
      halo([g.at[0], 0.02, g.at[2]], 0.6 + g.r * 3, g.color.map((v) => v * 0.6 + 0.4), 0.06 + night * 0.25);
    }

    // it: the body it chose, with a little of its light about it, or (before it chose one) only its light
    const form = body();
    creature.trail.forEach((p, i) => spark(p, 0.12 + (i / creature.trail.length) * 0.16, mood, (i / creature.trail.length) * 0.3));
    halo([creature.pos[0], 0.015, creature.pos[2]], form ? 1.1 : 1.6, mood, look.asleep ? 0.15 : 0.28);
    if (form) {
      gl.uniform1f(prog.uLight, light);
      creature.height = drawBody(form, t, night, mood);
      // where something it built still stands between it and you, it shows through, faint, so it is never lost:
      // drawn again only where it is behind what is already there, with its own back faces left out
      gl.depthFunc(gl.GREATER);
      gl.enable(gl.CULL_FACE);
      drawBody(form, t, night, mood, { ghost: true });
      gl.disable(gl.CULL_FACE);
      gl.depthFunc(gl.LESS);
      gl.uniform1f(prog.uLight, 1);
      // a little of its light about it: soft, and behind it rather than over it, so its body reads (and its eyes)
      spark([creature.pos[0], creature.pos[1] + creature.height * 0.55, creature.pos[2]], creature.height * 1.3 + 0.2, mood, look.asleep ? 0.06 : 0.1);
    } else {
      const bob = reduced ? 0 : Math.sin(t * 1.3) * 0.08;
      const size = look.asleep ? 0.75 : 1;
      creature.height = 0.4;
      spark([creature.pos[0], creature.pos[1] + bob, creature.pos[2]], 1.1 * size, mood, 0.9);
      spark([creature.pos[0], creature.pos[1] + bob, creature.pos[2]], 0.38 * size, [1, 0.97, 0.9], 1);
    }

    ink(light); // its own body's outline

    placeLabels();
    drawMini();
    dirty = false;
    if (shadow) {
      const fresh = !shadow.drawn && casting.length;
      shadow.casters = casting;
      if (fresh) dirty = true; // a frame with its shadows, even when nothing moves
    }
    if (moving || !reduced || dirty) schedule();
  }

  function drawSite(t, light, night, mood, glows) {
    const [x, , z] = site.pos;
    const half = SPAN / 2;
    gl.uniform1f(prog.uLight, 1);
    const pulse = 0.45 + (reduced ? 0 : 0.2 * Math.sin(t * 4));
    // the lot, marked out in its light
    for (const [dx, dz, sx, sz] of [[0, -half, SPAN, 0.025], [0, half, SPAN, 0.025], [-half, 0, 0.025, SPAN], [half, 0, 0.025, SPAN]]) {
      draw(mat.model([x + dx, 0.02, z + dz], 0, 0, [sx, 1, sz]), meshes.flat, tex.white, [...mood.map((v) => v * 0.5 + 0.5), pulse], { additive: true, depthWrite: false });
    }
    halo([x, 0.02, z], 1.8, mood, 0.25);
    gl.uniform1f(prog.uLight, light);
    const now = performance.now();
    const fake = { id: site.id || 'site', condition: 1, ruin: false };
    const placed = placedParts(fake, { parts: site.parts.map((s) => s.p) }, dimsOf);
    placed.forEach((q, i) => {
      const k = reduced ? 1 : clamp((now - site.parts[i].at) / 700, 0, 1);
      const ease = 1 - (1 - k) ** 3;
      const at = [x + q.at[0], q.at[1] - (1 - ease) * 0.35, z + q.at[2]];
      solid(q.p.shape, at, q.size, q.color, { yaw: q.yaw, glow: q.glow ? 0.6 + night * 0.4 : (1 - ease) * 0.8, alpha: 0.35 + 0.65 * ease, model: meshRef(q.p), points: q.p.points });
      if (q.glow) glows.push({ at: [at[0], at[1] + q.size[1] / 2, at[2]], r: Math.max(...q.size), color: q.color });
      if (k < 1) {
        gl.uniform1f(prog.uLight, 1);
        spark([at[0], at[1] + q.size[1], at[2]], 0.5, mood, (1 - k) * 0.8);
        gl.uniform1f(prog.uLight, light);
      }
    });
    // a thread of its light from it to where it is building
    gl.uniform1f(prog.uLight, 1);
    const top = [x, Math.max(0.3, formHeight({ parts: site.parts.map((s) => s.p) })) + 0.05, z];
    const from = [creature.pos[0], creature.pos[1] + (creature.height || 0.4) * 0.6, creature.pos[2]];
    for (let i = 0; i < 14; i++) {
      const k = (i / 14 + (reduced ? 0 : t * 0.6)) % 1;
      spark([lerp(from[0], top[0], k), lerp(from[1], top[1], k) + Math.sin(k * Math.PI) * 0.15, lerp(from[2], top[2], k)], 0.16, mood, 0.55 * Math.sin(k * Math.PI));
    }
    gl.uniform1f(prog.uLight, light);
  }

  function schedule() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
  }

  /** Move the camera and its light toward where they are going; true while anything is still moving. */
  function step(dt) {
    let moving = false;
    if (keys.size && lens === 'eyes') {
      // at eye level: walking pace, A and D to step aside, the arrows left and right to turn, never through what it built
      const speed = (keys.has('Shift') ? 2.6 : 1.1) * dt;
      const fwd = [-Math.sin(walker.yaw), -Math.cos(walker.yaw)];
      const right = [Math.cos(walker.yaw), -Math.sin(walker.yaw)];
      let dx = 0;
      let dz = 0;
      if (keys.has('w') || keys.has('ArrowUp')) (dx += fwd[0]), (dz += fwd[1]);
      if (keys.has('s') || keys.has('ArrowDown')) (dx -= fwd[0]), (dz -= fwd[1]);
      if (keys.has('d')) (dx += right[0]), (dz += right[1]);
      if (keys.has('a')) (dx -= right[0]), (dz -= right[1]);
      if (keys.has('ArrowLeft')) walker.yaw += 1.8 * dt;
      if (keys.has('ArrowRight')) walker.yaw -= 1.8 * dt;
      const len = Math.hypot(dx, dz);
      if (len) stride((dx / len) * speed, (dz / len) * speed);
      walker.goal = null;
      moving = true;
    } else if (walker.goal && lens === 'eyes') {
      // walking to where you clicked, until you get there or something is in the way
      const [gx, gz] = walker.goal;
      const d = Math.hypot(gx - walker.x, gz - walker.z);
      const step = Math.min(d, 1.1 * dt);
      const before = walker.stride;
      if (d > 0.02) stride(((gx - walker.x) / d) * step, ((gz - walker.z) / d) * step);
      if (d <= 0.02 || walker.stride === before) walker.goal = null;
      moving = true;
    } else if (keys.size && lens === 'follow') {
      // following it, the keys only look round it
      if (keys.has('q') || keys.has('a') || keys.has('ArrowLeft')) follow.offset += 1.6 * dt;
      if (keys.has('e') || keys.has('d') || keys.has('ArrowRight')) follow.offset -= 1.6 * dt;
      if (keys.has('w') || keys.has('ArrowUp')) follow.dist = clamp(follow.dist - 1.5 * dt, 0.9, 5);
      if (keys.has('s') || keys.has('ArrowDown')) follow.dist = clamp(follow.dist + 1.5 * dt, 0.9, 5);
      follow.touched = performance.now();
      moving = true;
    } else if (keys.size) {
      const speed = (keys.has('Shift') ? 7 : 3.4) * dt;
      const fwd = [-Math.sin(cam.yaw), -Math.cos(cam.yaw)];
      const right = [Math.cos(cam.yaw), -Math.sin(cam.yaw)];
      let dx = 0;
      let dz = 0;
      if (keys.has('w') || keys.has('ArrowUp')) (dx += fwd[0]), (dz += fwd[1]);
      if (keys.has('s') || keys.has('ArrowDown')) (dx -= fwd[0]), (dz -= fwd[1]);
      if (keys.has('d') || keys.has('ArrowRight')) (dx += right[0]), (dz += right[1]);
      if (keys.has('a') || keys.has('ArrowLeft')) (dx -= right[0]), (dz -= right[1]);
      if (keys.has('q')) cam.yaw += 1.6 * dt;
      if (keys.has('e')) cam.yaw -= 1.6 * dt;
      walk(dx * speed, dz * speed);
      cam.goal = null;
      moving = true;
    }
    if (lens === 'eyes' && (walker.lift > 0 || walker.rise > 0)) {
      // in the air, until you land
      walker.rise -= FALL * dt;
      walker.lift += walker.rise * dt;
      if (walker.lift <= 0) walker.lift = walker.rise = 0;
      moving = true;
    }
    if (cam.goal) {
      const k = reduced ? 1 : 1 - Math.exp(-dt * 4);
      for (let i = 0; i < 3; i++) cam.target[i] = lerp(cam.target[i], cam.goal[i], k);
      if (Math.hypot(...sub(cam.target, cam.goal)) < 0.01) cam.goal = null;
      moving = true;
    }
    const moved = world ? move(dt) : 0;
    if (moved > 0.0005) moving = true;
    if (!reduced && (moved > 0.002 || creature.trail.length)) {
      if (moved > 0.002) creature.trail.push(creature.pos.slice());
      else creature.trail.shift();
      if (creature.trail.length > 18) creature.trail.shift();
    }
    return moving || dirty;
  }

  // ---------- it, moving about its place ----------

  const angleTo = (from, to) => Math.atan2(to[0] - from[0], to[1] - from[1]);
  const turn = (a, b, k) => a + (((((b - a) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * k;
  /**
   * A spot beside a thing, on its side facing `toward`, and the way to face to look at it. With a `seed` (a string
   * everyone watching shares), the side is chosen by it instead, so everyone sees it on the same side.
   */
  function beside(th, toward = [0, 0], close = false, seed = null) {
    // far enough out that all of its body stands clear of the lot, not only its middle (just clear of it, to touch it),
    // but never past the middle of the street: a wide body there would stand in the lot across the way
    const out = Math.min(SPAN / 2 + reach() + (close ? 0.03 : 0.08), PITCH / 2);
    // the sides of its lot, nearest to `toward` (or in the seed's order) first; open ground before a side where
    // something else stands
    const away = (spot, dir) => (seed == null ? Math.hypot(spot[0] - toward[0], spot[1] - toward[1]) : hash(`${seed}|${dir}`));
    const sides = [[0, 1], [0, -1], [1, 0], [-1, 0]]
      .map((dir) => ({ dir, spot: [th.pos[0] + dir[0] * out, th.pos[2] + dir[1] * out] }))
      .sort((a, b) => away(a.spot, a.dir) - away(b.spot, b.dir));
    const { spot } = sides.find((s) => !clearance(...s.spot)) || sides[0];
    return { spot, face: angleTo(spot, [th.pos[0], th.pos[2]]) };
  }

  /**
   * How far out it walks round something (a square, along the streets round it): `edge` from its middle, and its body
   * clear of that, but no further than the middle of the street, where a wide body would stand in the next lot.
   */
  const ring = (edge) => Math.min(edge + reach(), PITCH / 2);

  /** How far its body reaches out from its middle (0 while it is only a light). */
  function reach() {
    const form = body();
    if (!form) return 0;
    return Math.max(...form.parts.map((p) => Math.max(Math.abs(p.x - LOT / 2), Math.abs(p.x + p.w - LOT / 2), Math.abs(p.z - LOT / 2), Math.abs(p.z + p.d - LOT / 2)))) * BODY;
  }

  /**
   * Where it goes, from what it is really doing: beside its building site while it builds, at its card while it is
   * awake for anything else, settled on the card at night. Resting between cycles it wanders from one thing it built to
   * the next and stays a while with each, newest and most-tended first.
   */
  function decide(now) {
    if (site) {
      const lot = { pos: site.pos };
      creature.visiting = null;
      return beside(lot, [site.pos[0] + 0.2, site.pos[2] + 1]);
    }
    if (look.asleep || look.mode === 'night') {
      creature.visiting = null;
      return { spot: [0, 0], face: null, settle: true };
    }
    // (with motion reduced it still goes where its moment put it, at once; with no moment, by what it last built)
    if (look.mode === 'awake' || (reduced && !look.about)) {
      creature.visiting = null;
      const at = reduced && things.find((th) => th.t.id === world.at);
      return at ? beside(at, [0, 0]) : { spot: [0.25, 0.62], face: Math.PI };
    }
    // between cycles: where its moment put it (the same for everyone watching), doing what it chose to do there
    if (look.about) {
      const a = look.about;
      const th = (a.at !== 'card' && things.find((x) => x.t.id === a.at)) || null;
      // the same moment at the same thing: keep going there (a thing it raised or set something down by this moment may
      // only reach the page a moment after the moment does: then it goes on from the card to it)
      if (creature.goal?.about === a.n && (creature.visiting?.t.id ?? null) === (th?.t.id ?? null)) {
        creature.visiting = th;
        return creature.goal;
      }
      creature.visiting = th;
      creature.arrived = 0;
      if (!th) {
        if (a.doing === 'sit') return { spot: [0, 0], face: null, settle: true, about: a.n, doing: a.doing };
        // walking round its card: round its edge, from its front
        const orbit = a.doing === 'circle' && !reduced ? { c: [0, 0], r: ring(0.6), from: Math.atan2(0.62, 0.25), since: Date.parse(a.since) || Date.now() } : null;
        return { spot: [0.25, 0.62], face: Math.PI, about: a.n, doing: a.doing, orbit };
      }
      // the side of it it went to, the same for everyone watching (by the moment, not by where each viewer stands)
      const g = beside(th, [0, 0], a.doing === 'touch', `${th.t.id}|${a.n}`);
      // walking round it: along the streets round its lot, from that side, and as far round as the time since the
      // moment began has taken it, so everyone sees it at the same point
      const orbit =
        a.doing === 'circle' && !reduced
          ? { c: [th.pos[0], th.pos[2]], r: ring(SPAN / 2 + 0.08), from: Math.atan2(g.spot[1] - th.pos[2], g.spot[0] - th.pos[0]), since: Date.parse(a.since) || Date.now() }
          : null;
      return { ...g, about: a.n, doing: a.doing, orbit, sit: a.doing === 'sit' };
    }
    // resting with no moment to go by: it wanders from one thing it built to the next, a new one every WANDER of the
    // clock, picked by the clock, so everyone watching sees it go to the same place at the same time
    const standing = things.filter((th) => !th.t.ruin);
    const slot = Math.floor(Date.now() / WANDER);
    if (!creature.goal || creature.goal.slot !== slot || (creature.visiting && !standing.includes(creature.visiting))) {
      const newest = Math.max(1, ...standing.map((th) => th.t.tended ?? th.t.built ?? 0));
      const choices = [...standing.map((th) => ({ th, w: 1 + (2 * (th.t.tended ?? th.t.built ?? 0)) / newest })), { th: null, w: 0.8 }];
      let r = hash(`wander|${slot}`) * choices.reduce((a, c) => a + c.w, 0);
      const pick = choices.find((c) => (r -= c.w) <= 0) || choices.at(-1);
      creature.visiting = pick.th;
      creature.arrived = 0;
      if (pick.th) return { ...beside(pick.th, [0, 0], false, `${pick.th.t.id}|${slot}`), slot };
      // somewhere round its card, short of the lots round it
      const a = hash(`wander|${slot}|a`) * Math.PI * 2;
      const out = PITCH / 2;
      return { spot: [Math.cos(a) * out, Math.sin(a) * out], face: angleTo([Math.cos(a), Math.sin(a)], [0, 0]), slot };
    }
    return creature.goal;
  }

  /** Which way it faces with nothing to look at: toward the thing it was last at, or out the card's front. */
  function restingFace() {
    const last = things.find((th) => th.t.id === world?.at);
    return last ? angleTo([creature.pos[0], creature.pos[2]], [last.pos[0], last.pos[2]]) : Math.PI;
  }

  /** How high it has to float here to pass over what stands below it. */
  function clearance(x, z) {
    const r = reach(); // all of its body, not only its middle
    let need = 0;
    if (Math.abs(x) < 0.55 + r && Math.abs(z) < 0.45 + r) need = 0.24; // the card
    // (what it only brushes, it does not rise over: its way keeps it off the lots, and a wide body in a narrow street
    // would otherwise leap to the roofs at every sway)
    const edge = SPAN / 2 + r * 0.75;
    for (const th of things) if (Math.abs(x - th.pos[0]) < edge && Math.abs(z - th.pos[2]) < edge) need = Math.max(need, th.top + 0.04);
    return need;
  }

  // ---------- its way round what stands ----------

  /**
   * What it goes round rather than over: everything taller than its card (it floats over its card, and over what lies
   * low). Worked out again when its place, or its body, changes.
   */
  function blocks() {
    const r = reach();
    if (blocked?.v === placeVersion && blocked.r === r) return blocked;
    const single = [];
    const rects = [];
    const bridges = [];
    for (const th of things) {
      const [sw, sd] = normalizeSpan(th.t.span);
      const hx = spanSpan(sw) / 2 + 0.02 + r;
      const hz = spanSpan(sd) / 2 + 0.02 + r;
      if (th.t.bridge) {
        bridges.push({ x: th.pos[0], z: th.pos[2], hx, hz });
        continue;
      }
      if (th.top <= TALL) continue;
      const passable = hasWalkthroughPortal(th.form);
      if (sw === 1 && sd === 1 && !passable) single.push([th.pos[0], th.pos[2]]);
      else rects.push({ x: th.pos[0], z: th.pos[2], hx, hz, passable });
    }
    const water =
      world?.terrain && world.terrain !== 'flat'
        ? (wx, wz) => isWaterTile(Math.round(wx / PITCH + world.card.x), Math.round(wz / PITCH + world.card.y), world)
        : undefined;
    blocked = { v: placeVersion, r, half: 0.47 + r, list: single, rects, bridges, water };
    return blocked;
  }
  const clear = (a, c, b = blocks()) => clearOf(a, c, b);
  const route = (from, to) => routeOf(from, to, blocks(), PITCH / 2);

  /** One step of it moving: toward where it is going, round what stands in the way, turning to where it goes or looks. */
  function move(dt) {
    const now = performance.now();
    const goal = decide(now);
    if (goal !== creature.goal) creature.goal = goal;
    if (goal.orbit) {
      // it goes slowly round what it came to, as far round as the time since its moment began (it catches up, walking)
      const { c, r, from, since } = goal.orbit;
      // (round a square, not a circle: a circle cuts the corners of a lot, or swings out into the lots beside it)
      const a = from + (Math.max(0, Date.now() - since) / 1000) * 0.3;
      const s = r / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      goal.spot = [c[0] + Math.cos(a) * s, c[1] + Math.sin(a) * s];
      goal.face = angleTo(goal.spot, c);
    }
    const [x, , z] = creature.pos;
    const [gx, gz] = goal.spot;
    // its way there, round what stands (worked out again when where it goes, or its place, changes)
    // (and when where it goes has moved on round something since, out of its straight sight)
    const way = creature.way;
    const shifted = way ? Math.hypot(gx - way.to[0], gz - way.to[1]) : 0;
    if (!way || way.v !== placeVersion || (way.goal !== goal && shifted > 0.05) || (!way.points.length && shifted > 0.3 && !clear([x, z], [gx, gz]))) {
      creature.way = { goal, v: placeVersion, to: [gx, gz], points: reduced ? [] : route([x, z], [gx, gz]) };
    } else way.goal = goal;
    const points = creature.way.points;
    while (points.length && Math.hypot(points[0][0] - x, points[0][1] - z) < 0.04) points.shift();
    const [wx, wz] = points[0] || [gx, gz];
    const dw = Math.hypot(wx - x, wz - z);
    // how far it still has to go, all the way, round the turns
    let d = dw;
    for (let i = 0; i < points.length; i++) {
      const [px, pz] = points[i];
      const [qx, qz] = points[i + 1] || [gx, gz];
      d += Math.hypot(qx - px, qz - pz);
    }
    const before = creature.pos.slice();
    const wandering = look.mode !== 'awake' && !site && !goal.settle;
    if (reduced) {
      creature.pos[0] = gx;
      creature.pos[2] = gz;
    } else if (d > 0.002) {
      // where a moment put it, it goes with purpose (across its town in a few seconds, not half a minute); idly
      // wandering, it ambles. Walking round something it keeps up with its own pace round it.
      const pace = !wandering ? 1.3 : goal.about != null ? clamp(d / 2, 0.5, 2) : 0.5;
      const speed = Math.max(pace * clamp(d / 0.5, 0.2, 1), goal.orbit ? 0.4 : 0);
      const k = Math.min(1, (speed * dt) / Math.max(dw, 1e-6));
      creature.pos[0] += (wx - x) * k;
      creature.pos[2] += (wz - z) * k;
    }
    const left = Math.hypot(gx - creature.pos[0], gz - creature.pos[2]);
    if (left < 0.03 && !creature.arrived) {
      creature.arrived = now;
      if (said && !said.until && said.n === goal.about) speak(now);
      if (goal.about != null) onArrive?.(goal.about);
    }
    // float: just off the ground, higher over whatever it passes, resting on the card at night, lower when it sits
    const hover = goal.sit && creature.arrived ? (body() ? 0.02 : 0.3) : body() ? 0.1 : 0.55;
    // (looking ahead no further than where it stops: not past it, into what it came to stand beside)
    const far = points.length ? 0.3 : Math.min(0.3, dw);
    const ahead = dw > 0.01 ? [creature.pos[0] + ((wx - x) / dw) * far, creature.pos[2] + ((wz - z) / dw) * far] : [creature.pos[0], creature.pos[2]];
    const want = goal.settle ? 0.26 : Math.max(clearance(creature.pos[0], creature.pos[2]), clearance(...ahead)) + hover;
    creature.pos[1] = reduced ? want : lerp(creature.pos[1], want, 1 - Math.exp(-dt * 3));
    // facing: where it is going while it goes; once there, what it came to look at. With nothing to look at (sitting
    // on its card, or asleep), toward where it last was: the same for everyone watching, whoever and wherever they are.
    const going = Math.hypot(creature.pos[0] - before[0], creature.pos[2] - before[2]);
    const aim = going > 0.0004 ? angleTo([before[0], before[2]], [creature.pos[0], creature.pos[2]]) : goal.face ?? restingFace();
    creature.heading = reduced ? aim : turn(creature.heading, aim, 1 - Math.exp(-dt * 3));
    const moved = Math.hypot(...sub(before, creature.pos));
    // how fast it goes along the ground, eased, for its step
    creature.speed = lerp(creature.speed || 0, going / Math.max(dt, 0.001), 1 - Math.exp(-dt * 6));
    return moved + (Math.abs(aim - creature.heading) > 0.01 ? 0.001 : 0);
  }

  /** Its words over its head, for a while, from when it gets where it was going. */
  function speak(now) {
    said.until = now + 14000;
    clearTimeout(saidTimer);
    saidTimer = setTimeout(() => {
      dirty = true;
      schedule();
    }, 14100);
    dirty = true;
  }

  /** The body it chose (or the one it is choosing right now, part by part), or null while it is only a light. */
  function body() {
    if (look.bodyLive != null) {
      const parts = partialParts(look.bodyLive);
      const now = performance.now();
      creature.born = parts.map((p, i) => creature.born[i] ?? now);
      return parts.length ? { parts, live: true } : null;
    }
    return look.body?.parts?.length ? look.body : null;
  }

  /**
   * Its body where it is: each part around its middle, turned the way it faces, bobbing a little as it floats. The parts
   * of a creature it gave itself live: its eyes blink now and then, its wings stir (and beat while it goes), and going
   * along it hops a little and rocks from side to side, the way small creatures walk.
   */
  function drawBody(form, t, night, mood, { ghost = false } = {}) {
    const go = reduced ? 0 : clamp((creature.speed || 0) / 0.35, 0, 1);
    const hop = reduced ? 0 : Math.abs(Math.sin(t * 9)) * 0.035 * go;
    const bob = reduced ? 0 : Math.sin(t * 1.3) * 0.03 * (1 - go) + hop;
    const roll = reduced ? 0 : Math.sin(t * 9) * 0.09 * go;
    const blink = !reduced && t % 3.9 < 0.13 ? 0.12 : 1;
    const [cx, cy, cz] = creature.pos;
    const cos = Math.cos(creature.heading);
    const sin = Math.sin(creature.heading);
    const now = performance.now();
    form.parts.forEach((p, i) => {
      let size = [p.w * BODY, p.h * BODY, p.d * BODY];
      const dims = isMesh(p.shape) && dimsOf(meshRef(p));
      if (dims) {
        const fit = Math.min(size[0] / dims[0], size[1] / dims[1], size[2] / dims[2]);
        size = dims.map((v) => v * fit);
      }
      // rocked about its middle at the ground, as it waddles
      const lx = (p.x + p.w / 2 - LOT / 2) * BODY;
      const ly = p.y * BODY;
      const ox = lx * Math.cos(roll) - ly * Math.sin(roll);
      const oy = lx * Math.sin(roll) + ly * Math.cos(roll);
      const oz = (p.z + p.d / 2 - LOT / 2) * BODY;
      const rise = form.live && !reduced ? 1 - (1 - clamp((now - creature.born[i]) / 700, 0, 1)) ** 3 : 1;
      const at = [cx + cos * ox + sin * oz, cy + oy + bob - (1 - rise) * 0.2, cz - sin * ox + cos * oz];
      if (p.role === 'eye' && blink < 1) {
        at[1] += (size[1] * (1 - blink)) / 2;
        size = [size[0], size[1] * blink, size[2]];
      }
      const color = isMesh(p.shape) ? [1, 1, 1] : hex(COLORS[p.color] || COLORS.stone);
      const glow = p.glow ? 0.6 + night * 0.4 : form.live ? (1 - rise) * 0.8 : 0;
      const yaw = creature.heading - ((p.turn || 0) * Math.PI) / 180;
      const side = lx < 0 ? -1 : 1;
      const flap = p.role === 'wing' && !reduced ? side * (Math.sin(t * (go ? 16 : 1.7) + i) * (go ? 0.35 : 0.06)) : 0;
      const tilt = roll + flap;
      if (ghost) solid(p.shape, at, size, mood, { yaw, tilt, glow: 0.8, alpha: 0.32 * rise, model: meshRef(p), points: p.points });
      else solid(p.shape, at, size, look.asleep ? color.map((v) => v * 0.7) : color, { yaw, tilt, glow, alpha: 0.35 + 0.65 * rise, model: meshRef(p), points: p.points });
    });
    return formHeight(form) * LOT * BODY;
  }

  /** Where the eye is and what it looks at, for the lens in use. */
  function see(dt) {
    if (lens === 'eyes') {
      const bob = reduced ? 0 : Math.sin(walker.stride * 9) * 0.006;
      const e = [walker.x, EYE + (walker.lift ? 0 : bob) + walker.lift, walker.z];
      const c = Math.cos(walker.pitch);
      return { eye: e, aim: [e[0] - Math.sin(walker.yaw) * c, e[1] + Math.sin(walker.pitch), e[2] - Math.cos(walker.yaw) * c] };
    }
    if (lens === 'follow') {
      // behind it, a little above: easing round as it turns, and back behind it a while after you look away
      if (performance.now() - follow.touched > 4000) follow.offset *= Math.exp(-dt * 0.6);
      const k = reduced ? 1 : 1 - Math.exp(-dt * 1.4);
      follow.yaw = turn(follow.yaw, creature.heading + Math.PI + follow.offset, k);
      const c = [creature.pos[0], Math.max(0.12, creature.pos[1] + (creature.height || 0.3) * 0.5), creature.pos[2]];
      const { dist: d, pitch: p } = follow;
      return { eye: [c[0] + d * Math.cos(p) * Math.sin(follow.yaw), c[1] + d * Math.sin(p), c[2] + d * Math.cos(p) * Math.cos(follow.yaw)], aim: c };
    }
    return {
      eye: [cam.target[0] + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw), cam.target[1] + cam.dist * Math.sin(cam.pitch), cam.target[2] + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)],
      aim: cam.target,
    };
  }

  /** Where on the ground a point on the screen (-1..1 each way) falls, at eye level, if it is near enough to walk to. */
  function groundAt(px, py) {
    const f = norm(sub(aim, eye));
    const r = norm(cross(f, [0, 1, 0]));
    const u = cross(r, f);
    const k = Math.tan(LENS.eyes.fov / 2);
    const aspect = canvas.width / canvas.height;
    const dir = [0, 1, 2].map((i) => f[i] + r[i] * px * k * aspect + u[i] * py * k);
    if (dir[1] >= -0.01) return null;
    const t = -eye[1] / dir[1];
    if (t * Math.hypot(dir[0], dir[2]) > 8) return null;
    return [eye[0] + dir[0] * t, eye[2] + dir[2] * t];
  }

  /** Whether a visitor can stand here: not inside what it built, its card, or a tree. */
  function free(x, z) {
    const b = bounds();
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) return false;
    if (Math.abs(x) < 0.62 && Math.abs(z) < 0.52) return false; // the card
    for (const th of things) if (Math.abs(x - th.pos[0]) < SPAN / 2 + 0.06 && Math.abs(z - th.pos[2]) < SPAN / 2 + 0.06 && (th.form || !th.t.ruin)) return false;
    for (const sc of town) for (const q of sc.placed) if (Math.hypot(x - sc.pos[0] - q.at[0], z - sc.pos[2] - q.at[2]) < 0.07) return false;
    return true;
  }
  /** The nearest place a visitor can stand to (x, z). */
  function open(x, z) {
    if (free(x, z)) return [x, z];
    for (let r = 0.1; r < 3; r += 0.1) for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) if (free(x + Math.cos(a) * r, z + Math.sin(a) * r)) return [x + Math.cos(a) * r, z + Math.sin(a) * r];
    return [x, z];
  }
  /** A step at eye level, sliding along whatever is in the way. */
  function stride(dx, dz) {
    if (free(walker.x + dx, walker.z + dz)) (walker.x += dx), (walker.z += dz);
    else if (free(walker.x + dx, walker.z)) walker.x += dx;
    else if (free(walker.x, walker.z + dz)) walker.z += dz;
    else return;
    walker.stride += Math.hypot(dx, dz);
  }

  /** See its place another way. From above you look down where you were; at eye level you stand where you looked. */
  function setLens(next) {
    if (!LENSES.includes(next) || next === lens) return;
    if (next === 'eyes') {
      const from = lens === 'follow' ? see(0) : { eye: [cam.target[0] + Math.sin(cam.yaw) * 1.6, 0, cam.target[2] + Math.cos(cam.yaw) * 1.6], aim: cam.target };
      [walker.x, walker.z] = open(from.eye[0], from.eye[2]);
      walker.yaw = Math.atan2(walker.x - from.aim[0], walker.z - from.aim[2]);
      walker.pitch = 0;
      walker.lift = walker.rise = 0;
    } else if (next === 'architect') {
      const focusTh = selected || things.at(-1);
      if (focusTh) {
        const [sw, sd] = normalizeSpan(focusTh.t.span);
        const spanRadius = Math.max(spanSpan(sw), spanSpan(sd));
        cam.target = [focusTh.pos[0], (focusTh.pos[1] || 0) + Math.max(0.35, focusTh.top * 0.45), focusTh.pos[2]];
        cam.goal = null;
        cam.yaw = 0.785;
        cam.pitch = 0.44;
        cam.dist = clamp(1.8 + spanRadius * 1.45 + focusTh.top * 1.25, 2.4, 14);
      } else {
        cam.pitch = 0.44;
        cam.dist = 5.5;
      }
    } else if (next === 'follow') {
      follow.yaw = creature.heading + Math.PI;
      follow.offset = 0;
    } else if (lens === 'eyes') {
      cam.goal = [walker.x - Math.sin(walker.yaw) * 1.2, 0.4, walker.z - Math.cos(walker.yaw) * 1.2];
      cam.yaw = walker.yaw;
    } else if (lens === 'follow') {
      cam.goal = [creature.pos[0], 0.4, creature.pos[2]];
      cam.yaw = follow.yaw;
    }
    if (lens === 'eyes' && looking()) document.exitPointerLock();
    lens = next;
    keys.clear();
    host.dataset.lens = lens;
    for (const b of lensBar.children) b.setAttribute('aria-pressed', String(b.dataset.lens === lens));
    onLens?.(lens);
    dirty = true;
    schedule();
  }

  function walk(dx, dz) {
    const b = bounds();
    cam.target[0] = clamp(cam.target[0] + dx, b.x0, b.x1);
    cam.target[2] = clamp(cam.target[2] + dz, b.z0, b.z1);
  }

  // ---------- the minimap: its whole place from above ----------

  function drawMini() {
    const W = world.w;
    const H = world.h;
    const cell = host.clientWidth < 560 ? 6 : 10;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (mini.width !== (W + 2) * cell * dpr || mini.style.width !== `${(W + 2) * cell}px`) {
      mini.width = (W + 2) * cell * dpr;
      mini.height = (H + 2) * cell * dpr;
      mini.style.width = `${(W + 2) * cell}px`;
      mini.style.height = `${(H + 2) * cell}px`;
    }
    const g = mini.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, cell * dpr, cell * dpr);
    g.clearRect(-cell, -cell, (W + 2) * cell, (H + 2) * cell);
    g.fillStyle = 'rgba(200, 220, 235, 0.22)';
    for (let x = 0; x <= W; x++) for (let y = 0; y <= H; y++) g.fillRect(x * cell - 0.5, y * cell - 0.5, 1, 1);
    // the land it has, as in the world
    g.fillStyle = 'rgba(96, 120, 100, 0.22)';
    for (const p of [world.card, ...world.things]) g.fillRect((p.x - 1) * cell, (p.y - 1) * cell, cell * 3, cell * 3);
    for (const th of things) {
      const t = th.t;
      // a borrowed model has no colour of its own to show here
      const own = th.form?.parts.filter((p) => !isMesh(p.shape)) || [];
      const main = own.length ? COLORS[own.reduce((a, p) => (p.w * p.d * p.h > a.w * a.d * a.h ? p : a)).color] : th.form ? '#b9a98c' : PAPER;
      g.globalAlpha = t.ruin ? 0.5 : 0.6 + 0.4 * t.condition;
      g.fillStyle = t.ruin ? '#6b6763' : main;
      g.fillRect(t.x * cell + 1, t.y * cell + 1, cell - 2, cell - 2);
      if (th === selected) {
        g.globalAlpha = 1;
        g.strokeStyle = '#8fd8cc';
        g.lineWidth = 1.5;
        g.strokeRect(t.x * cell + 0.5, t.y * cell + 0.5, cell - 1, cell - 1);
      }
    }
    g.globalAlpha = 1;
    g.fillStyle = '#7f9cdc';
    g.fillRect(world.card.x * cell + 1, world.card.y * cell + 2.5, cell - 2, cell - 5);
    if (site) {
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.setLineDash([2, 2]);
      g.strokeRect(site.x * cell + 0.5, site.y * cell + 0.5, cell - 1, cell - 1);
      g.setLineDash([]);
    }
    // its light
    const mood = moodRGB(look.mood);
    const lx = (creature.pos[0] / PITCH + world.card.x + 0.5) * cell;
    const ly = (creature.pos[2] / PITCH + world.card.y + 0.5) * cell;
    g.fillStyle = `rgba(${mood.join(',')}, 0.95)`;
    g.beginPath();
    g.arc(lx, ly, 2.6, 0, Math.PI * 2);
    g.fill();
    // you, and which way you are looking
    const you = lens === 'above' ? cam.target : eye;
    const yx = (you[0] / PITCH + world.card.x + 0.5) * cell;
    const yy = (you[2] / PITCH + world.card.y + 0.5) * cell;
    const a = Math.atan2(aim[2] - eye[2], aim[0] - eye[0]);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.beginPath();
    g.moveTo(yx, yy);
    g.arc(yx, yy, cell * 3, a - 0.5, a + 0.5);
    g.closePath();
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(yx, yy, 2, 0, Math.PI * 2);
    g.fill();
  }

  mini.addEventListener('click', (e) => {
    if (!world) return;
    const r = mini.getBoundingClientRect();
    const cell = r.width / (world.w + 2);
    const x = ((e.clientX - r.left) / cell - 1 - 0.5 - world.card.x) * PITCH;
    const z = ((e.clientY - r.top) / cell - 1 - 0.5 - world.card.y) * PITCH;
    const b = bounds();
    if (lens === 'eyes') [walker.x, walker.z] = open(clamp(x, b.x0, b.x1), clamp(z, b.z0, b.z1));
    else if (lens === 'follow') setLens('above');
    if (lens === 'above') cam.goal = [clamp(x, b.x0, b.x1), 0.4, clamp(z, b.z0, b.z1)];
    dirty = true;
    schedule();
  });

  // ---------- names, floating over the things ----------

  function placeLabels() {
    const vp = mat.mul(proj, view);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    {
      const [x, y, z, depth] = mat.apply(vp, [creature.pos[0], creature.pos[1] + (creature.height || 0.4) + 0.12, creature.pos[2]]);
      const show = Boolean(look.name) && depth > 0 && z < 1 && Math.abs(x) < 1.1 && Math.abs(y) < 1.1;
      selfLabel.hidden = !show;
      if (show) {
        selfLabel.textContent = look.name;
        selfLabel.style.transform = `translate(${((x + 1) / 2) * w}px, ${((1 - y) / 2) * h}px) translate(-50%, -100%)`;
      }
      if (neighbor) {
        const [nx, ny, nz, nd] = mat.apply(vp, [neighbor.at[0], 1.1, neighbor.at[2]]);
        const seen = nd > 0 && nz < 1 && Math.abs(nx) < 1.05 && Math.abs(ny) < 1.05;
        neighborLabel.hidden = !seen;
        if (seen) {
          neighborLabel.textContent = `${neighbor.name}${look.palHolds ? ' · has the card now' : ''}${neighbor.page ? ' ↗' : ''}`;
          neighborLabel.style.transform = `translate(${((nx + 1) / 2) * w}px, ${((1 - ny) / 2) * h}px) translate(-50%, -100%)`;
        }
      }
      const speaking = Boolean(said?.until) && performance.now() < said.until && look.about?.n === said.n && depth > 0 && z < 1 && Math.abs(x) < 1.1 && Math.abs(y) < 1.1;
      sayLabel.hidden = !speaking;
      if (speaking) {
        sayLabel.textContent = `“${said.text}”`;
        sayLabel.style.transform = `translate(${((x + 1) / 2) * w}px, ${((1 - y) / 2) * h}px) translate(-50%, calc(-100% - ${look.name ? 22 : 0}px))`;
      }
    }
    for (const th of [...things, ...(site ? [site] : [])]) {
      const hidden = th !== site && site && site.id === th.t.id;
      const top = th === site ? Math.max(0.98, formHeight({ parts: site.parts.map((s) => s.p) }) + 0.18) : th.top + 0.18;
      const [x, y, z, depth] = mat.apply(vp, [th.pos[0], top, th.pos[2]]);
      const show = !hidden && depth > 0 && z < 1 && Math.abs(x) < 1.1 && Math.abs(y) < 1.1;
      th.label.hidden = !show;
      if (!show) continue;
      th.label.style.transform = `translate(${((x + 1) / 2) * w}px, ${((1 - y) / 2) * h}px) translate(-50%, -100%)`;
      th.label.style.opacity = String(lens === 'above' ? clamp(1.6 - depth / (cam.dist * 2.2), 0.25, 1) : clamp(1.4 - depth / 7, 0, 1));
      th.label.classList.toggle('selected', th === selected);
    }
    // its quarters' names, on the ground over each, from above only (nearer in, you are in one)
    for (const q of quarterLabels) {
      const [x, y, z, depth] = mat.apply(vp, [q.pos[0], 0.05, q.pos[2] + PITCH * 0.55]);
      const show = lens === 'above' && depth > 0 && z < 1 && Math.abs(x) < 1.05 && Math.abs(y) < 1.05;
      q.el.hidden = !show;
      if (show) q.el.style.transform = `translate(${((x + 1) / 2) * w}px, ${((1 - y) / 2) * h}px) translate(-50%, 0)`;
    }
  }

  function label(text, cls = '') {
    const el = document.createElement('div');
    el.className = `walk-label ${cls}`;
    el.textContent = text;
    labels.append(el);
    return el;
  }

  // ---------- input ----------

  let drag = null;
  const pointers = new Map();
  // At eye level the mouse is held, as in a first-person game, where the browser lets it be (not in every frame, or on touch).
  let canHold = Boolean(canvas.requestPointerLock) && matchMedia('(pointer: fine)').matches;
  const looking = () => document.pointerLockElement === canvas;
  const showHold = () => {
    host.dataset.hold = looking() ? 'held' : canHold ? 'free' : 'none';
    hint.textContent = looking()
      ? 'W A S D to move · Shift to run · Space to jump · click to read a sign · Esc to let go'
      : canHold
        ? 'Click to look around'
        : 'Drag to look · tap the ground to walk there';
  };
  showHold();
  const onHold = () => {
    if (looking()) refused = 0;
    keys.clear();
    showHold();
    dirty = true;
    schedule();
  };
  // Chrome refuses a hold asked for again too soon after Esc; only a second refusal in a row means it never will here.
  let refused = 0;
  const onHoldRefused = () => {
    if (++refused > 1) canHold = false;
    showHold();
  };
  document.addEventListener('pointerlockchange', onHold);
  document.addEventListener('pointerlockerror', onHoldRefused);
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    if (lens === 'eyes' && e.pointerType === 'mouse' && canHold && !looking()) {
      if (e.button === 0) {
        e.preventDefault();
        // a promise in newer browsers, nothing in older ones; a refusal is counted from pointerlockerror, which both send
        Promise.resolve(canvas.requestPointerLock()).catch(() => {});
      }
      return;
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, moved: 0, pan: e.button === 2 || e.shiftKey, pinch: pointers.size === 2 ? pinchDist() : 0 };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (looking() && lens === 'eyes') {
      walker.yaw -= e.movementX * LOOK;
      walker.pitch = clamp(walker.pitch - e.movementY * LOOK, -TILT, TILT);
      if (drag) drag.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      dirty = true;
      schedule();
      return;
    }
    if (!drag || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const d = pinchDist();
      if (drag.pinch && lens === 'follow') follow.dist = clamp((follow.dist * drag.pinch) / d, 0.9, 5);
      else if (drag.pinch && lens === 'above') cam.dist = clamp((cam.dist * drag.pinch) / d, 3, 32);
      drag.pinch = d;
      drag.moved += 10;
    } else {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.pan) {
        const s = cam.dist / canvas.clientHeight;
        walk(-(dx * Math.cos(cam.yaw) + dy * Math.sin(cam.yaw)) * s * 1.2, (dx * Math.sin(cam.yaw) - dy * Math.cos(cam.yaw)) * s * 1.2);
      } else if (lens === 'eyes') {
        // the view turns the way you drag, as a first-person game turns the way the mouse goes
        walker.yaw -= dx * 0.005;
        walker.pitch = clamp(walker.pitch - dy * 0.004, -TILT, TILT);
      } else if (lens === 'follow') {
        follow.offset -= dx * 0.008;
        follow.pitch = clamp(follow.pitch + dy * 0.005, 0.05, 1.2);
        follow.touched = performance.now();
      } else {
        cam.yaw -= dx * 0.008;
        cam.pitch = clamp(cam.pitch + dy * 0.006, 0.12, 1.35);
      }
      cam.goal = null;
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    dirty = true;
    schedule();
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (drag && drag.moved < 6 && pointers.size === 0) pick(e);
    if (!pointers.size) drag = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (lens === 'eyes') return; // at eye level the wheel is the page's
      e.preventDefault();
      if (lens === 'follow') follow.dist = clamp(follow.dist * Math.exp(e.deltaY * 0.0012), 0.9, 5);
      else cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 3, 32);
      dirty = true;
      schedule();
    },
    { passive: false },
  );
  canvas.addEventListener('keydown', (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === ' ' && lens === 'eyes') {
      e.preventDefault();
      if (!walker.lift && !reduced) walker.rise = JUMP;
      schedule();
    } else if (['w', 'a', 's', 'd', 'q', 'e', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift'].includes(k)) {
      e.preventDefault();
      if (!e.repeat && !keys.has(k)) {
        // A tap is a step; holding the key keeps walking.
        keys.add(k);
        step(0.12);
        dirty = true;
      }
      keys.add(k);
      schedule();
    } else if (k === 'Escape') {
      choose(null);
    } else if (k === 'Tab' && things.length) {
      // Tab walks from one thing to the next.
      e.preventDefault();
      const i = things.indexOf(selected);
      choose(things[(i + (e.shiftKey ? things.length - 1 : 1)) % things.length].t.id, { fly: true });
    }
  });
  canvas.addEventListener('keyup', (e) => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  canvas.addEventListener('blur', () => keys.clear());
  const onVisible = () => !document.hidden && schedule();
  document.addEventListener('visibilitychange', onVisible);

  function pinchDist() {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  }

  /** What is under the pointer: the nearest thing whose standing box, as seen on screen, holds it. */
  function pick(e) {
    if (!view) return;
    const r = canvas.getBoundingClientRect();
    const held = looking();
    const px = held ? 0 : ((e.clientX - r.left) / r.width) * 2 - 1;
    const py = held ? 0 : 1 - ((e.clientY - r.top) / r.height) * 2;
    const vp = mat.mul(proj, view);
    let best = null;
    for (const th of things) {
      const half = th.form ? SPAN / 2 : 0.45;
      const top = th.form ? Math.max(th.top, 0.2) : 0.85;
      let [x0, y0, x1, y1, d] = [Infinity, Infinity, -Infinity, -Infinity, Infinity];
      for (const dx of [-half, half]) {
        for (const dz of th.form ? [-half, half] : [0]) {
          for (const y of [0, top]) {
            const [x, yy, , w] = mat.apply(vp, [th.pos[0] + dx, y, th.pos[2] + dz]);
            if (w <= 0) continue;
            [x0, x1, y0, y1, d] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, yy), Math.max(y1, yy), Math.min(d, w)];
          }
        }
      }
      if (d < Infinity && px > x0 && px < x1 && py > y0 - 0.02 && py < y1 + 0.02 && (!best || d < best.d)) best = { th, d };
    }
    // something it set down beside a thing: small enough that a click on it means it, so it comes before the thing it
    // stands by (whose box, seen on screen, takes in the ground round it); found a little generously
    let item = null;
    for (const th of things) {
      for (const q of th.around || []) {
        const r = Math.max(q.size[0], q.size[2]) / 2;
        let [x0, y0, x1, y1, d] = [Infinity, Infinity, -Infinity, -Infinity, Infinity];
        for (const [dx, dz] of [[-r, 0], [r, 0], [0, -r], [0, r]]) {
          for (const y of [0, q.size[1]]) {
            const [x, yy, , w] = mat.apply(vp, [th.pos[0] + q.at[0] + dx, y, th.pos[2] + q.at[2] + dz]);
            if (w <= 0) continue;
            [x0, x1, y0, y1, d] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, yy), Math.max(y1, yy), Math.min(d, w)];
          }
        }
        if (d < Infinity && px > x0 - 0.015 && px < x1 + 0.015 && py > y0 - 0.015 && py < y1 + 0.015 && (!item || d < item.d)) item = { th, d, slot: q.slot };
      }
    }
    if (item) {
      choose(item.th.t.id, { item: item.slot });
      return;
    }
    // at eye level, a click (or a tap) on open ground walks you there
    const ground = !best && lens === 'eyes' && !held && groundAt(px, py);
    if (ground) {
      walker.goal = open(...ground);
      schedule();
      return;
    }
    choose(best?.th.t.id ?? null);
  }

  function choose(id, { fly = false, item = null } = {}) {
    selected = things.find((th) => th.t.id === id) || null;
    if (selected && fly && lens === 'eyes') {
      // at eye level, you walk up to its sign
      [walker.x, walker.z] = open(selected.pos[0] + SPAN * 0.3, selected.pos[2] + SPAN * 0.5 + 0.75);
      walker.yaw = Math.atan2(walker.x - selected.pos[0], walker.z - selected.pos[2]);
      walker.pitch = 0.08;
    } else if (selected && fly) cam.goal = [selected.pos[0], 0.4, selected.pos[2]];
    dirty = true;
    schedule();
    onSelect?.(selected?.t.id ?? null, selected ? item : null);
  }

  // ---------- what it shows ----------

  async function show(next, nextLook = {}) {
    const first = !world;
    const changed =
      !world ||
      next.w !== world.w ||
      next.h !== world.h ||
      next.terrain !== world.terrain ||
      next.riverOffset !== world.riverOffset ||
      JSON.stringify(next.things) !== JSON.stringify(world.things) ||
      JSON.stringify(next.quarters) !== JSON.stringify(world.quarters);
    world = next;
    look = { ...look, ...nextLook };
    if (changed) {
      if (tex.ground) gl.deleteTexture(tex.ground);
      tex.ground = texture(groundTexture(world, MARGIN));
      if (valley?.ground?.buf) gl.deleteBuffer(valley.ground.buf);
      if (valley?.water?.buf) gl.deleteBuffer(valley.water.buf);
      valley = buildValleyMeshes(gl, world, MARGIN);
      town = townScenery(world);
      street = streetScenery(world, dimsOf);
      for (const q of quarterLabels) q.el.remove();
      quarterLabels = quarterMiddles(world).map((q) => {
        const el = label(q.name, 'quarter');
        el.title = q.about;
        return { ...q, el };
      });
      const keep = new Map(things.map((th) => [th.t.id, th]));
      const fresh = [];
      for (const t of world.things) {
        const old = keep.get(t.id);
        const same = old && old.t.sprite === t.sprite && old.t.ruin === t.ruin;
        const th = same ? Object.assign(old, { t }) : { t, pos: toWorld(t), tex: null, signTex: null, label: old?.label || label(t.name) };
        th.pos = toWorld(t);
        th.form = t.form?.parts?.length ? t.form : null;
        th.placed = th.form ? placedParts(t, th.form, dimsOf) : [];
        th.around = placedAround(t, dimsOf);
        th.top = th.form ? (t.ruin ? 0.35 : formHeight(th.form)) : 0.85;
        th.label.textContent = t.name;
        th.label.classList.toggle('ruin', Boolean(t.ruin));
        if (!same) {
          if (old?.tex) gl.deleteTexture(old.tex);
          if (old?.signTex && old.signTex !== old.tex) gl.deleteTexture(old.signTex);
          th.tex = texture(await thingTexture(t.sprite ? asset(t.sprite) : null, null, t.ruin));
          th.signTex = t.sprite ? th.tex : null;
        }
        keep.delete(t.id);
        fresh.push(th);
      }
      for (const gone of keep.values()) {
        gone.label.remove();
        if (gone.tex) gl.deleteTexture(gone.tex);
      }
      things = fresh;
      placeVersion++;
      if (selected) selected = things.find((th) => th.t.id === selected.t.id) || null;
    }
    if (first) {
      // it starts where it is now, as everyone else watching sees it (a newcomer doesn't watch it walk there)
      const goal = things.length ? decide(performance.now()) : null;
      creature.goal = goal;
      const start = goal?.spot || [0.25, 0.62];
      creature.pos = [start[0], 0.6, start[1]];
      creature.heading = goal?.face ?? restingFace();
      const xs = world.things.map((t) => Math.abs(t.x - world.card.x));
      const zs = world.things.map((t) => Math.abs(t.y - world.card.y));
      cam.dist = clamp(6 + Math.max(0, ...xs, ...zs) * PITCH * 2.2, 8, 22);
    }
    dirty = true;
    schedule();
  }

  /**
   * While it builds: the site where the thing will stand, its drawing arriving as it writes it, then its parts rising
   * one by one as it writes those. `b.id` is set when it is reshaping something already there.
   */
  let siteTimer = 0;
  function building(b, svgText, formText) {
    if (!b) {
      if (site) {
        site.label.remove();
        if (site.tex) gl.deleteTexture(site.tex);
        site = null;
        dirty = true;
        schedule();
      }
      return;
    }
    if (!site || site.x !== b.x || site.y !== b.y) {
      if (site) building(null);
      site = { x: b.x, y: b.y, id: b.id || null, pos: toWorld(b), tex: null, label: label(b.name, 'site'), svg: null, parts: [] };
    }
    site.label.textContent = b.name;
    const parts = partialParts(formText);
    const now = performance.now();
    site.parts = parts.map((p, i) => ({ p, at: site.parts[i]?.at ?? now }));
    const old = site.id && things.find((th) => th.t.id === site.id);
    if (svgText !== site.svg && !siteTimer) {
      // Redraw the arriving drawing a few times a second, not on every token.
      siteTimer = setTimeout(async () => {
        siteTimer = 0;
        if (!site) return;
        site.svg = svgText;
        const prev = site.tex;
        // reshaping something without drawing it again: its old drawing stays on its sign
        site.tex = svgText || !old?.t.sprite ? texture(await thingTexture(null, svgText || '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>', false)) : texture(await thingTexture(asset(old.t.sprite), null, false));
        if (prev) gl.deleteTexture(prev);
        dirty = true;
        schedule();
      }, 160);
    }
    dirty = true;
    schedule();
  }

  function destroy() {
    cancelAnimationFrame(raf);
    clearTimeout(saidTimer);
    clearTimeout(siteTimer);
    ro.disconnect();
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('pointerlockchange', onHold);
    document.removeEventListener('pointerlockerror', onHoldRefused);
    if (looking()) document.exitPointerLock();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
    labels.remove();
    mini.remove();
  }

  return {
    show,
    building,
    /**
     * The pal it shares the card with, as that pal shows its place: drawn past the east edge of this town, a few
     * streets away, faint. Null takes it away.
     */
    neighbor(n) {
      if (neighbor?.tex) gl.deleteTexture(neighbor.tex);
      neighbor = null;
      if (n?.world?.things && world) {
        const nw = n.world;
        const east = Math.max(world.card.x, ...world.things.map((t) => t.x)) - world.card.x;
        // its nearest lot two empty streets past the east edge of this town
        const ox = (east + 4 - Math.min(0, ...nw.things.map((t) => t.x - nw.card.x))) * PITCH;
        const pos = (p) => [ox + (p.x - nw.card.x) * PITCH, 0, (p.y - nw.card.y) * PITCH];
        const margin = 2;
        const gw = nw.w + margin * 2;
        const gh = nw.h + margin * 2;
        neighbor = {
          name: n.name || 'its neighbour',
          page: n.page || null,
          at: pos(nw.card),
          tex: texture(groundTexture(nw, margin)),
          groundAt: [ox + (gw / 2 - nw.card.x - margin - 0.5) * PITCH, -0.01, (gh / 2 - nw.card.y - margin - 0.5) * PITCH],
          groundSize: [gw * PITCH, 1, gh * PITCH],
          things: nw.things.filter((t) => t.form?.parts?.length && !t.ruin).map((t) => ({ pos: pos(t), placed: placedParts(t, t.form, dimsOf) })),
        };
        if (n.page) neighborLabel.href = n.page;
        else neighborLabel.removeAttribute('href');
      }
      neighborLabel.hidden = !neighbor;
      dirty = true;
      schedule();
    },
    /** From above or angled across its streets toward the horizon (for a still of it): its card and all it built. */
    frame: ({ horizon = false } = {}) => {
      const xs = [0, ...things.map((th) => th.pos[0])];
      const zs = [0, ...things.map((th) => th.pos[2])];
      const half = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2;
      const maxTop = Math.max(0.4, ...things.map((th) => th.top || 0));
      if (horizon) {
        cam.pitch = 0.28;
        cam.yaw = neighbor ? -0.88 : 0.6;
        cam.target = [(Math.max(...xs) + Math.min(...xs)) / 2, clamp(maxTop * 0.32, 0.4, 2.2), (Math.max(...zs) + Math.min(...zs)) / 2];
        cam.goal = null;
        cam.dist = clamp(5.5 + half * 1.85 + maxTop * 0.65, 8, 22);
      } else {
        cam.target = [(Math.max(...xs) + Math.min(...xs)) / 2, 0.4, (Math.max(...zs) + Math.min(...zs)) / 2];
        cam.goal = null;
        cam.dist = clamp(6 + half * 2.6, 8, 26);
      }
      dirty = true;
      schedule();
    },
    /** Once its place is drawn in full: every borrowed model in, and the camera still (for a still of it, server/sight.js). */
    ready: () =>
      new Promise((done) => {
        const check = () => (world && names !== 'loading' && ![...models.values()].includes('loading') && !cam.goal ? requestAnimationFrame(() => requestAnimationFrame(done)) : setTimeout(check, 200));
        check();
      }),
    /** The moment its body is at now, where that moment put it (null while it is still on its way, or has none). */
    arrived: () => (creature.goal?.about != null && creature.arrived ? creature.goal.about : null),
    /** What it is doing now, its body, its name: it goes where that takes it. */
    setLook(next) {
      if (next.bodyLive == null) creature.born = [];
      const a = next.about;
      // its words as it says them (not, to someone who only just came, what it said minutes ago)
      if (a && a.n !== look.about?.n) said = a.say && (look.about || Date.now() - Date.parse(a.since) < 90000) ? { text: a.say, n: a.n, until: 0 } : null;
      look = { ...look, ...next };
      dirty = true;
      schedule();
    },
    select: (id) => {
      selected = things.find((th) => th.t.id === id) || null;
      dirty = true;
      schedule();
    },
    focus: (id) => choose(id, { fly: true }),
    /** Frame a specific structure (or latest landmark) from a canonical posed 3D architectural angle (`iso_ne`, `iso_sw`, `front`, `above_close`, `above`). */
    inspect: (id = null, angle = 'iso_ne') => {
      const th = (id && things.find((x) => x.t.id === id)) || selected || things.at(-1);
      if (angle === 'above' && !id) {
        setLens('above');
        return;
      }
      setLens('architect');
      const presets = {
        iso_ne: { yaw: 0.785, pitch: 0.46, scale: 1.0 },
        iso_sw: { yaw: 3.927, pitch: 0.46, scale: 1.0 },
        front: { yaw: 0.0, pitch: 0.22, scale: 0.92 },
        above_close: { yaw: 0.6, pitch: 1.18, scale: 1.2 },
        above: { yaw: 0.6, pitch: 0.52, scale: 1.6 },
        horizon: { yaw: neighbor ? -0.88 : 0.6, pitch: 0.28, scale: 1.45 },
      };
      const p = presets[angle] || presets.iso_ne;
      if (th) {
        selected = th;
        const [sw, sd] = normalizeSpan(th.t.span);
        const spanRadius = Math.max(spanSpan(sw), spanSpan(sd));
        cam.target = [th.pos[0], (th.pos[1] || 0) + Math.max(0.32, th.top * 0.45), th.pos[2]];
        cam.goal = null;
        cam.yaw = p.yaw;
        cam.pitch = p.pitch;
        cam.dist = clamp((1.75 + spanRadius * 1.45 + th.top * 1.25) * p.scale, 2.2, 18);
      } else {
        cam.yaw = p.yaw;
        cam.pitch = p.pitch;
      }
      dirty = true;
      schedule();
    },
    /** See its place from above, architect close-up, following it, or at eye level (LENSES). */
    lens: (l) => setLens(l),
    destroy,
  };
}
