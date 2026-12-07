// The menu that Esc opens during the game: go on playing, saved games (save, load, delete, to and from a file),
// settings, back to the start screen, or close the game. The game stands still while it is open.

import { DEFAULT_SETTINGS, LIMITS, type Settings } from "../state/settings";
import type { SlotInfo } from "../state/slots";
import { esc } from "./html";

export interface MenuActions {
  resume: () => void;
  settings: () => Settings;
  setSettings: (s: Settings) => void;
  slots: () => SlotInfo[];
  /** Saves the attempt under a name; returns an error text, or null. */
  save: (name: string) => string | null;
  load: (id: string) => void;
  remove: (id: string) => void;
  /** Downloads a saved game, or the attempt as it is now when id is null. */
  download: (id: string | null) => void;
  /** Reads a file the student picked; resolves with an error text, or null when it loaded. */
  upload: (file: File) => Promise<string | null>;
  home: () => void;
  /** Opens the teacher's screen, where the students' files are read. */
  teacher: () => void;
  quit: () => void;
  /** The help text with the keys. */
  help: () => string;
  /** The missions of this place and its geological card. */
  missions: () => { title: string; summary: string; card: { region: string; text: string } | null; items: { title: string; goal: string; done: number; total: number; complete: boolean }[] };
  /** Field points, rank and every badge, earned or not. */
  progress: () => { xp: number; rank: string; next: number | null; badges: { icon: string; name: string; text: string; done: boolean }[]; finds: { icon: string; name: string; fact: string; done: boolean }[] };
  /** Default name for a new saved game. */
  defaultName: () => string;
}

type View = "main" | "saves" | "settings" | "help" | "badges" | "missions";

