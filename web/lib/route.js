// Its way round what stands in its place: along streets, across bridges over water, and through open archways.
// Plain zero-dependency functions shared by browser WebGL and Node tests.

/**
 * @typedef {{ half: number, list: [number, number][], rects?: { x: number, z: number, hx: number, hz: number, passable?: boolean }[], water?: (x: number, z: number) => boolean, bridges?: { x: number, z: number, hx: number, hz: number }[] }} Blocks
 */

const insideSquare = (p, [x, z], half) => Math.abs(p[0] - x) < half && Math.abs(p[1] - z) < half;
const insideRect = (p, r) => Math.abs(p[0] - r.x) < r.hx && Math.abs(p[1] - r.z) < r.hz;

function isBlockedPoint(p, b, ignoreList, ignoreRects) {
  if (ignoreList.some((q) => insideSquare(p, q, b.half))) return true;
  if (ignoreRects.some((r) => !r.passable && insideRect(p, r))) return true;
  if (typeof b.water === 'function' && b.water(p[0], p[1])) {
    const onBridge = (b.bridges || []).some((br) => insideRect(p, br));
    if (!onBridge) return true;
  }
  return false;
}

/** Whether it can go straight from `a` to `c` without passing through buildings or unbridged water. */
export function clear(a, c, b) {
  const list = (b.list || []).filter((q) => !insideSquare(a, q, b.half) && !insideSquare(c, q, b.half));
  const rects = (b.rects || []).filter((r) => !r.passable && !insideRect(a, r) && !insideRect(c, r));
  const hasWater = typeof b.water === 'function';
  if (!list.length && !rects.length && !hasWater) return true;
  const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 0.05));
  for (let i = 1; i < n; i++) {
    const p = [a[0] + ((c[0] - a[0]) * i) / n, a[1] + ((c[1] - a[1]) * i) / n];
    if (isBlockedPoint(p, b, list, rects)) return false;
  }
  return true;
}

/**
 * A* route around single-lot and multi-lot buildings and across bridges over water, string-pulled along clear lines of sight.
 */
export function route(from, to, b, step) {
  const hasObstacles = (b.list && b.list.length) || (b.rects && b.rects.length) || typeof b.water === 'function';
  if (!hasObstacles || clear(from, to, b)) return [];
  const H = step;
  const rectXs = (b.rects || []).flatMap((r) => [r.x - r.hx, r.x + r.hx]);
  const rectZs = (b.rects || []).flatMap((r) => [r.z - r.hz, r.z + r.hz]);
  const bridgeXs = (b.bridges || []).flatMap((r) => [r.x - r.hx - H, r.x + r.hx + H]);
  const bridgeZs = (b.bridges || []).flatMap((r) => [r.z - r.hz - H, r.z + r.hz + H]);
  const xs = [from[0], to[0], ...(b.list || []).map((q) => q[0]), ...rectXs, ...bridgeXs];
  const zs = [from[1], to[1], ...(b.list || []).map((q) => q[1]), ...rectZs, ...bridgeZs];
  const i0 = Math.floor(Math.min(...xs) / H) - 3;
  const i1 = Math.ceil(Math.max(...xs) / H) + 3;
  const j0 = Math.floor(Math.min(...zs) / H) - 3;
  const j1 = Math.ceil(Math.max(...zs) / H) + 3;
  const at = (k) => k.split(',').map((v) => Number(v) * H);
  const activeList = b.list || [];
  const activeRects = (b.rects || []).filter((r) => !r.passable);
  const free = (i, j) => !isBlockedPoint([i * H, j * H], b, activeList, activeRects);

  const near = (p) => {
    const out = [];
    for (let i = Math.floor(p[0] / H) - 1; i <= Math.ceil(p[0] / H) + 1; i++) {
      for (let j = Math.floor(p[1] / H) - 1; j <= Math.ceil(p[1] / H) + 1; j++) {
        if (free(i, j) && clear(p, [i * H, j * H], b)) out.push(`${i},${j}`);
      }
    }
    return out;
  };
  const ends = new Set(near(to));
  if (!ends.size) return [];
  const cost = new Map();
  const prev = new Map();
  const open = new Map();
  const guess = (k) => {
    const [x, z] = at(k);
    return Math.hypot(x - to[0], z - to[1]);
  };
  for (const k of near(from)) {
    const [x, z] = at(k);
    const g = Math.hypot(x - from[0], z - from[1]);
    cost.set(k, g);
    open.set(k, g + guess(k));
  }
  let found = null;
  while (open.size) {
    let k = null;
    let best = Infinity;
    for (const [key, f] of open) if (f < best) [k, best] = [key, f];
    open.delete(k);
    if (ends.has(k)) {
      found = k;
      break;
    }
    const [i, j] = k.split(',').map(Number);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const ni = i + di;
        const nj = j + dj;
        if ((!di && !dj) || ni < i0 || ni > i1 || nj < j0 || nj > j1 || !free(ni, nj)) continue;
        const nk = `${ni},${nj}`;
        if (di && dj && !clear(at(k), at(nk), b)) continue;
        const g = cost.get(k) + Math.hypot(di, dj) * H;
        if (g >= (cost.get(nk) ?? Infinity)) continue;
        cost.set(nk, g);
        prev.set(nk, k);
        open.set(nk, g + guess(nk));
      }
    }
  }
  if (!found) return [];
  const points = [to];
  for (let k = found; k; k = prev.get(k)) points.unshift(at(k));
  points.unshift(from);
  const way = [];
  for (let k = 0; k < points.length - 1; ) {
    let m = points.length - 1;
    while (m > k + 1 && !clear(points[k], points[m], b)) m--;
    way.push(points[m]);
    k = m;
  }
  return way.slice(0, -1);
}
