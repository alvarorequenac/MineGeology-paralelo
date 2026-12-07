// The teacher's screen: no server, only files. Each student saves the attempt to a file (Esc, Partidas guardadas,
// with the student's name) and sends it; the teacher loads them all here and sees, side by side, how far each one
// got: stations, readings, samples, the rocks they named, missions, badges and, where the place has an answer key,
// a suggested mark on the Chilean 1.0 to 7.0 scale with the parts of the evaluation.

import { FormatError, loadPracticeLitho, loadPracticeTruth, loadScenario } from "../format/loader";
import type { Scenario, Truth } from "../format/types";
import { type Grade, PART_NAMES, grade } from "../grade/grade";
import { DIFFICULTY_NAMES, applyDifficulty, difficultyOf, truthFor } from "../state/difficulty";
import { missionsFor } from "../state/missions";
import { BADGES, rankOf } from "../state/progress";
import { deserialize } from "../state/save";
import { type SlotInfo, folderOf, parseSlot } from "../state/slots";
import type { GameState } from "../state/state";
import { type Grid, buildGrid } from "../world/blocks";
import { esc } from "./html";
import type { ScenarioEntry } from "./picker";

interface Place {
  scenario: Scenario;
  truth: Truth | null;
  litho: Uint8Array | null;
}

interface Row {
  file: string;
  info: SlotInfo;
  state: GameState;
  title: string;
  grade: Grade | null;
  missions: { title: string; done: boolean }[];
  grid: Grid;
  origin: { easting: number; northing: number };
}

/** Chilean mark with 60 % for a 4.0. */
export function chileanMark(total: number): number {
  const t = Math.min(1, Math.max(0, total));
  const mark = t < 0.6 ? 1 + (3 * t) / 0.6 : 4 + (3 * (t - 0.6)) / 0.4;
  return Math.round(mark * 10) / 10;
}

const places = new Map<string, Promise<Place>>();
function placeOf(folder: string): Promise<Place> {
  let p = places.get(folder);
  if (!p) {
    const read = async (path: string) => {
      const response = await fetch(`./${folder}/${path}`);
      if (!response.ok || (response.headers.get("content-type") ?? "").includes("text/html")) throw new FormatError(`No se encontró ${folder}/${path}`);
      return new Uint8Array(await response.arrayBuffer());
    };
    p = (async () => {
      const scenario = await loadScenario(read);
      const truth = await loadPracticeTruth(read, scenario.manifest);
      const litho = truth ? await loadPracticeLitho(read, scenario.manifest) : null;
      return { scenario, truth, litho };
    })();
    places.set(folder, p);
  }
  return p;
}

async function readRow(file: File): Promise<Row | string> {
  const slot = parseSlot(await file.text());
  if (!slot) return `${file.name}: no es una partida de MineGeology, o está dañada.`;
  let place: Place;
  try {
    place = await placeOf(folderOf(slot.info));
  } catch {
    return `${file.name}: el escenario «${slot.info.title || folderOf(slot.info)}» no está en este juego.`;
  }
  const state = deserialize(slot.data, slot.info.scenarioId, slot.info.variant);
  if (!state) return `${file.name}: la partida no se pudo leer.`;
  const difficulty = difficultyOf(state);
  const scenario = applyDifficulty(place.scenario, place.truth, difficulty);
  const truth = truthFor(place.truth, difficulty);
  let marked: Grade | null = null;
  const grid = buildGrid(scenario);
  try {
    marked = truth ? grade({ scenario, truth, litho: place.litho, grid, state }) : null;
  } catch {
    marked = null;
  }
  const missions = missionsFor(scenario, () => state.progress?.counts.test ?? 0).map((m) => {
    const c = m.check(state);
    return { title: m.title, done: !!state.progress?.done.includes(`m:${m.id}`) || c.done >= c.total };
  });
  return { file: file.name, info: slot.info, state, title: place.scenario.manifest.title, grade: marked, missions, grid, origin: place.scenario.manifest.grid.origin };
}

