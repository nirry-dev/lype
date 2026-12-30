// A thing's shape: solids and architectural grammars stacked on one or more lots, so its place can be walked around in 3D.
// Shared by the server (which compiles, diagnoses and stores shapes) and the page (which draws them in WebGL).
// v1 single lots are 10 by 10 steps across and up to 24 steps tall (integer steps).
// v2 architectural mode unlocks 0.25-step precision, multi-lot spans (e.g. 2x2 landmarks, 3x1 bridges), heights up to 48,
// hollow-interior portal physics (arches, vaults, domes, tubes, rings), and parametric architectural macros.

export const LOT = 10;
export const TALL = 24;
export const TALL_V2 = 48;
export const MIN_STEP_V2 = 0.25;
export const MAX_PARTS = 24;
export const MAX_PARTS_V2 = 48;
/** What its parts become once its pieces, macros and patterns are laid out. */
export const MAX_SOLIDS = 64;
export const MAX_SOLIDS_V2 = 160;

export const SHAPES = [
  'block',
  'cylinder',
  'cone',
  'ball',
  'roof',
  'pyramid',
  'wedge',
  'arch',
  'tube',
  'ring',
  'stairs',
  'outline',
  'lathe',
  'dome',
  'vault',
  'buttress',
  'steeple',
];
/** Shapes drawn from its own points: an outline raised into a solid, a profile spun round. */
export const POINTED = ['outline', 'lathe'];
/** Shapes with hollow pass-through portals or interior courtyards/canopies so smaller parts can stand inside or under them. */
export const HOLLOW_SHAPES = ['arch', 'vault', 'tube', 'ring', 'dome'];
/** Ready-made pieces and v2 architectural macros, each compiled into solids inside its bounding box. */
export const MACROS = ['colonnade', 'courtyard', 'arcade', 'bridge', 'pavilion', 'tier_tower'];
export const PIECES = ['tree', 'pine', 'column', 'fence', 'lamp', 'door', 'window', 'bench', ...MACROS];
/**
 * Parts of a creature, for a body: they hold on to the part they are set against (an eye on a head, a wing on a side)
 * instead of being pushed off it, and the page gives them life (eyes blink, wings move, feet step).
 */
export const FEATURES = ['eye', 'beak', 'wing', 'foot', 'ear', 'tail'];
/** Ways one part can stand many times: in a row, in a ring round the middle of its canvas, mirrored, or in a 2D grid. */
export const PATTERNS = ['none', 'row', 'ring', 'mirror', 'grid'];
/** A part may instead be a ready-made model it borrows (see server/models.js), at most this many in one thing. */
export const MODEL = 'model';
export const MAX_BORROWED = 6;
export const MAX_BORROWED_V2 = 12;
/** A part may instead be something made from its words (see server/maker.js), at most this many in one thing. */
export const MADE = 'made';
export const MAX_MADE = 2;
export const MAX_MADE_V2 = 4;
/** A borrowed model or a made thing: a mesh that keeps its own proportions inside the space it is given. */
export const isMesh = (shape) => shape === MODEL || shape === MADE;

/** The colours it can build with: things it has been told about, never seen. */
export const COLORS = {
  stone: '#a29d92',
  slate: '#5d6670',
  brick: '#a8553f',
  clay: '#c98a5e',
  sand: '#d9c08f',
  wood: '#8a6340',
  bark: '#4f3a2a',
  moss: '#6f8a4a',
  leaf: '#4f9a52',
  water: '#4f86b8',
  glass: '#a9d4e6',
  iron: '#3f4247',
  copper: '#c07a3c',
  gold: '#d8b04a',
  bone: '#e9e1cf',
  paper: '#efe4d0',
  ember: '#e0573a',
  night: '#2c2f4a',
};

const int = (lo, hi) => ({ type: 'integer', minimum: lo, maximum: hi });
const num = (lo, hi) => ({ type: 'number', minimum: lo, maximum: hi });

/** Normalize span [spanW, spanD] in lots (1..4 each). */
export function normalizeSpan(span) {
  if (!Array.isArray(span) || span.length < 2) return [1, 1];
  const sw = Math.min(4, Math.max(1, Math.round(Number(span[0])) || 1));
  const sd = Math.min(4, Math.max(1, Math.round(Number(span[1])) || 1));
  return [sw, sd];
}

export function canvasDims(opts = {}) {
  const [sw, sd] = normalizeSpan(opts.span);
  const v2 = Boolean(opts.v2 || opts.fine || sw > 1 || sd > 1 || (opts.tall && opts.tall > TALL));
  return {
    span: [sw, sd],
    lotW: LOT * sw,
    lotD: LOT * sd,
    tall: opts.tall ? Math.min(64, Math.max(TALL, Number(opts.tall) || TALL)) : v2 ? TALL_V2 : TALL,
    fine: Boolean(opts.fine ?? v2),
    step: opts.fine || v2 ? MIN_STEP_V2 : 1,
    maxParts: opts.maxParts || (v2 ? MAX_PARTS_V2 : MAX_PARTS),
    maxSolids: opts.maxSolids || (v2 ? MAX_SOLIDS_V2 : MAX_SOLIDS),
    maxBorrowed: v2 ? MAX_BORROWED_V2 : MAX_BORROWED,
    maxMade: v2 ? MAX_MADE_V2 : MAX_MADE,
  };
}

/**
 * JSON Schema for LLM structured output.
 * Preserves exact v1 integer schema by default; enables fractional 0.25 steps, multi-lot bounds, and grid repeats when fine/v2 is set.
 */
