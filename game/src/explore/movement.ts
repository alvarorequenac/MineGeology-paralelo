// Walking model: how fast the student moves on screen and how much field time it costs.

import { COVER, type Grid, groundAt, heightAt, surfaceElevation } from "../world/blocks";

/** On-screen speed on flat open ground, m/s. Field time is compressed: see fieldMinutes. */
export const SCREEN_SPEED = 14;
/** Half the width of the walker's body, metres: how close the eye comes to the face of a block. */
export const BODY_RADIUS = 1.1;
const RING = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]] as const;
/** Holding Shift runs this much faster. */
export const RUN_FACTOR = 1.45;
/** Flying, free mode only: horizontal and vertical speeds in m/s, and the highest it goes over the ground. */
export const FLY_SPEED = 55;
export const CLIMB_SPEED = 35;
export const FLY_CEILING_M = 600;
/**
 * The student is drawn big against the blocks, as in a block game: about two terrain steps tall, with the eyes
 * here. It also keeps one terrain step from blocking the view.
 */
export const EYE_HEIGHT = 4.6;
const VEGETATION_FACTOR = 0.6;

/** Tobler's hiking function: walking speed in km/h for a slope given as rise over run (uphill positive). */
export function hikingSpeedKmh(slope: number): number {
  return 6 * Math.exp(-3.5 * Math.abs(slope + 0.05));
}

/** Speed relative to flat open ground, from the ground slope along the walking direction and the cover. */
export function speedFactor(slope: number, cover: number): number {
  const terrain = hikingSpeedKmh(slope) / hikingSpeedKmh(0);
  return Math.max(terrain, 0.12) * (cover === COVER.vegetation ? VEGETATION_FACTOR : 1);
}

/** Field minutes needed to walk `distance` metres at the given relative speed. */
export function fieldMinutes(distance: number, factor: number): number {
  return distance / ((hikingSpeedKmh(0) * factor * 1000) / 60);
}

/** How much of the field slowdown is shown on screen. */
export function screenFactor(factor: number): number {
  return 0.4 + 0.6 * factor;
}

export interface Walker {
  /** Metres east and north of the south-west corner. */
  x: number;
  y: number;
  /** Azimuth the student faces, degrees clockwise from north. */
  heading: number;
  /** Looking up (positive) or down, degrees. */
  pitch: number;
}

export interface StepResult {
  distance: number;
  minutes: number;
  /** Speed relative to flat open ground, as it counts for field time (1 when effort is off). */
  factor: number;
  /** True when the ground ahead rises more than allowed and the walker could not go round it. */
  blocked?: boolean;
  /** The rise, in metres, that stopped the walker where it did; absent when the way was clear. */
  rise?: number;
}

export interface Slope {
  /** Rise over run in the direction given; positive uphill. */
  along: number;
  /** The same, in degrees. */
  degrees: number;
  /** Rise over run of the steepest direction at that point. */
  steepest: number;
}

/** Slope of the true ground surface at a point, in the direction of `azimuth` (degrees from north). */
export function slopeAt(grid: Grid, x: number, y: number, azimuth: number): Slope {
  const h = grid.cell;
  const gx = (surfaceElevation(grid, x + h, y) - surfaceElevation(grid, x - h, y)) / (2 * h);
  const gy = (surfaceElevation(grid, x, y + h) - surfaceElevation(grid, x, y - h)) / (2 * h);
  const a = (azimuth * Math.PI) / 180;
  const along = gx * Math.sin(a) + gy * Math.cos(a);
  return { along, degrees: (Math.atan(along) * 180) / Math.PI, steepest: Math.hypot(gx, gy) };
}

/** Walking pace in km/h on a given slope and cover. */
export function pace(slope: number, cover: number): number {
  return hikingSpeedKmh(0) * speedFactor(slope, cover);
}

/**
 * Move for `dt` seconds. `forward` and `right` are in [-1, 1]. The slope is that of the true ground in the
 * direction of travel, so the steps of the blocky surface do not matter. With `effort` off (free mode)
 * slopes and vegetation neither slow the walker nor cost time.
 *
 * `maxRise` is the tallest step, in metres, the walker may climb in one move. Above it the ground is a wall:
 * the walker slides along it when one axis is clear, and stays put otherwise. Omitted (the default) the
 * walker follows the ground as before, which is what the tests and maps of slopes use.
 */
