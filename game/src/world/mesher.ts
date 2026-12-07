// Turns one chunk of the heightfield into triangles. Pure: it runs in a worker and in tests.
// World axes follow three.js: x east, y up, z south (so north is -z).

import { COVER, COVER_COLOURS, COVER_PATTERNS, DIRT_COLOUR, GRASS_COLOUR, type Grid, STEP_M, SUB, UNKNOWN_ROCK_COLOUR, WATER_COLOUR, blockHeight, carveIndex, carveLevel, cellHash } from "./blocks";
import { PATTERN } from "./rockPattern";
import { treeAt } from "./treeplaces";

/** Chunk size in scenario cells. */
export const CHUNK = 32;
const SKIRT_M = 30;
/** White water where a stream falls over a step. */
const FOAM = 0xc4dbe6;
/** How deep the water stands over the bank, seen from the side. */
const WATER_SKIN_M = 1.2;

export interface ChunkMesh {
  positions: Float32Array;
  normals: Float32Array;
  colours: Float32Array;
  /** Surface pattern of each vertex (see rockPattern.ts). */
  patterns: Float32Array;
  indices: Uint32Array;
}

class Builder {
  positions: number[] = [];
  normals: number[] = [];
  colours: number[] = [];
  patterns: number[] = [];
  indices: number[] = [];

  /** A quad a-b-c-d (any winding) that must face along `normal`. */
  quad(a: number[], b: number[], c: number[], d: number[], normal: [number, number, number], colour: number, shade = 1, pattern = 0): void {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    const facing = (uy * vz - uz * vy) * normal[0] + (uz * vx - ux * vz) * normal[1] + (ux * vy - uy * vx) * normal[2];
    const corners = facing >= 0 ? [a, b, c, d] : [a, d, c, b];
    const base = this.positions.length / 3;
    const r = (((colour >> 16) & 255) / 255) * shade, g = (((colour >> 8) & 255) / 255) * shade, bl = ((colour & 255) / 255) * shade;
    for (const p of corners) {
      this.positions.push(p[0]!, p[1]!, p[2]!);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.colours.push(r, g, bl);
      this.patterns.push(pattern);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** An axis-aligned box standing on y0, for bushes. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, colour: number, pattern = 0): void {
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], colour, 1, pattern);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], colour, 0.85, pattern);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], colour, 0.85, pattern);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], colour, 0.75, pattern);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], colour, 0.75, pattern);
  }

  finish(): ChunkMesh {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colours: new Float32Array(this.colours),
      patterns: new Float32Array(this.patterns),
      indices: new Uint32Array(this.indices),
    };
  }
}

/** Halfway between two colours. */
export function mix(a: number, b: number): number {
  const half = (shift: number) => ((((a >> shift) & 255) + ((b >> shift) & 255)) >> 1) << shift;
  return half(16) | half(8) | half(0);
}

/** Surface pattern of a cell: its cover's, or its rock's where the rock is bare. */
export function topPattern(grid: Grid, ix: number, iy: number): number {
  const i = ix + grid.nx * iy;
  const cover = grid.cover[i]!;
  if (grid.grass?.[i]) return COVER_PATTERNS[COVER.vegetation]!;
  if (cover !== COVER.rock) return COVER_PATTERNS[cover] ?? 0;
  const unit = grid.rock[i]!;
  return unit >= 0 ? (grid.unitPatterns?.[unit] ?? 0) : COVER_PATTERNS[COVER.scree]!;
}

