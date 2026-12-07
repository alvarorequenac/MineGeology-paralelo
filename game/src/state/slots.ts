// Saved games ("partidas"): copies of an attempt kept under a name, apart from the one the game saves by itself
// after every action. They can be loaded again, deleted, written to a file on the computer and read back from
// one, so that a student can carry an attempt to another computer or keep several.

import { type Store, deserialize, serialize } from "./save";
import type { GameState } from "./state";

export interface SlotInfo {
  id: string;
  name: string;
  savedAt: string;
  scenarioId: string;
  variant: string;
  /** Title of the scenario, for the list. */
  title: string;
  difficulty: string;
  mode: string;
  real: boolean;
  day: number;
  km: number;
  stations: number;
  /** Who played it, for the teacher. */
  student?: string;
}

const PREFIX = "geomapper:slot:";
/** Marks a file as a MineGeology save. */
export const FILE_FORMAT = "minegeology-partida";

/** The scenario folder of a save: its id and variant, as the game's address names it (?s=...). */
export const folderOf = (info: Pick<SlotInfo, "scenarioId" | "variant">): string => `${info.scenarioId}-${info.variant}`;

export function describe(state: GameState, name: string, title: string, id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, student = ""): SlotInfo {
  return {
    ...(student.trim() ? { student: student.trim().slice(0, 60) } : {}),
    id,
    name: name.trim().slice(0, 60) || "Partida sin nombre",
    savedAt: new Date().toISOString(),
    scenarioId: state.scenarioId,
    variant: state.variant,
    title,
    difficulty: state.difficulty ?? "hard",
    mode: state.mode,
    real: !!state.survival,
    day: state.clock.day,
    km: Math.round(state.walked / 100) / 10,
    stations: state.stations.length,
  };
}

/** Keeps the attempt as it is now under a name. Null when the browser refuses (full or private storage). */
export function writeSlot(store: Store, state: GameState, name: string, title: string, student = ""): SlotInfo | null {
  const info = describe(state, name, title, undefined, student);
  try {
    store.setItem(PREFIX + info.id, JSON.stringify({ info, data: serialize(state) }));
    return info;
  } catch {
    return null;
  }
}

/** A saved game: its description and the attempt itself, as the game's own save text. */
export function readSlot(store: Store, id: string): { info: SlotInfo; data: string } | null {
  try {
    return parseSlot(store.getItem(PREFIX + id));
  } catch {
    return null;
  }
}

export function deleteSlot(store: Store, id: string): void {
  try {
    store.removeItem(PREFIX + id);
  } catch {
    // nothing to delete
  }
}

/** Every saved game in this browser, the newest first. Needs the store to list its keys (localStorage does). */
export function listSlots(store: Store & { length?: number; key?: (i: number) => string | null }): SlotInfo[] {
  const out: SlotInfo[] = [];
  try {
    for (let i = 0; i < (store.length ?? 0); i++) {
      const key = store.key?.(i);
      if (!key?.startsWith(PREFIX)) continue;
      const slot = parseSlot(store.getItem(key));
      if (slot) out.push(slot.info);
    }
  } catch {
    // a storage that cannot be listed has no saved games
  }
  return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** The text of a save file: what the game keeps, with a description to show before loading it. */
export function slotFile(info: SlotInfo, data: string): string {
  return JSON.stringify({ format: FILE_FORMAT, version: 1, info, data }, null, 1);
}

/** Reads a saved game or a save file; null when it is not one, or its attempt does not read. */
export function parseSlot(text: string | null): { info: SlotInfo; data: string } | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== "object" || typeof raw.data !== "string" || !raw.info || typeof raw.info !== "object") return null;
    const info = raw.info as SlotInfo;
    if (typeof info.scenarioId !== "string" || typeof info.variant !== "string" || !/^[a-z0-9-]+$/.test(folderOf(info))) return null;
    if (!deserialize(raw.data, info.scenarioId, info.variant)) return null;
    return { info: { ...info, id: typeof info.id === "string" && /^[a-z0-9]+$/.test(info.id) ? info.id : `${Date.now().toString(36)}` }, data: raw.data };
  } catch {
    return null;
  }
}

/** Copies a saved game (from the list or a file) into this browser under a new id; returns it, or null. */
export function importSlot(store: Store, slot: { info: SlotInfo; data: string }): SlotInfo | null {
  const info = { ...slot.info, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` };
  try {
    store.setItem(PREFIX + info.id, JSON.stringify({ info, data: slot.data }));
    return info;
  } catch {
    return null;
  }
}