export function formSchema(models = [], { made = false, body = false, span = [1, 1], fine = false, v2 = false, tall = null } = {}) {
  const dims = canvasDims({ span, fine, v2, tall });
  const coord = dims.fine ? num : int;
  const minSize = dims.fine ? dims.step : 1;
  const borrow = models.length ? { model: { type: 'string', enum: ['none', ...models] } } : {};
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      parts: {
        type: 'array',
        minItems: 1,
        maxItems: dims.maxParts,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            shape: {
              type: 'string',
              enum: [...SHAPES, ...PIECES, ...(body ? FEATURES : []), ...(models.length ? [MODEL] : []), ...(made ? [MADE] : [])],
            },
            ...borrow,
            x: coord(0, dims.lotW),
            z: coord(0, dims.lotD),
            y: coord(0, dims.tall),
            w: coord(minSize, dims.lotW),
            d: coord(minSize, dims.lotD),
            h: coord(minSize, dims.tall),
            color: { type: 'string', enum: Object.keys(COLORS) },
            glow: { type: 'boolean' },
            turn: int(0, 359),
            points: { type: 'array', items: coord(0, 10), maxItems: 24 },
            repeat: int(1, 16),
            repeatZ: int(1, 16),
            pattern: { type: 'string', enum: PATTERNS },
            dx: coord(-dims.lotW, dims.lotW),
            dz: coord(-dims.lotD, dims.lotD),
            ...(made ? { describe: { type: 'string', maxLength: 120 } } : {}),
          },
          required: ['shape', ...Object.keys(borrow), 'x', 'z', 'y', 'w', 'd', 'h', 'color', 'glow'],
        },
      },
    },
    required: ['parts'],
  };
}

export const FORM_SCHEMA = formSchema();

const round2 = (v) => Math.round(v * 100) / 100;
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));
const clampStep = (v, lo, hi, step = 1) => {
  if (step === 1) return clampInt(v, lo, hi);
  const n = Number(v);
  const snapped = Number.isFinite(n) ? Math.round(n / step) * step : 0;
  return round2(Math.min(hi, Math.max(lo, snapped)));
};

/**
 * Validate and normalize one raw part inside the lot/multi-lot canvas.
 */
export function cleanPart(raw, { model = null, made = null, span = [1, 1], fine = false, v2 = false, tall = null } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const dims = canvasDims({ span, fine, v2, tall });
  const step = dims.step;
  let wanted = null;
  if (raw.shape === MADE) {
    const describe = typeof raw.describe === 'string' ? raw.describe.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (describe.length < 3) return null;
    const id = made ? made(describe) : null;
    if (made && !id) return null;
    wanted = { describe, ...(id ? { made: id } : {}) };
  }
  let borrowed = null;
  if (raw.shape === MODEL) {
    borrowed = model ? model(raw.model) : typeof raw.model === 'string' && raw.model !== 'none' ? raw.model.slice(0, 80) : null;
    if (!borrowed) return null;
  }
  const knownShape = SHAPES.includes(raw.shape) || PIECES.includes(raw.shape) || FEATURES.includes(raw.shape);
  const shape = wanted ? MADE : borrowed ? MODEL : knownShape ? raw.shape : 'block';
  const w = clampStep(raw.w, step, dims.lotW, step);
  const d = clampStep(raw.d, step, dims.lotD, step);
  const h = clampStep(raw.h, step, dims.tall, step);

  let points = null;
  let finalShape = shape;
  if (POINTED.includes(shape)) {
    const nums = Array.isArray(raw.points) ? raw.points.slice(0, 24).map((v) => clampStep(v, 0, 10, step)) : [];
    if (nums.length % 2) nums.pop();
    if (nums.length >= (shape === 'outline' ? 6 : 4)) points = nums;
    else finalShape = shape === 'outline' ? 'block' : 'cylinder';
  }
  const turn = clampInt(raw.turn, 0, 359);
  const repeat = clampInt(raw.repeat, 1, dims.fine ? 16 : 12);
  const repeatZ = clampInt(raw.repeatZ, 1, 16);
  const pattern = PATTERNS.includes(raw.pattern) && raw.pattern !== 'none' ? raw.pattern : null;
  const hasPattern = pattern && (repeat > 1 || pattern === 'mirror' || (pattern === 'grid' && (repeat > 1 || repeatZ > 1)));

  return {
    shape: finalShape,
    x: clampStep(raw.x, 0, dims.lotW - w, step),
    z: clampStep(raw.z, 0, dims.lotD - d, step),
    y: clampStep(raw.y, 0, dims.tall - h, step),
    w,
    d,
    h,
    color: Object.hasOwn(COLORS, raw.color) ? raw.color : 'stone',
    glow: raw.glow === true,
    ...(borrowed ? { model: borrowed } : {}),
    ...(wanted || {}),
    ...(turn ? { turn } : {}),
    ...(points ? { points } : {}),
    ...(hasPattern
      ? {
          pattern,
          repeat,
          ...(pattern === 'grid' ? { repeatZ: Math.max(2, repeatZ) } : {}),
          dx: clampStep(raw.dx, -dims.lotW, dims.lotW, step),
          dz: clampStep(raw.dz, -dims.lotD, dims.lotD, step),
        }
      : {}),
  };
}

/** Rotate part `p` by `deg` around `(cx, cz)`. */
function turned(p, deg, cx, cz) {
  if (!deg) return p;
  const a = (deg * Math.PI) / 180;
  const [px, pz] = [p.x + p.w / 2 - cx, p.z + p.d / 2 - cz];
  const [nx, nz] = [px * Math.cos(a) - pz * Math.sin(a), px * Math.sin(a) + pz * Math.cos(a)];
  const turn = ((((p.turn || 0) + deg) % 360) + 360) % 360;
  const { turn: _, ...rest } = p;
  return { ...rest, x: round2(cx + nx - p.w / 2), z: round2(cz + nz - p.d / 2), ...(turn ? { turn } : {}) };
}

/** Secondary accent material for architectural macros so roofs, trim and lanterns have visual contrast. */
function trimColor(c) {
  const map = {
    stone: 'slate',
    brick: 'stone',
    clay: 'wood',
    wood: 'copper',
    sand: 'clay',
    slate: 'iron',
    bone: 'gold',
    paper: 'wood',
  };
  return map[c] || 'slate';
}

/**
 * Compile ready-made pieces and v2 architectural macros into non-overlapping sub-step solids.
 */