export function step(
  walker: Walker,
  grid: Grid,
  forward: number,
  right: number,
  dt: number,
  effort = true,
  speed = SCREEN_SPEED,
  maxRise = Number.POSITIVE_INFINITY,
  /** Height of the feet, for walking in tunnels carved under the top of the ground (see groundAt). */
  feet?: number,
): StepResult {
  const length = Math.hypot(forward, right);
  if (length < 1e-3) return { distance: 0, minutes: 0, factor: 1 };
  const a = (walker.heading * Math.PI) / 180;
  const dx = (forward * Math.sin(a) + right * Math.cos(a)) / Math.max(length, 1);
  const dy = (forward * Math.cos(a) - right * Math.sin(a)) / Math.max(length, 1);
  const travel = (Math.atan2(dx, dy) * 180) / Math.PI;
  const ix = Math.min(Math.max(Math.floor(walker.x / grid.cell), 0), grid.nx - 1);
  const iy = Math.min(Math.max(Math.floor(walker.y / grid.cell), 0), grid.ny - 1);
  const factor = effort ? speedFactor(slopeAt(grid, walker.x, walker.y, travel).along, grid.cover[ix + grid.nx * iy]!) : 1;

  // On screen, slopes slow the student less than they cost in field time, or steep ground would be a chore.
  const screen = speed * (effort ? screenFactor(factor) : 1);
  const margin = 0.5;
  const nx = Math.min(Math.max(walker.x + dx * screen * dt, margin), grid.nx * grid.cell - margin);
  const ny = Math.min(Math.max(walker.y + dy * screen * dt, margin), grid.ny * grid.cell - margin);
  const ground = (x: number, y: number) => groundAt(grid, x, y, feet);
  const current = ground(walker.x, walker.y);
  // The body has a width: the ground under the middle and under a ring of BODY_RADIUS around it. Without it the
  // eye could come right up to the face of a block and the camera would look through it.
  const finite = Number.isFinite(maxRise);
  const highest = (x: number, y: number): number => {
    let top = ground(x, y);
    if (!finite) return top;
    for (const [ox, oy] of RING) top = Math.max(top, ground(x + ox * BODY_RADIUS, y + oy * BODY_RADIUS));
    return top;
  };
  const here = highest(walker.x, walker.y);
  // A move is a wall when the middle would climb too much, or the body would press into a taller face than it
  // touches already (so a walker that starts against a face can always move away from it or along it).
  const wall = (x: number, y: number): number | null => {
    const mid = ground(x, y) - current;
    if (mid > maxRise) return mid;
    const top = highest(x, y);
    return top - current > maxRise && top > here + 1e-6 ? top - current : null;
  };
  const rise = wall(nx, ny);
  let tx = nx, ty = ny, blocked = false;
  if (rise !== null) {
    // A wall in the way: try each axis on its own, and slide along the clear one.
    const okX = Math.abs(nx - walker.x) > 1e-4 && wall(nx, walker.y) === null;
    const okY = Math.abs(ny - walker.y) > 1e-4 && wall(walker.x, ny) === null;
    if (okX && (!okY || Math.abs(nx - walker.x) >= Math.abs(ny - walker.y))) (tx = nx), (ty = walker.y);
    else if (okY) (tx = walker.x), (ty = ny);
    else {
      // Nothing clear: close in on the face as far as the body allows, so a fast step does not stop short.
      let lo = 0, hi = 1;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        if (wall(walker.x + (nx - walker.x) * mid, walker.y + (ny - walker.y) * mid) === null) lo = mid;
        else hi = mid;
      }
      (tx = walker.x + (nx - walker.x) * lo), (ty = walker.y + (ny - walker.y) * lo), (blocked = true);
    }
  }
  const distance = Math.hypot(tx - walker.x, ty - walker.y);
  walker.x = tx;
  walker.y = ty;
  return {
    distance,
    minutes: effort ? fieldMinutes(distance, factor) : 0,
    factor,
    ...(rise !== null ? { blocked, rise } : {}),
  };
}
