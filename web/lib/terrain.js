// Shared 3D valley topography & hydrology for Lype's expanded world (v2).
// Pure zero-dependency math shared by server/world.js, web/world.js (WebGL terrain & water meshes), and pathfinding.
// When `world.terrain` is unset or 'flat', elevation is 0 everywhere and there is no water—preserving 100% v1 behavior.

export const WATER_LEVEL = -0.055; // in WebGL world units (1 lot height = 1.0 == 10 steps)
export const RIVER_BED = -0.16;

const round3 = (v) => Math.round(v * 1000) / 1000;

export function cardCenter(world) {
  return world?.card || { x: Math.floor((world?.w ?? 15) / 2), y: Math.floor((world?.h ?? 11) / 2) };
}

/** Deterministic meandering river centerline X (in tile coordinates) as a function of tile row `y`. */
export function riverCenterX(y, world) {
  if (!world?.terrain || world.terrain === 'flat') return Infinity;
  const card = cardCenter(world);
  const seed = Number(world.terrainSeed || 1);
  // Runs east of the central card plateau (`world.riverOffset` shifts the stream clear of historic buildings on upgraded towns)
  const offset = Number.isFinite(world?.riverOffset) ? Number(world.riverOffset) : 4.4;
  const phase = seed * 1.37;
  return card.x + offset + 1.35 * Math.sin(y * 0.42 + phase) + 0.55 * Math.cos(y * 0.21 - phase * 0.5);
}

/** Is integer tile `(x, y)` part of the valley's stream channel? (Never floods the card or its immediate 3x3 square.) */
export function isWaterTile(x, y, world) {
  if (!world?.terrain || world.terrain === 'flat') return false;
  const card = cardCenter(world);
  if (Math.abs(x - card.x) <= 2 && Math.abs(y - card.y) <= 2) return false;
  const rx = riverCenterX(y, world);
  return Math.abs(x - rx) <= 0.62;
}

/**
 * Continuous terrain height (in WebGL world units, where 1.0 == 10 building steps == ~1 lot width)
 * at continuous tile-space coordinates `(tx, ty)`.
 * - Central card square & inner town: flat terrace `0.0`
 * - River channel: carved bed `-0.16` below `WATER_LEVEL = -0.055`
 * - East & West valley ridges: smooth stepped terraces rising up to `+0.72` world units (~7.2 steps)
 */
export function elevationAtTile(tx, ty, world) {
  if (!world?.terrain || world.terrain === 'flat') return 0;
  const card = cardCenter(world);
  const seed = Number(world.terrainSeed || 1);
  const dx = tx - card.x;
  const dy = ty - card.y;
  const radial = Math.hypot(dx * 0.85, dy);

  // River depression (full depth outside radius 2.5 from the card; 0 on the card plateau itself)
  const rx = riverCenterX(ty, world);
  const dRiver = Math.abs(tx - rx);
  const hearthSafe = Math.max(0, Math.min(1, (Math.hypot(dx, dy) - 1.7) / 0.8));
  let riverCut = 0;
  if (dRiver < 1.35 && hearthSafe > 0) {
    const t = 1 - dRiver / 1.35;
    riverCut = RIVER_BED * (t * t * (3 - 2 * t)) * hearthSafe;
  }

  // Valley walls / hillside ridges rising outside radius 5.5 from the central hearth
  let ridge = 0;
  if (radial > 5.0) {
    const u = Math.min(1.6, (radial - 5.0) / 8.5);
    const undulation = 0.68 + 0.32 * Math.sin(tx * 0.31 + seed) * Math.cos(ty * 0.27 - seed * 0.7);
    const raw = 0.72 * (u ** 1.35) * undulation;
    // Soft architectural terracing (3 terrace levels) so lots sit nearly level on hillsides,
    // tapering cleanly to 0 at the river gorge banks (`dRiver <= 0.95`) so the stream never dries up on outer slopes.
    const steps = 4.5;
    const stepped = Math.floor(raw * steps) / steps;
    const frac = raw * steps - Math.floor(raw * steps);
    const smoothFrac = frac < 0.7 ? frac * 0.12 : 0.084 + ((frac - 0.7) / 0.3) * 0.916;
    const gorgeMask = hearthSafe > 0 ? Math.max(0, Math.min(1, (dRiver - 0.95) / 0.85)) : 1;
    ridge = (stepped + smoothFrac / steps) * gorgeMask;
  }

  return round3(ridge + riverCut);
}

/** Flat foundation elevation for a building occupying tile `(x, y)` with optional `span: [sw, sd]`. */
export function lotElevation(x, y, world, span = [1, 1]) {
  if (!world?.terrain || world.terrain === 'flat') return 0;
  const sw = span?.[0] || 1;
  const sd = span?.[1] || 1;
  // For a bridge spanning across water, anchor deck height to the higher of its dry bank endpoints!
  let maxBank = -Infinity;
  let hasDry = false;
  let sum = 0;
  let n = 0;
  for (let dx = 0; dx < sw; dx++) {
    for (let dy = 0; dy < sd; dy++) {
      const tx = x + dx;
      const ty = y + dy;
      const e = elevationAtTile(tx, ty, world);
      if (!isWaterTile(tx, ty, world)) {
        hasDry = true;
        if (e > maxBank) maxBank = e;
      }
      sum += e;
      n++;
    }
  }
  if ((sw > 1 || sd > 1) && hasDry && sum / n < 0) return round3(Math.max(0, maxBank));
  return round3(Math.max(0, sum / Math.max(1, n)));
}

/** Finite-difference surface normal at tile coordinate `(tx, ty)` (given tile `pitch` in world units). */
export function terrainNormalAtTile(tx, ty, world, pitch = 1.4) {
  if (!world?.terrain || world.terrain === 'flat') return [0, 1, 0];
  const eps = 0.25;
  const hL = elevationAtTile(tx - eps, ty, world);
  const hR = elevationAtTile(tx + eps, ty, world);
  const hD = elevationAtTile(tx, ty - eps, world);
  const hU = elevationAtTile(tx, ty + eps, world);
  const sx = (hR - hL) / (2 * eps * pitch);
  const sz = (hU - hD) / (2 * eps * pitch);
  const len = Math.hypot(sx, 1, sz) || 1;
  return [-sx / len, 1 / len, -sz / len];
}