function pieceParts(p) {
  const { x, z, y, w, d, h, color, glow } = p;
  const at = (fx, fz, fy, fw, fd, fh, shape, c = color, g = false, extra = {}) => ({
    shape,
    x: round2(x + fx * w),
    z: round2(z + fz * d),
    y: round2(y + fy * h),
    w: round2(Math.max(0.2, fw * w)),
    d: round2(Math.max(0.2, fd * d)),
    h: round2(Math.max(0.2, fh * h)),
    color: c,
    glow: g,
    ...extra,
  });
  const own = (fallback) => (color === 'stone' ? fallback : color);
  const part = (role, q) => ({ ...q, role });
  const trim = trimColor(color);

  switch (p.shape) {
    case 'eye':
      return [
        part('eye', at(0, 0, 0, 1, 0.6, 1, 'ball', 'paper')),
        part('eye', at(0.2, 0.4, 0.22, 0.6, 0.6, 0.62, 'ball', own('night'))),
        part('eye', at(0.52, 0.9, 0.58, 0.2, 0.1, 0.2, 'ball', 'paper', true)),
      ];
    case 'beak':
      return [part('beak', at(0, 0, 0.42, 1, 1, 0.58, 'wedge', own('gold'))), part('beak', at(0.12, 0, 0, 0.76, 0.8, 0.42, 'wedge', own('copper')))];
    case 'wing':
      return [part('wing', at(0, 0, 0, 1, 1, 1, 'ball', color, glow))];
    case 'foot':
      return [part('foot', at(0, 0, 0, 1, 1, 1, 'wedge', own('gold')))];
    case 'ear':
      return [part('ear', at(0, 0, 0, 1, 1, 1, 'cone', color, glow))];
    case 'tail':
      return [part('tail', at(0, 0, 0, 1, 1, 1, 'cone', color, glow))];
    case 'tree':
      return [at(0.375, 0.375, 0, 0.25, 0.25, 0.4, 'cylinder', 'bark'), at(0, 0, 0.4, 1, 1, 0.6, 'ball', color === 'stone' ? 'leaf' : color, glow)];
    case 'pine':
      return [
        at(0.4, 0.4, 0, 0.2, 0.2, 0.25, 'cylinder', 'bark'),
        at(0, 0, 0.25, 1, 1, 0.42, 'cone', color === 'stone' ? 'leaf' : color),
        at(0.15, 0.15, 0.67, 0.7, 0.7, 0.33, 'cone', color === 'stone' ? 'leaf' : color),
      ];
    case 'column':
      return [at(0, 0, 0, 1, 1, 0.08, 'block'), at(0.2, 0.2, 0.08, 0.6, 0.6, 0.84, 'cylinder'), at(0, 0, 0.92, 1, 1, 0.08, 'block')];
    case 'lamp':
      return [at(0.4, 0.4, 0, 0.2, 0.2, 0.8, 'cylinder', 'iron'), at(0.25, 0.25, 0.8, 0.5, 0.5, 0.2, 'ball', color, true)];
    case 'door':
      return [{ ...at(0, 0, 0, 1, 1, 1, 'arch'), glow }];
    case 'window': {
      const pane = {
        shape: 'block',
        x: round2(x + w * 0.3),
        w: round2(w * 0.4),
        y: round2(y + h * 0.45),
        h: round2(h * 0.35),
        z: z + d - 1,
        d: 1,
        color: 'glass',
        glow: true,
      };
      return [{ ...at(0, 0, 0, 1, 1, 1, 'block'), glow }, pane];
    }
    case 'bench':
      return [at(0, 0, 0, 0.15, 0.6, 0.4, 'block'), at(0.85, 0, 0, 0.15, 0.6, 0.4, 'block'), at(0, 0, 0.4, 1, 0.6, 0.15, 'block'), at(0, 0.75, 0.4, 1, 0.25, 0.6, 'block')];
    case 'fence': {
      const along = w >= d;
      const len = along ? w : d;
      const n = Math.max(2, Math.round(len / 2) + 1);
      const post = 0.6;
      const out = [];
      for (let i = 0; i < n; i++) {
        const o = round2((i / (n - 1)) * (len - post));
        out.push(
          along
            ? { shape: 'block', x: x + o, z: round2(z + d / 2 - post / 2), y, w: post, d: post, h, color, glow: false }
            : { shape: 'block', x: round2(x + w / 2 - post / 2), z: z + o, y, w: post, d: post, h, color, glow: false },
        );
        if (i === n - 1) break;
        const gap = round2(((i + 1) / (n - 1)) * (len - post) - o - post);
        for (const fy of [0.35, 0.75]) {
          const rail = { shape: 'block', y: round2(y + h * fy), h: round2(Math.max(0.3, h * 0.12)), color, glow: false };
          out.push(along ? { ...rail, x: round2(x + o + post), w: gap, z: round2(z + d / 2 - 0.15), d: 0.3 } : { ...rail, z: round2(z + o + post), d: gap, x: round2(x + w / 2 - 0.15), w: 0.3 });
        }
      }
      return out;
    }

    // ---------- v2 Architectural Macros ----------
    case 'colonnade': {
      // Plinth + perimeter/row of classical columns + entablature lintel beam
      const alongX = w >= d;
      const span = alongX ? w : d;
      const count = Math.max(3, Math.min(8, Math.round(span / 2.2)));
      const colW = Math.min(1.2, (alongX ? d : w) * 0.65);
      const out = [
        at(0, 0, 0, 1, 1, 0.08, 'block', trim), // stylobate base
        at(0, 0, 0.88, 1, 1, 0.12, 'block', trim), // entablature architrave
      ];
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        const pos = t * (span - colW);
        const cx = alongX ? x + pos : x + (w - colW) / 2;
        const cz = alongX ? z + (d - colW) / 2 : z + pos;
        const cy = y + h * 0.08;
        const ch = h * 0.8;
        out.push(
          { shape: 'block', x: round2(cx), z: round2(cz), y: round2(cy), w: round2(colW), d: round2(colW), h: round2(ch * 0.1), color, glow: false },
          { shape: 'cylinder', x: round2(cx + colW * 0.18), z: round2(cz + colW * 0.18), y: round2(cy + ch * 0.1), w: round2(colW * 0.64), d: round2(colW * 0.64), h: round2(ch * 0.8), color, glow: false },
          { shape: 'block', x: round2(cx), z: round2(cz), y: round2(cy + ch * 0.9), w: round2(colW), d: round2(colW), h: round2(ch * 0.1), color, glow: false },
        );
      }
      return out;
    }

    case 'courtyard': {
      // Four perimeter walls enclosing a genuinely open central lightwell, with a front arched gatehouse & corner finials
      const wallT = round2(Math.max(0.75, Math.min(1.5, Math.min(w, d) * 0.14)));
      const wallH = round2(h * 0.82);
      const finH = round2(h * 0.18);
      const out = [
        // Back wall (z)
        { shape: 'block', x: round2(x), z: round2(z), y: round2(y), w: round2(w), d: wallT, h: wallH, color, glow: false },
        // Front arched portal wall (z + d - wallT)
        { shape: 'arch', x: round2(x), z: round2(z + d - wallT), y: round2(y), w: round2(w), d: wallT, h: wallH, color, glow: false },
        // Left & right side walls (fitting cleanly between front and back walls)
        { shape: 'block', x: round2(x), z: round2(z + wallT), y: round2(y), w: wallT, d: round2(Math.max(0.5, d - 2 * wallT)), h: wallH, color, glow: false },
        { shape: 'block', x: round2(x + w - wallT), z: round2(z + wallT), y: round2(y), w: wallT, d: round2(Math.max(0.5, d - 2 * wallT)), h: wallH, color, glow: false },
      ];
      // Four corner turret caps / lanterns
      for (const [cx, cz] of [
        [x, z],
        [x + w - wallT, z],
        [x, z + d - wallT],
        [x + w - wallT, z + d - wallT],
      ]) {
        out.push({ shape: glow ? 'ball' : 'pyramid', x: round2(cx), z: round2(cz), y: round2(y + wallH), w: wallT, d: wallT, h: finH, color: glow ? 'gold' : trim, glow });
      }
      return out;
    }

    case 'arcade': {
      // Multi-bay arched gallery along the longer horizontal axis
      const alongX = w >= d;
      const span = alongX ? w : d;
      const bays = Math.max(2, Math.min(6, Math.round(span / 3)));
      const bayW = span / bays;
      const out = [];
      for (let i = 0; i < bays; i++) {
        out.push(
          alongX
            ? { shape: 'arch', x: round2(x + i * bayW), z: round2(z), y: round2(y), w: round2(bayW), d: round2(d), h: round2(h * 0.88), color, glow: false }
            : { shape: 'arch', x: round2(x), z: round2(z + i * bayW), y: round2(y), w: round2(w), d: round2(bayW), h: round2(h * 0.88), color, glow: false, turn: 90 },
        );
      }
      out.push(at(0, 0, 0.88, 1, 1, 0.12, 'block', trim));
      return out;
    }

    case 'bridge': {
      // Vaulted stone/wood arch bridge with approach deck, twin low parapets, and four corner beacons
      const alongX = w >= d;
      const archH = round2(h * 0.62);
      const deckH = round2(Math.max(0.4, h * 0.12));
      const paraH = round2(Math.max(0.4, h * 0.14));
      const paraT = round2(Math.max(0.35, (alongX ? d : w) * 0.12));
      const lampH = round2(Math.max(0.5, h * 0.12));
      const out = [
        // Hollow barrel vault underneath (turned so the water/avenue flows perpendicular to the bridge span!)
        {
          shape: 'vault',
          x: round2(x),
          z: round2(z),
          y: round2(y),
          w: round2(w),
          d: round2(d),
          h: archH,
          color,
          glow: false,
          ...(alongX ? {} : { turn: 90 }),
        },
        // Bridge deck
        { shape: 'block', x: round2(x), z: round2(z), y: round2(y + archH), w: round2(w), d: round2(d), h: deckH, color: trim, glow: false },
      ];
      if (alongX) {
        out.push(
          { shape: 'block', x: round2(x), z: round2(z), y: round2(y + archH + deckH), w: round2(w), d: paraT, h: paraH, color, glow: false },
          { shape: 'block', x: round2(x), z: round2(z + d - paraT), y: round2(y + archH + deckH), w: round2(w), d: paraT, h: paraH, color, glow: false },
        );
      } else {
        out.push(
          { shape: 'block', x: round2(x), z: round2(z), y: round2(y + archH + deckH), w: paraT, d: round2(d), h: paraH, color, glow: false },
          { shape: 'block', x: round2(x + w - paraT), z: round2(z), y: round2(y + archH + deckH), w: paraT, d: round2(d), h: paraH, color, glow: false },
        );
      }
      if (glow) {
        const ly = round2(y + archH + deckH + paraH);
        for (const [lx, lz] of [
          [x, z],
          [x + w - paraT, z],
          [x, z + d - paraT],
          [x + w - paraT, z + d - paraT],
        ]) {
          out.push({ shape: 'ball', x: round2(lx), z: round2(lz), y: ly, w: paraT, d: paraT, h: lampH, color: 'gold', glow: true });
        }
      }
      return out;
    }

    case 'pavilion': {
      // Stepped plinth + 4 corner columns + hollow dome cupola + central suspended lantern
      const baseH = round2(h * 0.12);
      const colH = round2(h * 0.48);
      const domeH = round2(h * 0.4);
      const colW = round2(Math.max(0.6, Math.min(w, d) * 0.14));
      const inset = round2(Math.min(w, d) * 0.08);
      const out = [at(0, 0, 0, 1, 1, 0.12, 'block', trim)];
      for (const [cx, cz] of [
        [x + inset, z + inset],
        [x + w - inset - colW, z + inset],
        [x + inset, z + d - inset - colW],
        [x + w - inset - colW, z + d - inset - colW],
      ]) {
        out.push({ shape: 'cylinder', x: round2(cx), z: round2(cz), y: round2(y + baseH), w: colW, d: colW, h: colH, color, glow: false });
      }
      out.push({ shape: 'dome', x: round2(x + inset * 0.5), z: round2(z + inset * 0.5), y: round2(y + baseH + colH), w: round2(w - inset), d: round2(d - inset), h: domeH, color: trim, glow: false });
      if (glow) {
        out.push({
          shape: 'ball',
          x: round2(x + w * 0.42),
          z: round2(z + d * 0.42),
          y: round2(y + baseH + colH * 0.55),
          w: round2(w * 0.16),
          d: round2(d * 0.16),
          h: round2(h * 0.14),
          color: 'gold',
          glow: true,
        });
      }
      return out;
    }

    case 'tier_tower': {
      // Three-stage setback tower + arched base portal + lit upper observatory window + steeple/dome crown
      const h1 = round2(h * 0.36);
      const h2 = round2(h * 0.28);
      const h3 = round2(h * 0.18);
      const h4 = round2(h - h1 - h2 - h3);
      return [
        // Stage 1 base with arched portal
        { shape: 'block', x: round2(x), z: round2(z), y: round2(y), w: round2(w), d: round2(d), h: h1, color, glow: false },
        // Front doorway inlay (1-step thin flush face)
        { shape: 'block', x: round2(x + w * 0.38), z: round2(z + d - 1), y: round2(y), w: round2(Math.max(1, w * 0.24)), d: 1, h: round2(Math.max(1, h1 * 0.55)), color: 'wood', glow: false },
        // Stage 2 setback
        { shape: 'block', x: round2(x + w * 0.12), z: round2(z + d * 0.12), y: round2(y + h1), w: round2(w * 0.76), d: round2(d * 0.76), h: h2, color, glow: false },
        // Stage 3 belfry / lantern drum
        { shape: 'cylinder', x: round2(x + w * 0.22), z: round2(z + d * 0.22), y: round2(y + h1 + h2), w: round2(w * 0.56), d: round2(d * 0.56), h: h3, color: glow ? 'gold' : trim, glow },
        // Stage 4 steeple crown
        { shape: 'steeple', x: round2(x + w * 0.24), z: round2(z + d * 0.24), y: round2(y + h1 + h2 + h3), w: round2(w * 0.52), d: round2(d * 0.52), h: h4, color: trim, glow: false },
      ];
    }

    default:
      return null;
  }
}