/** Smooth value noise in [0, 1): the hashes of a lattice, eased in between. */
function smoothNoise(x: number, y: number, salt: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = cellHash(x0, y0, salt), b = cellHash(x0 + 1, y0, salt), c = cellHash(x0, y0 + 1, salt), d = cellHash(x0 + 1, y0 + 1, salt);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Patches of the ground a few tens of metres across, by environment: dry grass, meadow, bare earth, stony ground. */
const PATCHES: Record<string, number[]> = {
  temperate: [0xcdb56a, 0x79a83c, 0x9c6b45, 0xaaa395, 0xb59a5a],
  desert: [0xdcbb88, 0xc98a5c, 0xebdfc4, 0x9e907c, 0xb7764e],
  forest: [0x4a7a35, 0x6b5a3a, 0x8a9a5a, 0x3d6430, 0x7a6a40],
};

/**
 * The ground's colour shifts every few tens of metres, as real ground does: patches of dry grass, meadow,
 * bare earth or stones over soil, gravel and scree. Rock, stains and fault zones keep their colours: they are
 * what the student reads.
 */
export function groundPatch(grid: Grid, ix: number, iy: number, xm: number, ym: number, colour: number): number {
  const i = ix + grid.nx * iy, cover = grid.cover[i]!;
  if (cover === COVER.rock || cover === COVER.faultZone || (grid.stain?.[i] ?? -1) >= 0) return colour;
  const v = 0.65 * smoothNoise(xm / 32, ym / 32, 5) + 0.35 * smoothNoise(xm / 13, ym / 13, 9);
  const amount = Math.min(0.55, Math.max(0, (v - 0.42) * 2));
  if (amount <= 0) return colour;
  const palette = PATCHES[grid.environment ?? "temperate"] ?? PATCHES.temperate!;
  const target = palette[Math.floor(smoothNoise(xm / 55, ym / 55, 17) * palette.length * 0.999)]!;
  const channel = (shift: number) => Math.round(((colour >> shift) & 255) * (1 - amount) + ((target >> shift) & 255) * amount) << shift;
  return channel(16) | channel(8) | channel(0);
}

/** Rotten, ochre rock under the soil, and the rock under it, of a colour that does not give the unit away. */
const SAPROLITE = 0xb08250, BEDROCK = 0x8e8577;
/** The rust brown of iron oxides that coats weathered rock. */
const OXIDE = 0xa5643a;
/** Share of the oxide colour on rock that has always been in the air. */
const WEATHERED = 0.32;
/** Share of the oxide colour at this depth under the old ground surface: the rind fades over two blocks. */
export function weathering(depth: number): number {
  return depth < 0.1 ? WEATHERED : depth < STEP_M + 0.1 ? 0.2 : depth < 2 * STEP_M + 0.1 ? 0.08 : 0;
}
export function oxidize(colour: number, share: number): number {
  if (share <= 0) return colour;
  const channel = (shift: number) => Math.round(((colour >> shift) & 255) * (1 - share) + ((OXIDE >> shift) & 255) * share) << shift;
  return channel(16) | channel(8) | channel(0);
}

export function topColour(grid: Grid, ix: number, iy: number): number {
  const i = ix + grid.nx * iy;
  const stain = grid.stain?.[i] ?? -1;
  if (stain >= 0) return stain;
  if (grid.grass?.[i]) return GRASS_COLOUR[grid.environment ?? "temperate"];
  const cover = grid.cover[i]!;
  const colours = grid.coverColours ?? COVER_COLOURS;
  if (cover !== COVER.rock) return colours[cover] ?? colours[COVER.soil]!;
  const unit = grid.rock[i]!;
  return unit >= 0 ? grid.unitColours[unit]! : UNKNOWN_ROCK_COLOUR;
}

/**
 * Mesh of the cells [cx0, cx0 + CHUNK) x [cy0, cy0 + CHUNK), clipped to the grid, with each cell drawn
 * as sub x sub blocks.
 */
export function buildChunk(grid: Grid, cx0: number, cy0: number, sub: number): ChunkMesh {
  const { nx, ny } = grid;
  const size = grid.cell / sub;
  const bx0 = cx0 * sub, by0 = cy0 * sub;
  const bx1 = Math.min(cx0 + CHUNK, nx) * sub, by1 = Math.min(cy0 + CHUNK, ny) * sub;
  const out = new Builder();
  if (bx1 <= bx0 || by1 <= by0) return out.finish(); // the chunk lies outside the grid
  // Heights of the chunk's blocks and of one ring around it, for the side faces.
  const w = bx1 - bx0 + 2;
  const heights = new Float32Array(w * (by1 - by0 + 2));
  const origin = new Float32Array(w * (by1 - by0 + 2));
  /** Water that ran into broken blocks: the level of its surface, by block of the chunk and its ring. */
  const pool = new Map<number, number>();
  for (let by = by0 - 1; by <= by1; by++) {
    for (let bx = bx0 - 1; bx <= bx1; bx++) {
      const inside = bx >= 0 && bx < nx * sub && by >= 0 && by < ny * sub;
      const k = bx - bx0 + 1 + w * (by - by0 + 1);
      heights[k] = inside ? blockHeight(grid, bx, by, sub) : Number.NaN;
      // The top before any digging: weathering reaches down from it.
      origin[k] = heights[k]! + (inside && sub === SUB ? (grid.dug?.[bx + nx * SUB * by] ?? 0) * STEP_M : 0);
      // Water that ran into a broken block stands above its bed: the walls of the hole still go down to the bed.
      const level = inside && sub === SUB ? grid.flood?.get(bx + nx * SUB * by) : undefined;
      if (level !== undefined && level > heights[k]!) pool.set(k, level);
    }
  }
  // Blocks carved out below the tops of their columns (niches and tunnels), by block of the chunk and its ring.
  const carved = new Map<number, Set<number>>();
  if (sub === SUB && grid.carved?.size) {
    const wide = nx * SUB;
    for (const key of grid.carved) {
      const index = carveIndex(key), bx = index % wide, by = Math.floor(index / wide);
      if (bx < bx0 - 1 || bx > bx1 || by < by0 - 1 || by > by1) continue;
      const k = bx - bx0 + 1 + w * (by - by0 + 1);
      let set = carved.get(k);
      if (!set) carved.set(k, (set = new Set()));
      set.add(carveLevel(key));
    }
  }
  /** The parts of [low, high] that are not carved out at block k. */
  const solidSpans = (k: number, low: number, high: number): [number, number][] => {
    const holes = carved.get(k);
    if (!holes) return [[low, high]];
    const spans: [number, number][] = [];
    let from = low;
    for (let level = Math.floor(low / STEP_M + 1e-6); level * STEP_M < high - 1e-6; level++) {
      if (!holes.has(level)) continue;
      const a = Math.max(level * STEP_M, low), b = Math.min((level + 1) * STEP_M, high);
      if (a > from + 1e-6) spans.push([from, a]);
      from = Math.max(from, b);
    }
    if (high > from + 1e-6) spans.push([from, high]);
    return spans;
  };
  const sides: [number, number, [number, number, number]][] = [
    [1, 0, [1, 0, 0]],
    [-1, 0, [-1, 0, 0]],
    [0, 1, [0, 0, -1]], // north is -z
    [0, -1, [0, 0, 1]],
  ];
  for (let by = by0; by < by1; by++) {
    for (let bx = bx0; bx < bx1; bx++) {
      const ix = Math.floor(bx / sub), iy = Math.floor(by / sub);
      const i = ix + nx * iy;
      const k = bx - bx0 + 1 + w * (by - by0 + 1);
      const h = heights[k]!;
      const x0 = bx * size, x1 = x0 + size;
      const z0 = -by * size, z1 = z0 - size; // z0 south edge, z1 north edge
      const tree = treeAt(grid, ix, iy);
      // The ground under a crown lies in its shade.
      const shade = (0.93 + 0.14 * cellHash(bx, by, sub)) * (tree ? 0.74 : 1);
      const wet = grid.river?.[i] ?? 0;
      // Water over the bed of a stream; where it steps down, it falls over the step as a little cascade.
      const top = wet ? WATER_COLOUR[grid.environment] : groundPatch(grid, ix, iy, (bx + 0.5) * size, (by + 0.5) * size, topColour(grid, ix, iy));
      const pattern = wet ? PATTERN.water : topPattern(grid, ix, iy);
      const cover = grid.cover[i]!;
      // Bare rock weathers: a rind of iron oxides on what has been in the air, fresh colour a few metres in.
      const rocky = !wet && cover === COVER.rock && grid.rock[i]! >= 0 && (grid.stain?.[i] ?? -1) < 0;
      out.quad([x0, h, z0], [x1, h, z0], [x1, h, z1], [x0, h, z1], [0, 1, 0], rocky ? oxidize(top, weathering(origin[k]! - h)) : top, wet ? 1 : shade, pattern);

      const bare = wet > 0 || cover === COVER.rock || cover === COVER.alluvium || cover === COVER.faultZone;
      const wall = wet ? FOAM : bare ? top : mix(top, grid.dirtColour ?? DIRT_COLOUR);
      const wallShade = wet ? 1.15 : shade; // the white water of a fall catches the light
      const wallPattern = bare ? pattern : COVER_PATTERNS[COVER.soil]!;
      const bank = wet ? mix(topColour(grid, ix, iy), grid.dirtColour ?? DIRT_COLOUR) : 0;
      for (const [dx, dy, normal] of sides) {
        const k2 = k + dx + w * dy;
        const neighbour = wet ? (pool.get(k2) ?? heights[k2]!) : heights[k2]!;
        const low = Number.isNaN(neighbour) ? h - SKIRT_M : neighbour;
        if (low >= h) continue;
        const a = dx !== 0 ? (dx > 0 ? x1 : x0) : dy > 0 ? z1 : z0;
        const face = (y0: number, y1: number, colour: number, faceShade: number, facePattern: number, lift = 0) => {
          const p = a + (dx !== 0 ? normal[0] : normal[2]) * lift;
          if (dx !== 0) out.quad([p, y0, z0], [p, y0, z1], [p, y1, z1], [p, y1, z0], normal, colour, faceShade * 0.8, facePattern);
          else out.quad([x0, y0, p], [x1, y0, p], [x1, y1, p], [x0, y1, p], normal, colour, faceShade * 0.72, facePattern);
        };
        if (!wet) {
          for (const [a0, a1] of solidSpans(k, low, h)) {
            if (!rocky) {
              // Under soil, a dug face shows the profile: soil, then rotten, ochre rock (saprolite), then rock.
              const opened0 = Math.min(Number.isNaN(origin[k2]!) ? low : origin[k2]!, a1), top1 = origin[k]!;
              if (bare || sub !== SUB || opened0 <= a0 + 1e-6) {
                face(a0, a1, wall, wallShade, wallPattern);
                continue;
              }
              if (a1 > opened0 + 1e-6) face(Math.max(a0, opened0), a1, wall, wallShade, wallPattern);
              let y = Math.min(a1, opened0);
              for (const [cut, colour, pat] of [[top1 - STEP_M, wall, wallPattern], [top1 - 2 * STEP_M, SAPROLITE, COVER_PATTERNS[COVER.scree] ?? 0], [Number.NEGATIVE_INFINITY, BEDROCK, COVER_PATTERNS[COVER.scree] ?? 0]] as const) {
                const bottom = Math.max(a0, cut);
                if (y > bottom + 1e-6) face(bottom, y, colour, wallShade, pat);
                y = Math.min(y, bottom);
                if (y <= a0 + 1e-6) break;
              }
              continue;
            }
            // Above the neighbour's old top the face was always in the air; below it, digging opened it.
            const opened = Math.min(Number.isNaN(origin[k2]!) ? low : origin[k2]!, a1), top0 = origin[k]!;
            if (a1 > opened + 1e-6) face(Math.max(a0, opened), a1, oxidize(wall, WEATHERED), wallShade, wallPattern);
            // One face per block of the old column, so a block keeps its colour (and its vein) however deep the
            // hole beside it goes: digging further only adds blocks below, never repaints the ones above.
            let y = Math.min(a1, opened);
            for (let n = 1; y > a0 + 1e-6; n++) {
              const bottom = Math.max(a0, top0 - n * STEP_M), blockTop = top0 - (n - 1) * STEP_M;
              if (y > bottom + 1e-6) {
                const depth = top0 - (blockTop - STEP_M / 2);
                face(bottom, y, oxidize(wall, weathering(depth)), wallShade, wallPattern);
                // Now and then a vein crosses the fresh rock: quartz, calcite, or the green of copper.
                const v = cellHash(bx * 4 + dx + 7, by * 4 + dy + 7, n + 50);
                const mid = blockTop - STEP_M * (0.25 + 0.5 * cellHash(bx, by, n + 61));
                if (depth > STEP_M && v < 0.16 && mid - 0.14 >= bottom && mid + 0.14 <= y)
                  face(mid - 0.14, mid + 0.14, v < 0.015 ? 0x2fa38a : v < 0.05 ? 0xe9dcbc : 0xf2f1ea, wallShade * 1.15, 0, 0.03);
              }
              y = Math.min(y, bottom);
              if (n > 400) break;
            }
          }
          continue;
        }
        // Water seen from the side: blue water over a step down into more water (a little cascade, whiter),
        // or a skin of water over the bank of earth and stones where the ground beside is dry and lower.
        const bx2 = bx + dx, by2 = by + dy;
        const inside2 = bx2 >= 0 && bx2 < nx * sub && by2 >= 0 && by2 < ny * sub;
        const wet2 = inside2 && (!!grid.river?.[Math.floor(bx2 / sub) + nx * Math.floor(by2 / sub)] || pool.has(k2));
        if (wet2) face(low, h, mix(top, FOAM), 1.2, PATTERN.water);
        else {
          const skin = Math.max(low, h - WATER_SKIN_M);
          face(skin, h, top, 1.1, PATTERN.water);
          if (skin > low) face(low, skin, bank, shade, COVER_PATTERNS[COVER.alluvium] ?? wallPattern);
        }
      }

      // A pool in a broken block: its surface, seen from above and from under the water, and its edge where
      // the water beside stands lower.
      const water = pool.get(k);
      if (water !== undefined) {
        const blue = WATER_COLOUR[grid.environment];
        out.quad([x0, water, z0], [x1, water, z0], [x1, water, z1], [x0, water, z1], [0, 1, 0], blue, 1, PATTERN.water);
        out.quad([x0, water, z1], [x1, water, z1], [x1, water, z0], [x0, water, z0], [0, -1, 0], blue, 0.7, PATTERN.water);
        for (const [dx, dy, normal] of sides) {
          const k2 = k + dx + w * dy;
          const beside = pool.get(k2) ?? heights[k2]!;
          if (Number.isNaN(beside) || beside >= water - 1e-6) continue;
          const y0 = Math.max(beside, h), a = dx !== 0 ? (dx > 0 ? x1 : x0) : dy > 0 ? z1 : z0;
          if (dx !== 0) out.quad([a, y0, z0], [a, y0, z1], [a, water, z1], [a, water, z0], normal, mix(blue, FOAM), 1.1, PATTERN.water);
          else out.quad([x0, y0, a], [x1, y0, a], [x1, water, a], [x0, water, a], normal, mix(blue, FOAM), 1.0, PATTERN.water);
        }
      }

      // The inside of the holes carved into this column: floor, roof and the rock around them, in shadow.
      const holes = carved.get(k);
      if (holes) {
        const unit = grid.rock[i]!;
        const deep = unit >= 0 ? grid.unitColours[unit]! : mix(topColour(grid, ix, iy), grid.dirtColour ?? DIRT_COLOUR);
        const deepPattern = unit >= 0 ? (grid.unitPatterns?.[unit] ?? 0) : COVER_PATTERNS[COVER.soil]!;
        for (const level of holes) {
          const y0 = level * STEP_M, y1 = y0 + STEP_M;
          if (y1 > h + 1e-6) continue; // above the top: broken from above since
          const rind = unit >= 0 ? weathering(origin[k]! - (y0 + y1) / 2) : 0; // fresh rock a few metres in
          const inner = oxidize(deep, rind);
          if (!holes.has(level - 1)) out.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, 1, 0], inner, 0.62, deepPattern);
          if (y1 < h - 1e-6 && !holes.has(level + 1)) out.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, -1, 0], inner, 0.4, deepPattern);
          for (const [dx, dy, normal] of sides) {
            const k2 = k + dx + w * dy;
            const top2 = heights[k2]!;
            if (Number.isNaN(top2) || carved.get(k2)?.has(level)) continue;
            const b = Math.min(y1, top2);
            if (b <= y0 + 1e-6) continue; // open to the air on that side: the hole's mouth
            const inward: [number, number, number] = [-normal[0], -normal[1], -normal[2]];
            const a = dx !== 0 ? (dx > 0 ? x1 : x0) : dy > 0 ? z1 : z0;
            const ix2 = Math.floor((bx + dx) / sub), iy2 = Math.floor((by + dy) / sub), unit2 = grid.rock[ix2 + nx * iy2] ?? -1;
            const colour2 = unit2 >= 0 ? oxidize(grid.unitColours[unit2]!, rind) : inner;
            const pattern2 = unit2 >= 0 ? (grid.unitPatterns?.[unit2] ?? 0) : deepPattern;
            if (dx !== 0) out.quad([a, y0, z0], [a, y0, z1], [a, b, z1], [a, b, z0], inward, colour2, 0.5, pattern2);
            else out.quad([x0, y0, a], [x1, y0, a], [x1, b, a], [x0, b, a], inward, colour2, 0.46, pattern2);
          }
        }
      }

      // Up close, the small plants and stones of the ground: grass, flowers, shrubs, cacti and boulders.
      // A broken block loses its plants: they went with the soil that held them.
      const wide = nx * SUB, dugCell = (cx: number, cy: number) => {
        if (!grid.dug) return false;
        for (let k = 0; k < SUB; k++) for (let m = 0; m < SUB; m++) if (grid.dug[cx * SUB + m + wide * (cy * SUB + k)]) return true;
        return false;
      };
      const broken = sub === SUB ? !!grid.dug?.[bx + wide * by] : dugCell(ix, iy);
      if (grid.decor && sub === SUB && !wet && water === undefined && !tree && !holes && !broken) decorate(out, grid, cover, bx, by, x0, z0, size, h, !!grid.grass?.[i]);

      // One bush on some vegetated cells, drawn with the cell's first block.
      if (cover === COVER.vegetation && !tree && !wet && bx % sub === 0 && by % sub === 0 && cellHash(ix, iy, 11) < 0.45 && !dugCell(ix, iy)) {
        const s = grid.cell * (0.22 + 0.18 * cellHash(ix, iy, 12));
        const px = x0 + (size - s) * cellHash(ix, iy, 13), pz = z0 - (size - s) * cellHash(ix, iy, 14);
        if (s <= size) out.box(px, px + s, h, h + 1.5 + 2.0 * cellHash(ix, iy, 15), pz - s, pz, 0x4f7340, COVER_PATTERNS[COVER.vegetation]);
      }
    }
  }
  return out.finish();
}

