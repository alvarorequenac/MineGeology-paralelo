// Meshes chunks off the main thread. The grid is sent once; each request returns transferable buffers.

import { type Grid, SUB } from "./blocks";
import { buildChunk } from "./mesher";

let grid: Grid | null = null;

self.onmessage = (event: MessageEvent<{ grid?: Grid; dig?: [number, number]; flood?: [number, number][]; carved?: number[]; clearDigs?: boolean; cx?: number; cy?: number; sub?: number; seq?: number }>) => {
  if (event.data.grid) {
    grid = event.data.grid;
    return;
  }
  // A block broken with the hammer, or all of them mended for a new attempt: the worker keeps its own copy.
  if (event.data.dig && grid) {
    grid.dug ??= new Uint16Array(grid.nx * grid.ny * SUB * SUB);
    grid.dug[event.data.dig[0]] = event.data.dig[1];
    return;
  }
  if (event.data.flood && grid) {
    grid.flood = new Map(event.data.flood);
    return;
  }
  if (event.data.carved && grid) {
    grid.carved = new Set(event.data.carved);
    return;
  }
  if (event.data.clearDigs && grid) {
    grid.dug = undefined;
    grid.carved = undefined;
    grid.flood = undefined;
    return;
  }
  if (!grid) return;
  const { cx, cy, sub, seq } = event.data as { cx: number; cy: number; sub: number; seq?: number };
  const mesh = buildChunk(grid, cx, cy, sub);
  (self as unknown as Worker).postMessage(
    { cx, cy, sub, seq, mesh },
    [mesh.positions.buffer, mesh.normals.buffer, mesh.colours.buffer, mesh.patterns.buffer, mesh.indices.buffer],
  );
};
