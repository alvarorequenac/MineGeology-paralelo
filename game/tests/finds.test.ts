import { describe, expect, it } from "vitest";
import { FIND_CHANCE, FINDS, foundIds, rollFind } from "../src/state/finds";

describe("finds in broken rock", () => {
  const rocks: [string, string][] = [
    ["sedimentary", "caliza y lutita con amonites"], ["sedimentary", "arenisca y conglomerado rojos"], ["sedimentary", "arenisca y lutita carbonosa"],
    ["evaporite", "yeso y anhidrita"], ["volcanic", "andesita porfídica"], ["volcaniclastic", "toba de lapilli"], ["hypabyssal", "andesita afanítica"],
    ["plutonic", "granodiorita de hornblenda"], ["metamorphic", "corneana moteada"], ["metamorphic", "pizarra y filita"],
  ];
  it("has something to find in every kind of rock of the scenarios", () => {
    for (const [c, l] of rocks) expect(FINDS.some((f) => f.in(c, l)), `${c} ${l}`).toBe(true);
  });
  it("finds only what belongs in the rock, and nothing most of the time", () => {
    expect(rollFind("volcanic", "andesita porfídica", FIND_CHANCE + 0.01, 0.5)).toBeNull();
    for (let i = 0; i < 50; i++) {
      const f = rollFind("evaporite", "yeso y anhidrita", 0, i / 50);
      expect(f?.id).toBe("selenita");
    }
    expect(rollFind("volcanic", "andesita porfídica", 0, 0.5)?.in("volcanic", "andesita porfídica")).toBe(true);
  });
  it("reads the collection from the counts", () => {
    expect([...foundIds({ "find:amonite": 2, block: 4, "find:oro": 0 })]).toEqual(["amonite"]);
  });
});

describe("weathered rock", async () => {
  const { weathering, oxidize } = await import("../src/world/mesher");
  it("is rusty at the surface and fresh a few blocks in", () => {
    expect(weathering(0)).toBeGreaterThan(weathering(2.5));
    expect(weathering(2.5)).toBeGreaterThan(weathering(5));
    expect(weathering(10)).toBe(0);
    expect(oxidize(0x404040, 0)).toBe(0x404040);
    expect((oxidize(0x404040, 0.3) >> 16) & 255).toBeGreaterThan(0x40); // redder
  });
});
