// Where trees stand: shared by the trees (trees.ts) and the mesher, which shades the ground under them.
// Kept free of three.js, as the mesher runs in a worker.

import { COVER, type Grid, cellHash } from "./blocks";

export type Species = "pine" | "eucalyptus" | "native" | "sclerophyll" | "espino";

/** The stand a forest cell belongs to: planted pine, planted eucalyptus or native forest, in blocks of 8 to 14 cells. */
export function stand(ix: number, iy: number): Species {
  const size = 8 + Math.floor(6 * cellHash(Math.floor(ix / 24), Math.floor(iy / 24), 31));
  const v = cellHash(Math.floor(ix / size), Math.floor(iy / size), 21);
  return v < 0.34 ? "pine" : v < 0.5 ? "eucalyptus" : "native";
}

/** Whether a tree stands on this cell. The mesher reads it too, to shade the ground under the canopy. */
export function treeAt(grid: Pick<Grid, "cover" | "nx" | "environment" | "river">, ix: number, iy: number): boolean {
  const i = ix + grid.nx * iy, cover = grid.cover[i];
  if (grid.river?.[i]) return false;
  // Trees along the streams: the bosque de galería of the quebradas, even in the desert (chañar, algarrobo).
  const byWater = !!grid.river && [1, -1, grid.nx, -grid.nx].some((d) => grid.river![i + d]);
  if (cover !== COVER.vegetation) {
    if (cover !== COVER.soil && cover !== COVER.alluvium) return false;
    const share = grid.environment === "desert" ? (byWater ? 0.22 : 0.004) : grid.environment === "temperate" ? (byWater ? 0.3 : cover === COVER.soil ? 0.045 : 0.02) : byWater ? 0.3 : 0.06;
    return cellHash(ix, iy, 7) < share;
  }
  if (grid.environment === "forest") return cellHash(ix, iy, 7) <= (stand(ix, iy) === "native" ? 0.6 : 0.82);
  if (grid.environment === "temperate") return cellHash(ix, iy, 7) < (byWater ? 0.45 : 0.28);
  return byWater ? 0.3 > cellHash(ix, iy, 7) : false;
}
