// The two ends of the geological hammer. The pick (picota) bites into soil, gravel and soft, crumbly rock; the
// flat face (martillo) delivers the hard blow that breaks dense lava, intrusives and hard sandstone. Using the
// wrong end works, but takes more blows: the student learns to read the hardness of the rock before striking.

import { COVER } from "../world/blocks";

export type Tool = "picota" | "martillo";
export const TOOL_NAMES: Record<Tool, string> = { picota: "Picota", martillo: "Martillo" };
export const TOOL_USE: Record<Tool, string> = { picota: "suelo y roca blanda", martillo: "roca dura" };

/** Soft below this resistance, hard from HARD on. */
export const SOFT = 0.4, HARD = 0.7;

export function hardnessName(resistance: number): "blanda" | "media" | "dura" {
  return resistance < SOFT ? "blanda" : resistance < HARD ? "media" : "dura";
}

/** Blows to break a block of rock of this resistance (0 to 1) with this end of the hammer. */
export function rockBlows(tool: Tool, resistance: number): number {
  const r = Math.min(Math.max(resistance, 0), 1);
  if (tool === "picota") return r < SOFT ? 1 : r < HARD ? 3 : 5;
  return r < 0.85 ? 2 : 3; // the flat face breaks anything in a few blows, but crumbly rock and soil it only bruises
}

/** Blows to break a block of cover: soil, alluvium and leaf litter, scree, or the crushed rock of a fault. */
export function coverBlows(tool: Tool, cover: number): number {
  const soft = cover === COVER.soil || cover === COVER.alluvium || cover === COVER.vegetation;
  if (tool === "picota") return soft || cover === COVER.scree ? 1 : 2;
  return soft ? 3 : 2;
}

/** The other end of the hammer. */
export function otherTool(tool: Tool): Tool {
  return tool === "picota" ? "martillo" : "picota";
}