/**
 * Expand one clean part (piece, macro, rotation, and row/ring/mirror/grid pattern) within canvas bounds `(lotW, lotD)`.
 */
export function expand(p, { lotW = LOT, lotD = LOT } = {}) {
  const { pattern, repeat, repeatZ, dx, dz, ...one } = p;
  const pieces = PIECES.includes(one.shape) || FEATURES.includes(one.shape) ? pieceParts(one) : null;
  const cx = one.x + one.w / 2;
  const cz = one.z + one.d / 2;
  const group = pieces ? pieces.map((q) => turned(q, one.turn || 0, cx, cz)) : [one];
  const copies = [group];
  if (pattern === 'row') {
    for (let i = 1; i < repeat; i++) copies.push(group.map((q) => ({ ...q, x: round2(q.x + dx * i), z: round2(q.z + dz * i) })));
  } else if (pattern === 'grid') {
    const rz = Math.max(2, repeatZ || 2);
    const stepX = dx || one.w * 1.5;
    const stepZ = dz || one.d * 1.5;
    for (let ix = 0; ix < repeat; ix++) {
      for (let iz = 0; iz < rz; iz++) {
        if (ix === 0 && iz === 0) continue;
        copies.push(group.map((q) => ({ ...q, x: round2(q.x + stepX * ix), z: round2(q.z + stepZ * iz) })));
      }
    }
  } else if (pattern === 'ring') {
    for (let i = 1; i < repeat; i++) copies.push(group.map((q) => turned(q, (360 * i) / repeat, lotW / 2, lotD / 2)));
  } else if (pattern === 'mirror') {
    copies.push(
      group.map((q) => {
        const { turn, ...rest } = q;
        const back = turn ? (360 - turn) % 360 : 0;
        return { ...rest, x: round2(lotW - q.x - q.w), ...(back ? { turn: back } : {}) };
      }),
    );
  }
  return copies.flat().filter((q) => q.x >= -0.01 && q.z >= -0.01 && q.x + q.w <= lotW + 0.01 && q.z + q.d <= lotD + 0.01);
}

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;
const shares = (a, b) => overlap(a, b) && a.y < b.y + b.h && b.y < a.y + a.h;
const size = (p) => p.w * p.d * p.h;