const LEVELS: Record<string, string> = { easy: "Fácil", medium: "Medio", hard: "Difícil" };
const date = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("es-CL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
/** The jump in the block world, told as a real person's jump (the figure is about 2.7 times as tall). */
const realCm = (m: number) => Math.round((m / 2.72) * 100);

export class GameMenu {
  private view: View = "main";
  private message = "";
  /** The saved game waiting for a second tap on "Eliminar". */
  private confirmDelete = "";
  openedAt = 0;

  constructor(private readonly root: HTMLElement, private readonly act: MenuActions) {
    root.addEventListener("click", (e) => void this.click(e));
    root.addEventListener("input", (e) => this.input(e));
    root.addEventListener("change", (e) => this.change(e));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(view: View = "main"): void {
    this.view = view;
    this.message = "";
    this.confirmDelete = "";
    this.openedAt = performance.now();
    this.draw();
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }

  /** Esc inside the menu: back to the main page, or out of the menu. */
  back(): void {
    if (this.view !== "main") return this.open("main");
    this.act.resume();
  }

  private async click(e: Event): Promise<void> {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-do]");
    if (!target) return;
    const what = target.dataset.do!, id = target.dataset.id ?? "";
    if (what === "resume") return this.act.resume();
    if (what === "view") return this.open(target.dataset.view as View);
    if (what === "home") return this.act.home();
    if (what === "teacher") return this.act.teacher();
    if (what === "quit") return this.act.quit();
    if (what === "save") {
      const name = this.root.querySelector<HTMLInputElement>("#save-name")?.value ?? "";
      const error = this.act.save(name);
      this.message = error ?? "Partida guardada.";
    } else if (what === "load") return this.act.load(id);
    else if (what === "delete") {
      if (this.confirmDelete !== id) {
        this.confirmDelete = id;
        this.message = "Toca «Eliminar» otra vez para borrarla.";
      } else {
        this.act.remove(id);
        this.confirmDelete = "";
        this.message = "Partida eliminada.";
      }
    } else if (what === "download") this.act.download(id || null);
    else if (what === "upload") return void this.root.querySelector<HTMLInputElement>("#save-file")?.click();
    else if (what === "defaults") this.act.setSettings({ ...DEFAULT_SETTINGS });
    this.draw();
  }

  private input(e: Event): void {
    const el = e.target as HTMLInputElement;
    const key = el.dataset.setting as keyof Settings | undefined;
    if (!key) return;
    const s = { ...this.act.settings() };
    if (el.type === "checkbox") (s as unknown as Record<string, boolean>)[key] = el.checked;
    else if (el.type === "text") (s as unknown as Record<string, string>)[key] = el.value;
    else (s as unknown as Record<string, number>)[key] = Number(el.value);
    this.act.setSettings(s);
    const out = this.root.querySelector(`[data-show="${key}"]`);
    if (out) out.textContent = this.shown(key, s);
  }

  private async change(e: Event): Promise<void> {
    const el = e.target as HTMLInputElement;
    if (el.id !== "save-file" || !el.files?.[0]) return;
    const error = await this.act.upload(el.files[0]);
    el.value = "";
    if (error) {
      this.message = error;
      this.draw();
    }
  }

  private shown(key: keyof Settings, s: Settings): string {
    if (key === "runSpeed") return `${Math.round(s.runSpeed * 100)} % de la velocidad al caminar`;
    if (key === "jumpHeight") return `${realCm(s.jumpHeight)} cm`;
    if (key === "sensitivity") return `× ${s.sensitivity.toFixed(1).replace(".", ",")}`;
    if (key === "viewDistance") return `${Math.round(s.viewDistance * 100)} %${s.viewDistance < 0.8 ? " (más liviano)" : ""}`;
    return "";
  }

  private draw(): void {
    const head = (title: string, back = true) =>
      `<div class="menu-head">${back ? `<button type="button" class="menu-back" data-do="view" data-view="main" aria-label="Volver">‹</button>` : ""}<h2>${title}</h2></div>`;
    const note = this.message ? `<p class="menu-note">${esc(this.message)}</p>` : "";
    let body = "";
    if (this.view === "main") {
      body = `${head("Menú", false)}
        <button type="button" class="menu-main primary" data-do="resume">Continuar</button>
        <button type="button" class="menu-main" data-do="view" data-view="saves">Partidas guardadas</button>
        <button type="button" class="menu-main" data-do="view" data-view="missions">Misiones y ficha del lugar</button>
        <button type="button" class="menu-main" data-do="view" data-view="badges">Logros, rango y colección</button>
        <button type="button" class="menu-main" data-do="view" data-view="settings">Configuración</button>
        <button type="button" class="menu-main" data-do="view" data-view="help">Controles</button>
        <button type="button" class="menu-main" data-do="home">Volver al inicio</button>
        <button type="button" class="menu-main" data-do="teacher">Modo profesor</button>
        <button type="button" class="menu-main" data-do="quit">Cerrar el juego</button>
        <p class="menu-tip">Tu avance también se guarda solo en este navegador después de cada acción.</p>`;
    } else if (this.view === "saves") {
      const rows = this.act
        .slots()
        .map((s) => {
          const what = `${esc(s.title)} · ${LEVELS[s.difficulty] ?? esc(s.difficulty)}${s.real ? " · Real" : ""} · ${s.mode === "free" ? "libre" : `día ${s.day}`} · ${String(s.km).replace(".", ",")} km · ${s.stations} estaciones`;
          return `<li><div><b>${esc(s.name)}${s.student ? ` · ${esc(s.student)}` : ""}</b><small>${what}<br>${date(s.savedAt)}</small></div>
            <span class="menu-row-buttons"><button type="button" data-do="load" data-id="${s.id}">Cargar</button><button type="button" data-do="download" data-id="${s.id}" title="Guardar en un archivo">Archivo</button><button type="button" data-do="delete" data-id="${s.id}" class="${this.confirmDelete === s.id ? "danger" : ""}">Eliminar</button></span></li>`;
        })
        .join("");
      body = `${head("Partidas guardadas")}
        <label class="menu-student">Tu nombre (va en la partida y en el archivo para el profesor)
          <input type="text" data-setting="studentName" maxlength="60" value="${esc(this.act.settings().studentName)}" placeholder="Nombre y apellido"></label>
        <div class="menu-save"><input id="save-name" type="text" maxlength="60" value="${esc(this.act.defaultName())}" aria-label="Nombre de la partida"><button type="button" class="primary" data-do="save">Guardar</button></div>
        ${note}
        <ul class="menu-slots">${rows || "<li><small>No hay partidas guardadas en este navegador.</small></li>"}</ul>
        <div class="menu-files"><button type="button" data-do="download" data-id="">Guardar la partida actual en un archivo</button><button type="button" data-do="upload">Cargar desde un archivo</button></div>
        <input id="save-file" type="file" accept=".json,.minegeology,application/json" hidden>
        <p class="menu-tip">Cargar una partida reemplaza el trabajo actual de ese escenario: guárdalo antes si lo quieres conservar.</p>`;
    } else if (this.view === "settings") {
      const s = this.act.settings();
      const range = (key: "runSpeed" | "jumpHeight" | "sensitivity" | "viewDistance", label: string, step: number) =>
        `<label class="menu-range"><span>${label} <output data-show="${key}">${this.shown(key, s)}</output></span>
          <input type="range" data-setting="${key}" min="${LIMITS[key][0]}" max="${LIMITS[key][1]}" step="${step}" value="${s[key]}"></label>`;
      const check = (key: "invertY" | "captureMouse" | "autoJump", label: string) =>
        `<label class="menu-check"><input type="checkbox" data-setting="${key}"${s[key] ? " checked" : ""}> ${label}</label>`;
      body = `${head("Configuración")}
        ${range("runSpeed", "Velocidad al correr", 0.05)}
        ${range("jumpHeight", "Altura del salto", 0.1)}
        ${range("sensitivity", "Sensibilidad del mouse", 0.1)}
        ${range("viewDistance", "Distancia de vista (bájala si el juego va lento)", 0.1)}
        ${check("captureMouse", "Mirar moviendo el mouse (clic en el paisaje para capturarlo, Esc para soltarlo)")}
        ${check("invertY", "Invertir el eje vertical del mouse")}
        ${check("autoJump", "Saltar solo al chocar con un escalón")}
        <button type="button" data-do="defaults">Volver a los valores iniciales</button>`;
    } else if (this.view === "missions") {
      const m = this.act.missions();
      body = `${head("Misiones")}
        <div class="menu-card"><b>${esc(m.title)}</b>${m.card ? `<small>${esc(m.card.region)}</small>` : ""}
          ${m.summary ? `<p>${esc(m.summary)}</p>` : ""}${m.card ? `<p><b>Contexto real.</b> ${esc(m.card.text)}</p>` : ""}</div>
        <ol class="menu-missions">${m.items
          .map((i) => `<li class="${i.complete ? "done" : ""}"><div><b>${i.complete ? "✔ " : ""}${esc(i.title)}</b> <small>${i.done}/${i.total}</small><br><small>${esc(i.goal)}</small></div><span class="menu-meter"><span style="width:${Math.round((i.done / Math.max(1, i.total)) * 100)}%"></span></span></li>`)
          .join("")}</ol>`;
    } else if (this.view === "badges") {
      const p = this.act.progress();
      const earned = p.badges.filter((b) => b.done).length;
      body = `${head("Logros y rango")}
        <p class="menu-rank"><b>★ ${esc(p.rank)}</b> · ${p.xp} puntos de terreno${p.next === null ? "" : ` · siguiente rango a los ${p.next}`}</p>
        <p class="menu-tip">${earned} de ${p.badges.length} logros. Los puntos suben con estaciones, medidas, muestras, bloques, kilómetros y pruebas de terreno.</p>
        <ul class="menu-badges">${p.badges.map((b) => `<li class="${b.done ? "done" : ""}"><span>${b.done ? b.icon : "🔒"}</span><div><b>${esc(b.name)}</b><small>${esc(b.text)}</small></div></li>`).join("")}</ul>
        <h3>Colección de hallazgos (${p.finds.filter((f) => f.done).length} de ${p.finds.length})</h3>
        <p class="menu-tip">Al romper roca a veces aparece un mineral o un fósil propio de esa roca. Cada roca guarda hallazgos distintos.</p>
        <div class="menu-finds">${p.finds.map((f) => `<div class="${f.done ? "" : "missing"}" title="${f.done ? esc(f.fact) : "Aún no lo encuentras"}"><span>${f.done ? f.icon : "❔"}</span>${f.done ? esc(f.name) : "¿?"}</div>`).join("")}</div>`;
    } else body = `${head("Controles")}<div class="menu-help">${this.act.help()}</div>`;
    this.root.innerHTML = `<div class="menu-box" role="dialog" aria-label="Menú">${body}</div>`;
  }
}
