// Experiencia Real: the gear checklist before leaving camp each morning, with the day's forecast.

import { GEAR, type Hazards, WEATHER_ICONS, WEATHER_NAMES, type Weather } from "../state/hazards";
import { esc } from "./html";

/** What every geologist always carries: it is not on the list, but it weighs. */
const ALWAYS = "martillo, brújula, lupa, libreta y lápices";
const ALWAYS_KG = 2.1;

const ADVICE: Record<Weather, string> = {
  clear: "Día despejado: el sol pega igual, sobre todo al mediodía.",
  hot: "Sol fuerte todo el día: sin gorro ni bloqueador llega la insolación, y se toma más agua.",
  cloudy: "Nublado: buen día para caminar, pero el tiempo puede cambiar.",
  wind: "Viento fuerte en las alturas: sin cortavientos el cuerpo se cansa más.",
  rain: "Lluvia: el suelo y la roca resbalan; las pendientes fuertes son peligrosas.",
  snow: "Nieve en altura: frío, poca visibilidad y suelo resbaladizo.",
};

export function openGear(root: HTMLElement, h: Hazards, day: number, forecast: Weather, go: (gear: string[]) => void): void {
  const chosen = new Set(h.gear.length ? h.gear : GEAR.map((g) => g.id));
  const draw = () => {
    const kg = ALWAYS_KG + GEAR.filter((g) => chosen.has(g.id)).reduce((s, g) => s + g.kg, 0);
    root.innerHTML = `<div class="gear-box" role="dialog" aria-label="Equipo del día">
      <h2>Día ${day}: antes de salir</h2>
      <p class="gear-forecast"><span>${WEATHER_ICONS[forecast]}</span> <b>Pronóstico: ${WEATHER_NAMES[forecast]}.</b> ${ADVICE[forecast]} El tiempo puede cambiar durante el día.</p>
      <p class="gear-note">Revisa la mochila. Cada cosa ayuda, y cada cosa pesa.</p>
      <ul class="gear-list">${GEAR.map(
        (g) => `<li><label><input type="checkbox" data-gear="${g.id}"${chosen.has(g.id) ? " checked" : ""}> <b>${esc(g.name)}</b> <small>${g.kg.toLocaleString("es-CL")} kg · ${esc(g.use)}</small></label></li>`,
      ).join("")}</ul>
      <p class="gear-note">Siempre llevas ${ALWAYS} (${ALWAYS_KG.toLocaleString("es-CL")} kg). <b>Peso del equipo: ${kg.toFixed(1).replace(".", ",")} kg</b></p>
      <button type="button" class="primary" data-go>Salir al terreno</button>
    </div>`;
    for (const box of root.querySelectorAll<HTMLInputElement>("[data-gear]"))
      box.onchange = () => (box.checked ? chosen.add(box.dataset.gear!) : chosen.delete(box.dataset.gear!), draw());
    root.querySelector<HTMLButtonElement>("[data-go]")!.onclick = () => {
      root.hidden = true;
      go([...chosen]);
    };
  };
  draw();
  root.hidden = false;
}