/**
 * Flush inlay into a block wall/floor (windows, doors, pools, relief friezes up to 1 step thin).
 */
export function inlay(p, q) {
  if (p === q || q.shape !== 'block' || p.turn || q.turn || size(p) >= size(q) || !shares(p, q)) return null;
  if (p.d <= 1 && Math.abs(p.z - q.z) < 1e-4) return ['z', -1];
  if (p.d <= 1 && Math.abs(p.z + p.d - (q.z + q.d)) < 1e-4) return ['z', 1];
  if (p.w <= 1 && Math.abs(p.x - q.x) < 1e-4) return ['x', -1];
  if (p.w <= 1 && Math.abs(p.x + p.w - (q.x + q.w)) < 1e-4) return ['x', 1];
  if (p.h <= 1 && Math.abs(p.y + p.h - (q.y + q.h)) < 1e-4) return ['y', 1];
  return null;
}

/** A narrower part rising up out of a wider one, as a chimney comes up through its roof or a spire through a drum. */
const through = (p, q) =>
  p.y > q.y && p.y + p.h > q.y + q.h && p.w < q.w && p.d < q.d && p.x >= q.x && p.z >= q.z && p.x + p.w <= q.x + q.w && p.z + p.d <= q.z + q.d;

/**
 * True hollow-interior / portal-opening clearance:
 * Allows stairs, statues, walkways, lanterns, fountains, or nested structures to stand *inside* an arch, barrel vault,
 * hollow tube cloister, torus ring, or under a dome canopy without being treated as solid AABB collisions!
 */
