import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadScenario } from "../src/format/loader";
import { DEFAULT_SETTINGS, LIMITS, parseSettings } from "../src/state/settings";
import { deleteSlot, importSlot, listSlots, parseSlot, readSlot, slotFile, writeSlot } from "../src/state/slots";
import { deserialize, type Store } from "../src/state/save";
import { newGame } from "../src/state/state";
import { buildGrid } from "../src/world/blocks";

const TOY = fileURLToPath(new URL("../../format/examples/toy/", import.meta.url));
const fromDisk = async (path: string) => new Uint8Array(await readFile(TOY + path));

/** A store that lists its keys, like localStorage. */
function listedStore(): Store & { length: number; key: (i: number) => string | null } {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("saved games", () => {
  it("are kept under a name, listed, written to a file, read back and deleted", async () => {
    const scenario = await loadScenario(fromDisk);
    const state = newGame(scenario, buildGrid(scenario), 7);
    state.walked = 2450;
    const store = listedStore();
    const info = writeSlot(store, state, "  Mi salida  ", "Quebrada")!;
    expect(info.name).toBe("Mi salida");
    expect(info.km).toBe(2.5);
    expect(listSlots(store).map((s) => s.id)).toEqual([info.id]);
    const slot = readSlot(store, info.id)!;
    expect(deserialize(slot.data, state.scenarioId, state.variant)?.walked).toBe(2450);
    // To a file and back, as on another computer.
    const file = slotFile(slot.info, slot.data);
    const other = listedStore();
    const read = parseSlot(file)!;
    const copy = importSlot(other, read)!;
    expect(listSlots(other)[0]!.name).toBe("Mi salida");
    expect(readSlot(other, copy.id)!.data).toBe(slot.data);
    deleteSlot(store, info.id);
    expect(listSlots(store)).toEqual([]);
  });

  it("refuses files that are not saved games", () => {
    expect(parseSlot("hola")).toBeNull();
    expect(parseSlot(JSON.stringify({ info: { scenarioId: "a", variant: "b" }, data: "{}" }))).toBeNull();
    expect(parseSlot(JSON.stringify({ info: { scenarioId: "../x", variant: "b" }, data: "{}" }))).toBeNull();
  });
});

describe("settings", () => {
  it("keep each value within its limits and fall back to the defaults", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("nada")).toEqual(DEFAULT_SETTINGS);
    const s = parseSettings(JSON.stringify({ runSpeed: 9, jumpHeight: 0, invertY: true }));
    expect(s.runSpeed).toBe(LIMITS.runSpeed[1]);
    expect(s.jumpHeight).toBe(LIMITS.jumpHeight[0]);
    expect(s.invertY).toBe(true);
    expect(s.sensitivity).toBe(DEFAULT_SETTINGS.sensitivity);
  });
});

import { chileanMark } from "../src/ui/teacher";
describe("the teacher's suggested mark", () => {
  it("gives a 4.0 at 60 % and a 7.0 at 100 %", () => {
    expect(chileanMark(0)).toBe(1);
    expect(chileanMark(0.6)).toBe(4);
    expect(chileanMark(1)).toBe(7);
    expect(chileanMark(0.8)).toBe(5.5);
  });
});