const TUFT: Record<string, number[]> = { temperate: [0x6f9a4a, 0x86a957, 0x5d8a3e], desert: [0xb8a466, 0xa89a5c, 0xc4b27a], forest: [0x4f7d3a, 0x5f8f45, 0x3f6a30] };
const FLOWERS = [0xe8d23a, 0xd94f6b, 0xf2f2f2, 0x9b6fd6, 0xf08a2b, 0xe85d3a, 0xc2185b];
/** The desierto florido: pata de guanaco magenta, añañuca red, suspiro lilac, yellow. */
const DESERT_FLOWERS = [0xd6247a, 0xe0306a, 0xb57fd6, 0xf2c230, 0xf2f2f2];
/** Bushes of the matorral: boldo, litre, quillay greens. */
const SHRUBS = [0x4f7340, 0x5b7d3c, 0x6a8547, 0x456b3e];

/**
 * Decoration of one near block, chosen by a hash so it never changes: tufts of grass, flowers, shrubs, a cactus
 * in the desert, boulders on scree. Only boxes, a few per block, so the meshes stay light.
 */
function decorate(out: Builder, grid: Grid, cover: number, bx: number, by: number, x0: number, z0: number, size: number, h: number, grass: boolean): void {
  const env = grid.environment ?? "temperate";
  const r = cellHash(bx, by, 21), q = (salt: number) => cellHash(bx, by, salt);
  const green = cover === COVER.vegetation || grass;
  const soil = cover === COVER.soil, scree = cover === COVER.scree, rock = cover === COVER.rock, gravel = cover === COVER.alluvium;
  const at = (salt: number, margin: number) => [x0 + margin + (size - 2 * margin) * q(salt), z0 - margin - (size - 2 * margin) * q(salt + 1)] as const;

  // The ground layer: clumps of grass (coirón in the dry north), several to a block where the land is green.
  // Lush and bare stretches alternate every few tens of metres: meadows with flowers, stony and dry ground.
  const lush = smoothNoise(x0 / 40, -z0 / 40, 23);
  const many = green ? 3 + Math.floor(4 * q(29)) : soil ? (env === "desert" ? (q(29) < 0.35 ? 1 : 0) : 1 + Math.floor(3 * q(29))) : gravel || scree ? (q(29) < 0.3 ? 1 : 0) : rock ? (q(29) < 0.12 ? 1 : 0) : 0;
  const clumps = Math.round(many * (0.3 + 1.4 * lush));
  const palette = TUFT[env] ?? TUFT.temperate!;
  for (let t = 0; t < clumps; t++) {
    const [px, pz] = at(30 + t * 3, 0.4), tall = 0.35 + 0.65 * q(32 + t * 3), w = 0.05 + 0.04 * q(40 + t);
    const colour = palette[Math.floor(q(41 + t) * palette.length)]!;
    const lean = (q(46 + t) - 0.5) * 0.25;
    out.box(px - w, px + w, h, h + tall, pz - 0.28, pz + 0.28, colour, PATTERN_GRASS);
    out.box(px - 0.28 + lean, px + 0.28 + lean, h, h + tall * 0.8, pz - w, pz + w, colour, PATTERN_GRASS);
  }

  // One larger plant or stone to some blocks, by environment and ground.
  const desert = env === "desert", forest = env === "forest";
  const shares: [string, number][] = [
    ["flowers", (desert ? (soil || gravel ? 0.07 : 0.01) : green ? 0.22 : soil ? 0.08 : 0) * (lush > 0.7 ? 2.6 : lush < 0.35 ? 0.3 : 1)],
    ["shrub", desert ? (soil || scree || gravel ? 0.08 : 0) : soil ? 0.09 : green ? 0.06 : 0],
    ["cactus", desert && (soil || scree) ? 0.04 : !desert && !forest && (rock || scree) ? 0.03 : 0],
    ["chagual", !desert && !forest && (rock || scree || soil) ? 0.025 : 0],
    ["llareta", desert && (rock || scree) ? 0.06 : 0],
    ["fern", forest && (green || soil) ? 0.22 : 0],
    ["nalca", forest && (green || soil) ? 0.035 : 0],
    ["boulder", (scree ? 0.16 : gravel ? 0.09 : rock ? 0.04 : soil ? 0.02 : 0) * (lush < 0.3 ? 2.5 : 1)],
  ];
  let edge = 0, kind = "";
  for (const [name, share] of shares) if (r < (edge += share)) { kind = name; break; }
  if (kind === "flowers") {
    // Desierto florido in the north (pata de guanaco, añañuca), mixed colours elsewhere.
    const colours = desert ? DESERT_FLOWERS : FLOWERS;
    const n = 3 + Math.floor(3 * q(49));
    for (let t = 0; t < n; t++) {
      const [px, pz] = at(50 + t * 3, 0.5), tall = 0.3 + 0.45 * q(52 + t * 3), petal = 0.11 + 0.05 * q(53 + t * 3);
      out.box(px - 0.035, px + 0.035, h, h + tall, pz - 0.035, pz + 0.035, 0x4f7d3a);
      out.box(px - petal, px + petal, h + tall, h + tall + 0.14, pz - petal, pz + petal, colours[Math.floor(q(60 + t) * colours.length)]!);
    }
  } else if (kind === "shrub") {
    // Matorral: a rounded bush of two or three lumps, sometimes with berries.
    const [px, pz] = at(70, 1.4), wide = 0.9 + 0.8 * q(72), tall = 1 + 1.2 * q(73);
    const colour = desert ? 0x8a8f5a : SHRUBS[Math.floor(q(74) * SHRUBS.length)]!;
    out.box(px - wide, px + wide, h, h + tall, pz - wide * 0.8, pz + wide * 0.8, colour, PATTERN_GRASS);
    out.box(px - wide * 0.6, px + wide * 0.7, h + tall * 0.6, h + tall * 1.35, pz - wide * 0.6, pz + wide * 0.5, colour, PATTERN_GRASS);
    if (q(75) < 0.5) out.box(px + wide * 0.2, px + wide * 1.2, h, h + tall * 0.7, pz + wide * 0.2, pz + wide * 1.1, colour, PATTERN_GRASS);
    if (!desert && q(76) < 0.3) for (let t = 0; t < 3; t++) {
      const bxp = px + (q(77 + t) - 0.5) * wide * 1.6, bzp = pz + (q(80 + t) - 0.5) * wide * 1.2, by0 = h + tall * (0.5 + 0.6 * q(83 + t));
      out.box(bxp - 0.1, bxp + 0.1, by0, by0 + 0.2, bzp - 0.1, bzp + 0.1, 0xb8243a); // maqui or rosa mosqueta berries
    }
  } else if (kind === "cactus") {
    // A quisco: a ribbed green column with one or two arms, a red flower on top now and then.
    const [px, pz] = at(80, 1.2), tall = 3 + 2.5 * q(81), side = q(82) < 0.5 ? -1 : 1;
    out.box(px - 0.4, px + 0.4, h, h + tall, pz - 0.4, pz + 0.4, 0x5c8a4a);
    out.box(px + side * 0.4, px + side * 1.3, h + tall * 0.45, h + tall * 0.45 + 0.6, pz - 0.3, pz + 0.3, 0x5c8a4a);
    out.box(px + side * 0.9 - 0.3, px + side * 0.9 + 0.3, h + tall * 0.45, h + tall * 0.8, pz - 0.3, pz + 0.3, 0x5c8a4a);
    if (q(84) < 0.5) {
      out.box(px - side * 1.2, px - side * 0.4, h + tall * 0.3, h + tall * 0.3 + 0.5, pz - 0.28, pz + 0.28, 0x5c8a4a);
      out.box(px - side * 0.95 - 0.28, px - side * 0.95 + 0.28, h + tall * 0.3, h + tall * 0.6, pz - 0.28, pz + 0.28, 0x5c8a4a);
    }
    if (q(85) < 0.35) out.box(px - 0.25, px + 0.25, h + tall, h + tall + 0.3, pz - 0.25, pz + 0.25, 0xe0485a);
  } else if (kind === "chagual") {
    // A chagual (Puya): a rosette of grey-green spiny leaves and, some years, a tall spike of yellow-green flowers.
    const [px, pz] = at(86, 1.3), s = 0.8 + 0.5 * q(87);
    out.box(px - s, px + s, h, h + 0.7, pz - s * 0.35, pz + s * 0.35, 0x7f9a7a);
    out.box(px - s * 0.35, px + s * 0.35, h, h + 0.8, pz - s, pz + s, 0x7f9a7a);
    out.box(px - s * 0.7, px + s * 0.7, h, h + 1, pz - s * 0.7, pz + s * 0.7, 0x93ab8a);
    if (q(88) < 0.6) {
      const spike = 2.5 + 2 * q(89);
      out.box(px - 0.12, px + 0.12, h + 1, h + 1 + spike, pz - 0.12, pz + 0.12, 0x6e7d4a);
      out.box(px - 0.45, px + 0.45, h + 1 + spike * 0.55, h + 1 + spike, pz - 0.45, pz + 0.45, 0xc9d14a);
    }
  } else if (kind === "llareta") {
    // A llareta: a hard, bright green cushion that grows over the rocks of the high Andes.
    const [px, pz] = at(90, 1.2), s = 0.8 + 1.1 * q(91);
    out.box(px - s, px + s, h, h + s * 0.5, pz - s * 0.85, pz + s * 0.8, 0x7fae3a, PATTERN_GRASS);
    out.box(px - s * 0.6, px + s * 0.7, h + s * 0.3, h + s * 0.75, pz - s * 0.5, pz + s * 0.55, 0x8fbf45, PATTERN_GRASS);
  } else if (kind === "fern") {
    // Ferns of the southern forest: fronds fanning out from the ground.
    const [px, pz] = at(92, 1), s = 0.8 + 0.6 * q(93);
    for (let t = 0; t < 4; t++) {
      const a = (t / 4) * Math.PI + q(94) * 0.6, cx = Math.cos(a) * s * 0.55, cz = Math.sin(a) * s * 0.55;
      out.box(px + cx - 0.15 - Math.abs(cx) * 0.6, px + cx + 0.15 + Math.abs(cx) * 0.6, h, h + 0.5 + 0.4 * q(95 + t), pz + cz - 0.15 - Math.abs(cz) * 0.6, pz + cz + 0.15 + Math.abs(cz) * 0.6, 0x3f8a3a, PATTERN_GRASS);
    }
  } else if (kind === "nalca") {
    // A nalca: thick red stalks under huge round leaves.
    const [px, pz] = at(96, 1.6), tall = 1.6 + 0.8 * q(97);
    for (let t = 0; t < 3; t++) {
      const ox = (q(98 + t) - 0.5) * 1.4, oz = (q(101 + t) - 0.5) * 1.4, leaf = 0.9 + 0.4 * q(104 + t), top = h + tall * (0.8 + 0.3 * q(107 + t));
      out.box(px + ox - 0.09, px + ox + 0.09, h, top, pz + oz - 0.09, pz + oz + 0.09, 0x8a3a2a);
      out.box(px + ox - leaf, px + ox + leaf, top, top + 0.15, pz + oz - leaf, pz + oz + leaf, 0x3c7a2e, PATTERN_GRASS);
    }
  } else if (kind === "boulder") {
    const [px, pz] = at(110, 1.2), s = 0.5 + 0.9 * q(111);
    const unit = grid.rock[Math.floor(bx / SUB) + grid.nx * Math.floor(by / SUB)]!;
    const colour = unit >= 0 ? grid.unitColours[unit]! : 0x8d8d86;
    out.box(px - s, px + s, h, h + s * (0.9 + 0.5 * q(112)), pz - s * 0.8, pz + s * 0.9, colour);
    if (q(113) < 0.4) out.box(px + s * 0.6, px + s * 1.4, h, h + s * 0.6, pz - s * 0.2, pz + s * 0.6, colour);
  }
}
const PATTERN_GRASS = COVER_PATTERNS[COVER.vegetation] ?? 0;