export function interiorVoid(container, inner) {
  if (!HOLLOW_SHAPES.includes(container.shape) || size(inner) >= size(container)) return false;
  const rot90 = Math.round(((container.turn || 0) % 180) / 90) === 1;
  if (container.shape === 'arch' || container.shape === 'vault') {
    const marginFrac = container.shape === 'vault' ? 0.16 : 0.24;
    const heightFrac = 0.78;
    const topOk = inner.y >= container.y - 0.01 && inner.y + inner.h <= container.y + container.h * heightFrac + 0.01;
    if (!topOk) return false;
    if (!rot90) {
      return inner.x >= container.x + container.w * marginFrac - 0.01 && inner.x + inner.w <= container.x + container.w * (1 - marginFrac) + 0.01;
    }
    return inner.z >= container.z + container.d * marginFrac - 0.01 && inner.z + inner.d <= container.z + container.d * (1 - marginFrac) + 0.01;
  }
  if (container.shape === 'tube' || container.shape === 'ring') {
    const m = container.shape === 'tube' ? 0.23 : 0.3;
    return (
      inner.x >= container.x + container.w * m - 0.01 &&
      inner.x + inner.w <= container.x + container.w * (1 - m) + 0.01 &&
      inner.z >= container.z + container.d * m - 0.01 &&
      inner.z + inner.d <= container.z + container.d * (1 - m) + 0.01
    );
  }
  if (container.shape === 'dome') {
    const m = 0.16;
    return (
      inner.y >= container.y - 0.01 &&
      inner.y + inner.h <= container.y + container.h * 0.68 + 0.01 &&
      inner.x >= container.x + container.w * m - 0.01 &&
      inner.x + inner.w <= container.x + container.w * (1 - m) + 0.01 &&
      inner.z >= container.z + container.d * m - 0.01 &&
      inner.z + inner.d <= container.z + container.d * (1 - m) + 0.01
    );
  }
  return false;
}

/** Does this structure contain a ground-level walkthrough arch or vault portal? (Used by pathfinding in route.js) */
export function hasWalkthroughPortal(form) {
  return Boolean(form?.parts?.some((p) => (p.shape === 'arch' || p.shape === 'vault') && p.y <= 0.5 && p.w >= 4 && p.h >= 3));
}

const collide = (p, q) =>
  shares(p, q) &&
  !p.role &&
  !q.role &&
  !inlay(p, q) &&
  !inlay(q, p) &&
  !through(p, q) &&
  !through(q, p) &&
  !interiorVoid(p, q) &&
  !interiorVoid(q, p);

const makeFits = ({ lotW = LOT, lotD = LOT, tall = TALL } = {}) => (p) =>
  p.x >= -1e-4 && p.z >= -1e-4 && p.x + p.w <= lotW + 1e-4 && p.z + p.d <= lotD + 1e-4 && p.y + p.h <= tall + 1e-4;

function room(p, standing, bounds = {}) {
  const { lotW = LOT, lotD = LOT } = bounds;
  const fits = makeFits(bounds);
  const hit = (s) => standing.filter((q) => collide(s, q));
  if (!hit(p).length) return p;
  const cost = (s) => Math.abs(s.x - p.x) + Math.abs(s.z - p.z) + (s.y - p.y) + (p.w - s.w) + (p.d - s.d);
  const inside = (s) => {
    if (!isMesh(p.shape)) return s;
    const w = round2(Math.min(s.w, lotW - Math.max(0, s.x)) - Math.max(0, -s.x));
    const d = round2(Math.min(s.d, lotD - Math.max(0, s.z)) - Math.max(0, -s.z));
    return w < 0.25 || d < 0.25 ? s : { ...s, x: Math.max(0, s.x), z: Math.max(0, s.z), w, d };
  };
  const seen = new Set();
  let best = null;
  let tries = [p];
  for (let step = 0; step < 3 && tries.length; step++) {
    const next = [];
    for (const s of tries) {
      for (const q of hit(s)) {
        for (const t of [
          { ...s, y: round2(q.y + q.h) },
          { ...s, x: round2(q.x - s.w) },
          { ...s, x: round2(q.x + q.w) },
          { ...s, z: round2(q.z - s.d) },
          { ...s, z: round2(q.z + q.d) },
        ].map(inside)) {
          const key = `${t.x},${t.z},${t.y},${t.w},${t.d}`;
          if (seen.has(key) || !fits(t)) continue;
          seen.add(key);
          if (!hit(t).length) {
            if (!best || cost(t) < cost(best)) best = t;
          } else if (next.length < 64) next.push(t);
        }
      }
    }
    tries = next;
  }
  if (best) return best;
  let up = p;
  for (let h; (h = hit(up)).length; ) up = { ...up, y: round2(Math.max(...h.map((q) => q.y + q.h))) };
  return fits(up) ? up : null;
}

/** What keeps a part up: something under it (excluding a hollow void above open air!), fixed to a side wall, or set into it. */
const holds = (q, p) => {
  if (interiorVoid(q, p)) return false;
  return (
    (overlap(p, q) && Math.abs(q.y + q.h - p.y) < 1e-4) ||
    shares(p, q) ||
    (p.y < q.y + q.h &&
      q.y < p.y + p.h &&
      (((Math.abs(p.x + p.w - q.x) < 1e-4 || Math.abs(q.x + q.w - p.x) < 1e-4) && p.z < q.z + q.d && q.z < p.z + p.d) ||
        ((Math.abs(p.z + p.d - q.z) < 1e-4 || Math.abs(q.z + q.d - p.z) < 1e-4) && p.x < q.x + q.w && q.x < p.x + p.w)))
  );
};