/** The student's route over the shaded terrain: where they walked (orange), their stations (numbered dots). */
function drawRoute(canvas: HTMLCanvasElement, r: Row): void {
  const { grid, state } = r, { nx, ny, cell } = grid;
  canvas.width = nx;
  canvas.height = ny;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(nx, ny);
  let lo = Infinity, hi = -Infinity;
  for (const e of grid.elevation) (lo = Math.min(lo, e)), (hi = Math.max(hi, e));
  for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
    const i = ix + nx * iy, e = grid.elevation[i]!;
    // Light from the north-west on the slopes, a little lighter higher up.
    const west = grid.elevation[Math.max(0, ix - 1) + nx * iy]!, north = grid.elevation[ix + nx * Math.min(ny - 1, iy + 1)]!;
    const shade = Math.max(0, Math.min(1, 0.62 + ((e - west) - (e - north)) * 0.02 + 0.15 * ((e - lo) / Math.max(1, hi - lo))));
    const p = 4 * (ix + nx * (ny - 1 - iy)), water = grid.river?.[i];
    image.data[p] = water ? 70 : 225 * shade;
    image.data[p + 1] = water ? 130 : 215 * shade;
    image.data[p + 2] = water ? 200 : 190 * shade;
    image.data[p + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const route = state.route ?? [];
  ctx.strokeStyle = "#e8632b";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let k = 0; k + 1 < route.length; k += 2) {
    const x = route[k]! / cell, y = ny - route[k + 1]! / cell;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  // The stations: a dot with its number where the student stood.
  ctx.font = "bold 9px sans-serif";
  for (const st of state.stations) {
    const x = (st.easting - r.origin.easting) / cell, y = ny - (st.northing - r.origin.northing) / cell;
    ctx.fillStyle = "#1b1626";
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f2b134";
    ctx.fillText(String(st.number), x + 4, y - 3);
  }
}

const rocks = (s: GameState) => [...new Set(s.stations.map((st) => st.rock.trim()).filter(Boolean))];
const readings = (s: GameState) => s.stations.reduce((n, st) => n + st.measurements.length, 0);
const studentOf = (r: Row) => r.info.student || r.info.name || r.file;

function csv(rows: Row[]): string {
  const head = ["Alumno", "Partida", "Escenario", "Nivel", "Modo", "Día", "Km", "Estaciones", "Mediciones", "Muestras", "Rocas nombradas", "Unidades del mapa", "Misiones", "Logros", "Puntos", "Nota sugerida"];
  const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = rows.map((r) => {
    const s = r.state;
    return [studentOf(r), r.info.name, r.title, DIFFICULTY_NAMES[difficultyOf(s)], `${s.mode === "free" ? "libre" : "campaña"}${s.survival ? " + Real" : ""}`, s.clock.day, (s.walked / 1000).toFixed(1), s.stations.length, readings(s), s.samples.length, rocks(s).join(" / "), s.map.units.length, `${r.missions.filter((m) => m.done).length}/${r.missions.length}`, s.progress?.done.filter((d) => !d.startsWith("m:")).length ?? 0, s.progress?.xp ?? 0, r.grade ? chileanMark(r.grade.total).toFixed(1) : ""]
      .map(cell)
      .join(";");
  });
  return [head.map(cell).join(";"), ...lines].join("\r\n");
}

export function openTeacher(root: HTMLElement, index: ScenarioEntry[] | null): void {
  const rows: Row[] = [];
  const problems: string[] = [];
  let open = -1;
  document.body.classList.add("teacher-mode");
  root.hidden = false;
  const draw = () => {
    const table = rows
      .map((r, i) => {
        const s = r.state;
        const mark = r.grade ? chileanMark(r.grade.total) : null;
        const detail =
          i === open
            ? `<tr class="t-detail"><td colspan="11">
              ${r.grade ? `<h4>Evaluación (${Math.round(r.grade.total * 100)} %)</h4><ul>${r.grade.parts.map((p) => `<li><b>${PART_NAMES[p.key]}</b>: ${p.score === null ? "no aplica" : `${Math.round(p.score * 100)} %`}${p.notes.length ? ` <small>${p.notes.map(esc).join(" · ")}</small>` : ""}</li>`).join("")}</ul>` : "<p>Este escenario no trae clave de respuestas: revisa el mapa y la libreta a mano.</p>"}
              <h4>Recorrido</h4><canvas class="t-route" data-route="${i}"></canvas><p><small>Naranjo: por dónde caminó (las partidas anteriores a esta versión no lo guardan). Puntos: sus estaciones.</small></p>
              <h4>Misiones</h4><p>${r.missions.map((m) => `${m.done ? "✔" : "○"} ${esc(m.title)}`).join(" · ")}</p>
              <h4>Logros</h4><p>${BADGES.filter((b) => s.progress?.done.includes(b.id)).map((b) => `${b.icon} ${esc(b.name)}`).join(" · ") || "Ninguno todavía"}</p>
              <h4>Libreta</h4>${s.stations.length ? `<ol>${s.stations.map((st) => `<li><b>Estación ${st.number}</b> · ${esc(st.rock || "sin nombre")} · ${st.measurements.length} mediciones${st.text ? `<br><small>${esc(st.text).replace(/\n/g, "<br>")}</small>` : ""}</li>`).join("")}</ol>` : "<p>Sin estaciones.</p>"}
              ${s.hazards ? `<p><small>Experiencia Real: ${s.hazards.falls} caídas.</small></p>` : ""}
            </td></tr>`
            : "";
        return `<tr data-row="${i}" class="${i === open ? "open" : ""}">
          <td><b>${esc(studentOf(r))}</b><br><small>${esc(r.info.name)} · ${esc(r.file)}</small></td>
          <td>${esc(r.title)}<br><small>${DIFFICULTY_NAMES[difficultyOf(s)]} · ${s.mode === "free" ? "libre" : `campaña, día ${s.clock.day}`}${s.survival ? " · Real" : ""}</small></td>
          <td>${(s.walked / 1000).toFixed(1).replace(".", ",")}</td><td>${s.stations.length}</td><td>${readings(s)}</td><td>${s.samples.length}</td>
          <td><small>${rocks(s).map(esc).join(", ") || "—"}</small></td>
          <td>${s.map.units.length} u · ${s.map.lines.length} l</td>
          <td>${r.missions.filter((m) => m.done).length}/${r.missions.length}</td>
          <td>${rankOf(s.progress?.xp ?? 0).name}<br><small>${s.progress?.xp ?? 0} pts</small></td>
          <td class="t-mark ${mark === null ? "" : mark >= 4 ? "pass" : "fail"}">${mark === null ? "—" : mark.toFixed(1).replace(".", ",")}</td>
        </tr>${detail}`;
      })
      .join("");
    root.innerHTML = `<div class="teacher-box">
      <div class="teacher-head"><h1>Modo profesor</h1><a href="./">Volver al juego</a></div>
      <p>Pide a cada alumno que escriba su nombre y guarde la partida en un archivo (<b>Esc → Partidas guardadas → Guardar la partida actual en un archivo</b>) y que te lo envíe. Carga aquí todos los archivos juntos: se leen en este computador, no se suben a ningún lado.</p>
      <label class="teacher-drop" id="teacher-drop"><input type="file" id="teacher-files" accept=".json,application/json" multiple hidden>
        <b>Elegir archivos de los alumnos</b> o arrastrarlos aquí</label>
      ${problems.length ? `<ul class="teacher-problems">${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      ${rows.length ? `<div class="teacher-tools"><button type="button" data-do="csv">Descargar tabla (CSV, para Excel)</button><button type="button" data-do="clear">Vaciar la lista</button></div>
      <div class="teacher-scroll"><table class="teacher-table"><thead><tr><th>Alumno</th><th>Escenario</th><th>Km</th><th>Estaciones</th><th>Mediciones</th><th>Muestras</th><th>Rocas nombradas</th><th>Mapa</th><th>Misiones</th><th>Rango</th><th>Nota sugerida</th></tr></thead><tbody>${table}</tbody></table></div>
      <p class="teacher-note">La nota sugerida compara el mapa, las estructuras, el perfil, la columna y el trabajo de terreno con el modelo (60 % de logro = 4,0). Solo existe en escenarios con clave de respuestas. Toca una fila para ver el detalle.</p>` : "<p>Aún no hay archivos cargados.</p>"}
      ${index ? `<p class="teacher-note">Escenarios de este juego: ${index.map((e) => esc(e.title)).filter((t, i, a) => a.indexOf(t) === i).join(", ")}.</p>` : ""}
    </div>`;
    const routeCanvas = root.querySelector<HTMLCanvasElement>("canvas.t-route");
    if (routeCanvas) drawRoute(routeCanvas, rows[Number(routeCanvas.dataset.route)]!);
    const input = root.querySelector<HTMLInputElement>("#teacher-files")!;
    input.onchange = () => void add([...(input.files ?? [])]);
    const drop = root.querySelector<HTMLElement>("#teacher-drop")!;
    drop.ondragover = (e) => (e.preventDefault(), drop.classList.add("over"));
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => {
      e.preventDefault();
      void add([...(e.dataTransfer?.files ?? [])]);
    };
  };
  const add = async (files: File[]) => {
    problems.length = 0;
    for (const file of files) {
      const row = await readRow(file);
      if (typeof row === "string") problems.push(row);
      else rows.push(row);
    }
    rows.sort((a, b) => studentOf(a).localeCompare(studentOf(b), "es"));
    draw();
  };
  root.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const what = target.closest<HTMLElement>("[data-do]")?.dataset.do;
    if (what === "csv") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["﻿" + csv(rows)], { type: "text/csv" }));
      a.download = "MineGeology - curso.csv";
      a.click();
      return;
    }
    if (what === "clear") return void ((rows.length = 0), (open = -1), draw());
    const row = target.closest<HTMLElement>("tr[data-row]");
    if (row) {
      const i = Number(row.dataset.row);
      open = open === i ? -1 : i;
      draw();
    }
  });
  draw();
}
