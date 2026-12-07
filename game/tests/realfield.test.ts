import { describe, expect, it } from "vitest";
import { BODY_RADIUS, step } from "../src/explore/movement";
import { drink, eatSnack, parseSurvival, SNACKS_PER_DAY, emptySurvival, canRun, carryRock, loadKg, MAX_KG, rest, rockMass, strike, tickSurvival, walkFactor } from "../src/state/survival";
import { coverBlows, rockBlows } from "../src/tools/hammer";
import { COVER, COVER_COLOURS, type Grid, heightAt } from "../src/world/blocks";

function flatGrid(n = 8, cell = 10): Grid {
  return {
    nx: n, ny: n, cell,
    elevation: new Float32Array(n * n).fill(100),
    cover: new Uint8Array(n * n).fill(COVER.soil),
    rock: new Int16Array(n * n).fill(-1),
    outcrop: new Int32Array(n * n).fill(-1),
    unitColours: [0xff0000], coverColours: COVER_COLOURS, dirtColour: 0x8a7352, environment: "temperate",
  };
}

describe("walking into a wall", () => {
  it("keeps the body clear of the face, so the eye never reaches it", () => {
    const grid = flatGrid();
    for (let iy = 0; iy < 8; iy++) for (let ix = 5; ix < 8; ix++) grid.elevation[ix + 8 * iy] = 140; // a cliff from x = 50
    const walker = { x: 40, y: 40, heading: 90, pitch: 0 };
    for (let i = 0; i < 60; i++) step(walker, grid, 1, 0, 0.1, false, 14, 3.2);
    let face = 40;
    while (heightAt(grid, face, 40) - 100 <= 3.2) face += 0.05; // where the blocky ground rises into a wall
    expect(walker.x).toBeLessThanOrEqual(face - BODY_RADIUS + 0.06);
    expect(walker.x).toBeGreaterThan(face - BODY_RADIUS - 0.3);
    // Along the wall it still slides, and away from it it walks freely.
    const along = step(walker, grid, 1, -1, 0.1, false, 14, 3.2);
    expect(along.distance).toBeGreaterThan(0);
    walker.heading = 270;
    expect(step(walker, grid, 1, 0, 0.1, false, 14, 3.2).distance).toBeGreaterThan(0);
  });

  it("follows the ground freely without a limit, as before", () => {
    const grid = flatGrid();
    for (let iy = 0; iy < 8; iy++) for (let ix = 5; ix < 8; ix++) grid.elevation[ix + 8 * iy] = 140;
    const walker = { x: 40, y: 40, heading: 90, pitch: 0 };
    for (let i = 0; i < 60; i++) step(walker, grid, 1, 0, 0.1, false);
    expect(walker.x).toBeGreaterThan(50);
  });
});

describe("the hammer's two ends", () => {
  it("breaks soft rock and soil sooner with the pick, hard rock sooner with the face", () => {
    expect(rockBlows("picota", 0.2)).toBeLessThan(rockBlows("martillo", 0.2));
    expect(rockBlows("martillo", 0.85)).toBeLessThan(rockBlows("picota", 0.85));
    expect(coverBlows("picota", COVER.soil)).toBeLessThan(coverBlows("martillo", COVER.soil));
  });
});