function footprint(p) {
  if (!p.turn) return p;
  const a = (p.turn * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  const w = round2(p.w * c + p.d * s);
  const d = round2(p.w * s + p.d * c);
  return { ...p, x: round2(p.x + p.w / 2 - w / 2), z: round2(p.z + p.d / 2 - d / 2), w, d };
}

/**
 * Settle parts with full diagnostic tracking (`settleWithReport`) so callers can inspect every collision, roof ejection,
 * gravity drop, or out-of-room omission.
 */
export function settleWithReport(parts, bounds = {}) {
  const boxes = parts.map(footprint);
  const standingList = [];
  const kept = [];
  const displaced = [];
  const dropped = [];
  const grounded = [];

  const stand = (p, i, original, collidedWith = null) => {
    const beforeGravityY = p.y;
    if (!p.glow && p.y > 0 && !standingList.some((q) => holds(q, p))) {
      const under = standingList.filter((q) => !interiorVoid(q, p) && overlap(p, q) && q.y + q.h <= p.y + 1e-4);
      p.y = round2(Math.max(0, ...under.map((q) => q.y + q.h)));
      if (Math.abs(p.y - beforeGravityY) > 1e-3) {
        grounded.push({ index: i, shape: parts[i].shape, fromY: beforeGravityY, toY: p.y });
      }
    }
    if (collidedWith) {
      const dy = round2(p.y - original.y);
      displaced.push({
        index: i,
        shape: parts[i].shape,
        requested: [original.x, original.y, original.z],
        actual: [p.x, p.y, p.z],
        delta: [round2(p.x - original.x), dy, round2(p.z - original.z)],
        roofEjected: dy >= 1.5,
        collidedWith: collidedWith.shape,
      });
    }
    standingList.push(p);
    kept[i] = { box: p, i };
  };

  const order = boxes.map((p, i) => [p, i]).sort(([a, i], [b, j]) => a.y - b.y || size(b) - size(a) || i - j);
  const moved = [];
  for (const [given, i] of order) {
    const blocker = standingList.find((q) => collide(given, q));
    if (blocker) moved.push([given, i, blocker]);
    else stand({ ...given }, i, given, null);
  }
  for (const [given, i, blocker] of moved) {
    const placed = room({ ...given }, standingList, bounds);
    if (placed) stand(placed, i, given, blocker);
    else dropped.push({ index: i, shape: parts[i].shape, requested: [given.x, given.y, given.z], collidedWith: blocker.shape });
  }

  const finalParts = kept.filter(Boolean).map(({ box, i }) => {
    const p = parts[i];
    if (!p.turn) return box;
    return { ...p, x: round2(p.x + box.x - boxes[i].x), z: round2(p.z + box.z - boxes[i].z), y: box.y };
  });

  return { parts: finalParts, displaced, dropped, grounded };
}

export function settle(parts, bounds = {}) {
  return settleWithReport(parts, bounds).parts;
}

export const standing = (form) => {
  if (!form?.parts?.length || form.solid) return form;
  const dims = canvasDims({ span: form.span });
  return { ...form, parts: settle(form.parts, dims), solid: true };
};

/** Compute structural & aesthetic geometry metrics for closed-loop spatial compiler feedback. */
export function evaluateFormMetrics(form, report = null, opts = {}) {
  if (!form?.parts?.length) return null;
  const dims = canvasDims({ span: form.span || opts.span });
  const parts = form.parts;
  const shapes = new Set(parts.map((p) => p.shape));
  const hollowCount = parts.filter((p) => HOLLOW_SHAPES.includes(p.shape)).length;
  const glowCount = parts.filter((p) => p.glow).length;
  const maxH = Math.max(...parts.map((p) => p.y + p.h));

  // Sample 2D lot footprint coverage on a 20x20 grid
  let covered = 0;
  const GX = 20;
  const GZ = 20;
  for (let ix = 0; ix < GX; ix++) {
    for (let iz = 0; iz < GZ; iz++) {
      const px = ((ix + 0.5) / GX) * dims.lotW;
      const pz = ((iz + 0.5) / GZ) * dims.lotD;
      if (parts.some((p) => px >= p.x && px <= p.x + p.w && pz >= p.z && pz <= p.z + p.d)) covered++;
    }
  }
  const footprintRatio = round2(covered / (GX * GZ));

  // Bilateral X-axis & Z-axis symmetry score in [0, 1]
  const symAxis = (axis) => {
    let matches = 0;
    for (const p of parts) {
      const mx = axis === 'x' ? dims.lotW - (p.x + p.w) : p.x;
      const mz = axis === 'z' ? dims.lotD - (p.z + p.d) : p.z;
      const hit = parts.some(
        (q) => q.shape === p.shape && Math.abs(q.y - p.y) <= 0.6 && Math.abs(q.h - p.h) <= 0.6 && Math.abs(q.x - mx) <= 0.8 && Math.abs(q.z - mz) <= 0.8,
      );
      if (hit) matches++;
    }
    return matches / parts.length;
  };
  const symmetryScore = round2(Math.max(symAxis('x'), symAxis('z')));
  const roofEjections = report ? report.displaced.filter((d) => d.roofEjected).length : 0;
  const droppedCount = report ? report.dropped.length : 0;

  // Composite architectural coherence score [0..1] (penalizes accidental roof ejections & degenerate 1-box piles)
  const richness = Math.min(1, parts.length / 10) * 0.3 + Math.min(1, shapes.size / 4) * 0.25 + symmetryScore * 0.25 + (hollowCount > 0 ? 0.12 : 0) + (glowCount > 0 ? 0.08 : 0);
  const penalty = Math.min(0.65, roofEjections * 0.14 + droppedCount * 0.1);
  const structuralScore = round2(Math.max(0, Math.min(1, richness - penalty)));

  // Showcase craft metrics (detects minimalist 2-4 block stubs vs. multi-tier articulated architecture)
  const multiSpan = dims.span[0] > 1 || dims.span[1] > 1;
  const blockCount = parts.filter((p) => p.shape === 'block').length;
  const blockOnlyRatio = round2(blockCount / parts.length);
  const meshCount = parts.filter((p) => isMesh(p.shape)).length;
  const hasPortal = hasWalkthroughPortal(form);
  // Cluster bottom & top elevations into distinct architectural tiers separated by >= 1.25 steps
  const elevs = [...new Set(parts.flatMap((p) => [Math.round(p.y * 2) / 2, Math.round((p.y + p.h) * 2) / 2]))].sort((a, b) => a - b);
  let verticalLayers = 0;
  let lastElev = -1e9;
  for (const e of elevs) {
    if (e - lastElev >= 1.25) {
      verticalLayers++;
      lastElev = e;
    }
  }
  const isMinimalSlab = Boolean(
    (multiSpan && parts.length < 8) ||
      (parts.length <= 3 && meshCount === 0) ||
      (parts.length <= 4 && blockOnlyRatio >= 0.75 && hollowCount === 0 && maxH <= 5.5),
  );
  const footBal = footprintRatio >= 0.18 && footprintRatio <= 0.82 ? 1.0 : footprintRatio < 0.18 ? footprintRatio / 0.18 : Math.max(0.25, (1 - footprintRatio) / 0.18);
  const craftRaw =
    Math.min(1, parts.length / 12) * 0.24 +
    Math.min(1, verticalLayers / 4) * 0.2 +
    (1 - blockOnlyRatio * 0.6) * 0.18 +
    (hollowCount > 0 || hasPortal ? 0.14 : 0) +
    (glowCount > 0 ? 0.06 : 0) +
    symmetryScore * 0.1 +
    footBal * 0.08 -
    (isMinimalSlab ? 0.28 : 0) -
    penalty;
  const craftScore = round2(Math.max(0, Math.min(1, craftRaw)));

  return {
    solidCount: parts.length,
    shapeVariety: shapes.size,
    hollowCount,
    glowCount,
    footprintRatio,
    maxHeightSteps: round2(maxH),
    symmetryScore,
    roofEjectionCount: roofEjections,
    droppedCount,
    structuralScore,
    verticalLayers,
    blockOnlyRatio,
    meshCount,
    hasPortal,
    isMinimalSlab,
    craftScore,
  };
}

/**
 * Compile an LLM answer into `{ form, diagnostics }` with closed-loop compiler feedback.
 */
export function compileForm(answer, opts = {}) {
  let raw = answer;
  if (typeof raw === 'string') {
    const i0 = raw.indexOf('{');
    const i1 = raw.lastIndexOf('}');
    if (i0 < 0 || i1 <= i0) return { form: null, diagnostics: { validJson: false, error: 'no JSON object found' } };
    try {
      raw = JSON.parse(raw.slice(i0, i1 + 1));
    } catch {
      return { form: null, diagnostics: { validJson: false, error: 'invalid JSON syntax' } };
    }
  }
  const inferredSpan = opts.span || (Array.isArray(raw?.span) ? normalizeSpan(raw.span) : [1, 1]);
  const inferredFine = Boolean(opts.fine || opts.v2 || raw?.fine === true || raw?.version === 2 || inferredSpan[0] > 1 || inferredSpan[1] > 1);
  const dims = canvasDims({ ...opts, span: inferredSpan, fine: inferredFine });

  const seen = new Set();
  const written = [];
  const macrosUsed = [];
  let lent = 0;
  let asked = 0;
  for (const p of Array.isArray(raw?.parts) ? raw.parts : []) {
    if (p?.shape === MADE && asked >= dims.maxMade) continue;
    const c = cleanPart(p, { model: opts.model || null, made: opts.made || null, span: dims.span, fine: dims.fine, tall: dims.tall });
    const key = c && JSON.stringify(c);
    if (!c || seen.has(key)) continue;
    if (c.shape === MODEL && ++lent > dims.maxBorrowed) continue;
    if (c.shape === MADE) asked++;
    if (MACROS.includes(c.shape)) macrosUsed.push(c.shape);
    seen.add(key);
    written.push(c);
    if (written.length >= dims.maxParts) break;
  }
  const expanded = written.flatMap((p) => expand(p, dims)).slice(0, dims.maxSolids);
  const report = settleWithReport(expanded, dims);
  if (!report.parts.length) {
    return { form: null, diagnostics: { validJson: true, error: 'no standing parts after compilation', displaced: [], dropped: report.dropped, grounded: [] } };
  }
  const hasMultiSpan = dims.span[0] > 1 || dims.span[1] > 1;
  const form = {
    parts: report.parts,
    solid: true,
    ...(hasMultiSpan ? { span: dims.span } : {}),
  };
  const metrics = evaluateFormMetrics(form, report, dims);
  return {
    form,
    diagnostics: {
      validJson: true,
      span: dims.span,
      fine: dims.fine,
      macrosUsed,
      displaced: report.displaced,
      dropped: report.dropped,
      grounded: report.grounded,
      metrics,
    },
  };
}

/** Legacy-compatible entry point returning `{ parts, solid }` or `null`. */
export function readForm(answer, opts = {}) {
  return compileForm(answer, opts).form;
}

/** Streamed partial parts preview while tokens are arriving. */
export function partialParts(text, opts = {}) {
  const dims = canvasDims(opts);
  const parts = [];
  for (const m of String(text || '').matchAll(/\{[^{}]*\}/g)) {
    try {
      const c = cleanPart(JSON.parse(m[0]), dims);
      if (c) parts.push(...expand(c, dims));
    } catch {
      // incomplete JSON fragment
    }
    if (parts.length >= dims.maxSolids) break;
  }
  return settle(parts.slice(0, dims.maxSolids), dims);
}

/** How tall a shape stands, in lot-width units (1.0 == 10 steps). */
export const formHeight = (form) => (form?.parts?.length ? Math.max(...form.parts.map((p) => p.y + p.h)) / LOT : 0);
