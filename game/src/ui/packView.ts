// Experiencia Real: the pack, with the pieces of rock the student broke off and carries, and what they weigh.
// The rock is not named here: telling it apart is the student's work, at the lens. Each piece shows its colour,
// how hard it was to break, and its weight, and can be left behind to lighten the load.

import type { Scenario } from "../format/types";
import { MAX_KG, type Survival, loadKg } from "../state/survival";
import { esc } from "./html";

const hardness = (resistance: number): string => (resistance < 0.4 ? "blanda" : resistance < 0.7 ? "media" : "dura");
const kg = (v: number): string => `${v.toFixed(1).replace(".", ",")} kg`;

export class PackView {
  constructor(
    private readonly root: HTMLElement,
    private readonly scenario: Scenario,
    private readonly body: () => Survival | undefined,
    private readonly changed: () => void,
    private readonly close: () => void,
  ) {
    root.addEventListener("click", (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>("[data-do]");
      const s = this.body();
      if (!target || !s) return;
      const what = target.dataset.do;
      if (what === "close") return this.close();
      if (what === "drop") s.rocks.splice(Number(target.dataset.index), 1);
      else if (what === "empty") s.rocks.length = 0;
      else return;
      this.changed();
      this.draw();
    });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  hide(): void {
    this.root.hidden = true;
  }

  open(): void {
    this.draw();
    this.root.hidden = false;
  }

  private draw(): void {
    const s = this.body();
    if (!s) return;
    const total = loadKg(s);
    const rows = s.rocks
      .map((r, i) => {
        const unit = this.scenario.units.find((u) => u.key === r.unit);
        const colour = unit?.colour ?? "#8d8d86";
        return `<li><span class="swatch" style="background:${esc(colour)}"></span>Trozo de roca ${hardness(unit?.resistance ?? 0.5)} <b>${kg(r.kg)}</b> <button type="button" data-do="drop" data-index="${i}">Dejar</button></li>`;
      })
      .join("");
    this.root.innerHTML = `
      <div class="head"><b>Mochila</b> <small>${kg(total)} de ${MAX_KG} kg · ${s.rocks.length} trozo${s.rocks.length === 1 ? "" : "s"}</small>
        <button type="button" class="x" data-do="close" aria-label="Cerrar (I)" title="Cerrar (I)">✕</button></div>
      <p class="tip">Cada roca que rompes en Experiencia Real va a la mochila. Mientras más pesa, más rápido se gasta la stamina al correr y más te cansas al subir. Deja las que no necesites.</p>
      <div class="pack-meter"><span style="width:${Math.min(100, (total / MAX_KG) * 100).toFixed(0)}%"></span></div>
      ${s.rocks.length ? `<ul class="pack-list">${rows}</ul><button type="button" data-do="empty">Vaciar la mochila</button>` : `<p>La mochila está vacía. Martilla una roca hasta romperla para guardar un trozo.</p>`}`;
  }
}