describe("Experiencia Real", () => {
  it("spends stamina running, faster with a heavy pack, and recovers it at rest", () => {
    const light = emptySurvival(), heavy = emptySurvival();
    while (carryRock(heavy, "u01", 2)) {}
    expect(loadKg(heavy)).toBeLessThanOrEqual(MAX_KG);
    for (let i = 0; i < 20; i++) tickSurvival(light, 0.1, true, true), tickSurvival(heavy, 0.1, true, true);
    expect(heavy.stamina).toBeLessThan(light.stamina);
    expect(light.stamina).toBeLessThan(100);
    expect(walkFactor(heavy)).toBeLessThan(walkFactor(light));
    const before = light.stamina;
    for (let i = 0; i < 20; i++) tickSurvival(light, 0.1, false, false);
    expect(light.stamina).toBeGreaterThan(before);
  });

  it("stops the run when worn out, and a night in camp rests the body", () => {
    const s = emptySurvival();
    for (let i = 0; i < 2000 && canRun(s); i++) tickSurvival(s, 0.1, true, true);
    expect(canRun(s)).toBe(false);
    strike(s);
    rest(s);
    expect(s.stamina).toBe(100);
    expect(s.fatigue).toBe(0);
  });

  it("weighs hard rock more than soft", () => {
    expect(rockMass(0.9)).toBeGreaterThan(rockMass(0.2));
  });

  it("drinks at a stream, eats the snacks of the day, and reads old saves without water or food", () => {
    const s = emptySurvival();
    s.water = 10;
    drink(s, 2);
    expect(s.water).toBeGreaterThan(60);
    s.food = 30;
    for (let i = 0; i < SNACKS_PER_DAY; i++) expect(eatSnack(s) || s.food >= 95).toBe(true);
    s.food = 10;
    expect(s.snacks === 0 ? eatSnack(s) : true).toBe(s.snacks === 0 ? false : true);
    rest(s);
    expect(s.snacks).toBe(SNACKS_PER_DAY);
    const old = parseSurvival({ stamina: 50, fatigue: 10, rocks: [{ unit: "u01", kg: 2 }] })!;
    expect(old.water).toBe(100);
    expect(old.collected).toBe(1);
  });

  it("recovers faster sitting than standing, and badly when thirsty", () => {
    const stand = emptySurvival(), sit = emptySurvival(), thirsty = emptySurvival();
    stand.fatigue = sit.fatigue = thirsty.fatigue = 80;
    thirsty.water = 5;
    for (let i = 0; i < 30; i++) tickSurvival(stand, 0.1, false, false), tickSurvival(sit, 0.1, false, false, 1, true), tickSurvival(thirsty, 0.1, false, false);
    expect(sit.fatigue).toBeLessThan(stand.fatigue);
    expect(thirsty.fatigue).toBeGreaterThan(stand.fatigue);
  });
});

describe("water running into broken blocks", () => {
  it("fills a trench dug from a stream, and not a hole far from it", async () => {
    const { waterLevels, SUB, blockHeight } = await import("../src/world/blocks");
    const grid = flatGrid(8, 10);
    grid.river = new Uint8Array(64);
    for (let iy = 0; iy < 8; iy++) grid.river[3 + 8 * iy] = 1; // a stream along column 3
    const wide = 8 * SUB;
    grid.dug = new Uint16Array(wide * 8 * SUB);
    const row = 6;
    for (const bx of [8, 9, 10]) grid.dug[bx + wide * row] = 1; // a trench east from the stream (blocks 6-7)
    grid.dug[14 + wide * 14] = 1; // a hole far away
    const levels = waterLevels(grid);
    const surface = blockHeight(grid, 7, row, SUB);
    for (const bx of [8, 9, 10]) expect(levels.get(bx + wide * row)).toBeCloseTo(surface, 6);
    expect(levels.has(14 + wide * 14)).toBe(false);
  });

  it("never stands higher than the dry ground beside the hole", async () => {
    const { waterLevels, SUB, blockHeight } = await import("../src/world/blocks");
    const grid = flatGrid(8, 10);
    for (let iy = 0; iy < 8; iy++) for (let ix = 4; ix < 8; ix++) grid.elevation[ix + 8 * iy] = 88; // a low bank east of the stream
    grid.river = new Uint8Array(64);
    for (let iy = 0; iy < 8; iy++) grid.river[3 + 8 * iy] = 1;
    const wide = 8 * SUB;
    grid.dug = new Uint16Array(wide * 8 * SUB);
    const row = 6, hole = 8 + wide * row;
    grid.dug[hole] = 3;
    const level = waterLevels(grid).get(hole);
    expect(level).toBeDefined();
    for (const n of [hole + 1, hole + wide, hole - wide]) expect(level!).toBeLessThanOrEqual(blockHeight(grid, n % wide, Math.floor(n / wide), SUB) + 1e-6);
  });
});
