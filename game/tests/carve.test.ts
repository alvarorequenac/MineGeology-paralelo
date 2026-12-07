import { describe, expect, it } from "vitest";
import { rayHit } from "../src/explore/aim";
import { step } from "../src/explore/movement";
import { COVER, COVER_COLOURS, type Grid, SUB, blockIndex, carveKey, ceilingAt, groundAt, heightAt, levelOf, solidAt } from "../src/world/blocks";
import { buildChunk } from "../src/world/mesher";
import { award, emptyProgress, rankOf, reach } from "../src/state/progress";

/** Flat rock at 110 m with a trench dug down to 100 m from x = 40 to 50 m: its east side is a wall. */
function bench(): Grid {
  const n = 8;
  const grid: Grid = {
    nx: n, ny: n, cell: 10,
    elevation: new Float32Array(n * n).fill(110),
    cover: new Uint8Array(n * n).fill(COVER.rock),
    rock: new Int16Array(n * n).fill(0),
    outcrop: new Int32Array(n * n).fill(-1),
    unitColours: [0x888888], coverColours: COVER_COLOURS, dirtColour: 0x8a7352, environment: "temperate",
  };
  grid.dug = new Uint16Array(n * n * SUB * SUB);
  for (let by = 0; by < n * SUB; by++) for (const bx of [8, 9]) grid.dug[bx + n * SUB * by] = 4;
  return grid;
}
const tunnel = (grid: Grid, levels: number[]) => {
  grid.carved = new Set();
  // A tunnel one block wide going east into the bench along y = 42.5, two blocks long.
  for (const x of [52.5, 57.5]) for (const level of levels) grid.carved.add(carveKey(blockIndex(grid, x, 42.5).index, level));
};

describe("holes carved into a wall of strong rock", () => {
  it("are empty to the ray and to solidAt, and the rock above them stays", () => {
    const grid = bench();
    expect(heightAt(grid, 52.5, 42.5)).toBe(110);
    tunnel(grid, [levelOf(100), levelOf(102.5)]);
    expect(solidAt(grid, 52.5, 42.5, 101)).toBe(false);
    expect(solidAt(grid, 52.5, 42.5, 106)).toBe(true);
    expect(solidAt(grid, 52.5, 42.5, 99)).toBe(true);
    // Looking east at eye level from the flat ground: the ray goes into the tunnel and stops at its end.
    expect(heightAt(grid, 45, 42.5)).toBe(100);
    const hit = rayHit(grid, 45, 42.5, 104.6, 1, 0, 0, 30, 0.1)!;
    expect(hit.x).toBeGreaterThan(60);
    expect(hit.pz).toBeCloseTo(104.6);
  });

  it("can be walked into when two blocks tall, with the roof over the head", () => {
    const grid = bench();
    expect(groundAt(grid, 52.5, 42.5, 100)).toBe(110); // no tunnel: the bench is a wall
    tunnel(grid, [levelOf(100)]);
    expect(groundAt(grid, 52.5, 42.5, 100)).toBe(110); // one block tall: a niche, too low to enter
    tunnel(grid, [levelOf(100), levelOf(102.5)]);
    expect(groundAt(grid, 52.5, 42.5, 100)).toBe(100);
    expect(groundAt(grid, 52.5, 42.5)).toBe(110); // seen from above, the top is where it was
    expect(ceilingAt(grid, 52.5, 42.5, 100)).toBe(105);
    const walker = { x: 47, y: 42.5, heading: 90, pitch: 0 };
    for (let i = 0; i < 40; i++) step(walker, grid, 1, 0, 0.1, false, 14, 3.2, 100);
    expect(walker.x).toBeGreaterThan(55); // inside the tunnel
    expect(walker.x).toBeLessThan(60.1); // and stopped by its end
  });

  it("are drawn: the roof faces down and the mouth is open", () => {
    const grid = bench();
    const plain = buildChunk(grid, 0, 0, SUB);
    tunnel(grid, [levelOf(100), levelOf(102.5)]);
    const holed = buildChunk(grid, 0, 0, SUB);
    let roofs = 0;
    for (let i = 1; i < holed.normals.length; i += 3) if (holed.normals[i] === -1) roofs++;
    expect(roofs).toBeGreaterThan(0);
    expect(holed.indices.length).toBeGreaterThan(plain.indices.length);
  });
});

describe("field points", () => {
  it("earn badges at their milestones and ranks with the points", () => {
    const p = emptyProgress();
    const first = award(p, "block");
    expect(first.badges.map((b) => b.id)).toEqual(["golpe"]);
    expect(award(p, "block").badges).toEqual([]);
    expect(reach(p, "station", 0)).toBeNull();
    const ten = reach(p, "station", 10)!;
    expect(ten.badges.map((b) => b.id)).toEqual(["estacion", "cartografo"]);
    expect(ten.xp).toBe(250);
    expect(ten.rank).toBe(rankOf(p.xp).name);
    expect(reach(p, "station", 10)).toBeNull();
  });
});

import { emptySurvival } from "../src/state/survival";
import { emptyHazards, fall, injuryFactor, nextWeather, startDay, tickHazards } from "../src/state/hazards";
import { fieldTest } from "../src/tools/fieldTests";
import type { Unit } from "../src/format/types";

describe("risks of the field day", () => {
  it("bring heat stroke under a strong sun without a hat, and not with one", () => {
    const calm = { moving: true, running: false, sitting: false, slope: 0, shaded: false, r: 0.99 };
    for (const gear of [["agua"], ["agua", "gorro"]]) {
      const h = emptyHazards(), s = emptySurvival();
      startDay(h, s, 1, gear, "hot", 0);
      const events = [];
      for (let t = 0; t < 600; t++) events.push(...tickHazards(h, s, 1, calm));
      expect(events.includes("heatStroke")).toBe(gear.length === 1);
    }
  });

  it("make falls hurt less with a helmet, and slow the walk", () => {
    const bare = emptyHazards(), helmet = emptyHazards();
    bare.gear = [];
    fall(bare, emptySurvival(), 1);
    fall(helmet, emptySurvival(), 1);
    expect(bare.injury).toBeGreaterThan(helmet.injury);
    expect(injuryFactor(bare)).toBeLessThan(1);
  });

  it("leave without water or snacks when they stay at camp; snow only high up", () => {
    const h = emptyHazards(), s = emptySurvival();
    startDay(h, s, 2, ["gorro"], "clear", 0);
    expect(s.water).toBeLessThanOrEqual(35);
    expect(s.snacks).toBe(0);
    expect(nextWeather("forest", 3500, 0.45)).toBe("snow");
    expect(nextWeather("forest", 500, 0.45)).toBe("rain");
  });
});

describe("field tests", () => {
  const unit = (lithology: string, rock_class: Unit["rock_class"] = "sedimentary", texture = "x") =>
    ({ key: "u", rock_class, lithology, colour: "#fff", texture, resistance: 0.5, description: { field: "", hand_lens: "" } }) as Unit;
  it("fizz on limestone, scratch gypsum with a nail and leave hard lava unscratched", () => {
    expect(fieldTest(unit("caliza micrítica"), "acid")).toMatch(/Efervesce/);
    expect(fieldTest(unit("andesita porfídica", "volcanic"), "acid")).toMatch(/No reacciona/);
    expect(fieldTest(unit("yeso y anhidrita", "evaporite"), "knife")).toMatch(/uña/);
    expect(fieldTest(unit("andesita porfídica", "volcanic"), "knife")).toMatch(/mayor a 5,5/);
    expect(fieldTest(unit("arenisca roja con hematita"), "streak")).toMatch(/rojiza/);
  });
});