/**
 * A stand-in for the inside of a block just broken: its floor and the faces of the blocks around it, drawn at
 * once on the main thread while the chunk is meshed again, so the student never looks into the empty
 * background through a hole dug fast.
 */
export function holePlug(grid: Grid, index: number): ChunkMesh {
  const out = new Builder();
  const wide = grid.nx * SUB, bx = index % wide, by = Math.floor(index / wide), size = grid.cell / SUB;
  const x0 = bx * size, x1 = x0 + size, z0 = -by * size, z1 = z0 - size;
  const floor = blockHeight(grid, bx, by, SUB);
  // The block just broken was this many blocks under the old ground: its walls take the colour the full mesh will
  // give them there (the rusty rind fading, or soil, saprolite and rock under soil).
  const steps = grid.dug?.[index] ?? 1, depth = (steps - 0.5) * STEP_M;
  const colourAt = (cx: number, cy: number) => {
    const ix = Math.floor(cx / SUB), iy = Math.floor(cy / SUB), i = ix + grid.nx * iy;
    const unit = grid.rock[i] ?? -1;
    if (grid.cover[i] === COVER.rock && unit >= 0) return oxidize(grid.unitColours[unit]!, weathering(depth));
    return steps <= 1 ? mix(topColour(grid, ix, iy), grid.dirtColour ?? DIRT_COLOUR) : steps === 2 ? SAPROLITE : BEDROCK;
  };
  out.quad([x0, floor, z0], [x1, floor, z0], [x1, floor, z1], [x0, floor, z1], [0, 1, 0], colourAt(bx, by), 0.62, 0);
  const sides: [number, number, [number, number, number]][] = [[1, 0, [-1, 0, 0]], [-1, 0, [1, 0, 0]], [0, 1, [0, 0, 1]], [0, -1, [0, 0, -1]]];
  for (const [dx, dy, inward] of sides) {
    const nbx = bx + dx, nby = by + dy;
    if (nbx < 0 || nby < 0 || nbx >= wide || nby >= grid.ny * SUB) continue;
    // Only the band this blow opened: above it the chunk already shows the wall, and a second face there flickers.
    const top = Math.min(blockHeight(grid, nbx, nby, SUB), floor + STEP_M);
    if (top <= floor + 1e-6) continue;
    const a = dx !== 0 ? (dx > 0 ? x1 : x0) : dy > 0 ? z1 : z0, colour = colourAt(nbx, nby);
    if (dx !== 0) out.quad([a, floor, z0], [a, floor, z1], [a, top, z1], [a, top, z0], inward, colour, 0.5, 0);
    else out.quad([x0, floor, a], [x1, floor, a], [x1, top, a], [x0, top, a], inward, colour, 0.46, 0);
  }
  return out.finish();
}
