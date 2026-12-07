// Field tests on a fresh piece of rock, as a geologist does before naming it: a drop of dilute acid (HCl 10 %)
// for carbonates, the knife and the fingernail for hardness, and the streak on an unglazed porcelain plate.
// The answers come from what the rock is made of; they never name the rock: the student puts them together.

import type { Unit } from "../format/types";

export type FieldTest = "acid" | "knife" | "streak";

export const TEST_NAMES: Record<FieldTest, string> = { acid: "Gota de ácido (HCl)", knife: "Cortaplumas y uña", streak: "Raya en porcelana" };

const all = (u: Unit) => `${u.lithology} ${u.texture} ${u.description.field} ${u.description.hand_lens} ${u.thin_section ?? ""}`.toLowerCase();
const named = (u: Unit) => `${u.lithology} ${u.texture}`.toLowerCase();

export function fieldTest(unit: Unit, test: FieldTest): string {
  const name = named(unit), text = all(unit);
  if (test === "acid") {
    if (/dolom/.test(name)) return "Casi no reacciona en la roca; raspada con el cortaplumas, el polvo burbujea débilmente.";
    if (/caliza|limestone|m[aá]rmol|marble|coquina|travertin|calc[aá]re/.test(name)) return "Efervesce con fuerza: burbujas en cuanto cae la gota.";
    if (/calcita|calcite|calc[aá]re|carbonat|cemento de calcita/.test(text)) return "Burbujea débil, solo en algunos puntos o en el cemento entre los granos.";
    return "No reacciona: ni burbujas en la roca ni en el polvo raspado.";
  }
  if (test === "knife") {
    if (/yeso|gypsum|halita|halite|evapor/.test(name) || unit.rock_class === "evaporite") return "Se raya con la uña: dureza menor a 2,5.";
    if (/caliza|limestone|m[aá]rmol|marble|lutita|shale|pizarra|slate|esquisto|schist|filita|toba|tuff|ceniza|marga|arcill|dolom|limolita|siltstone/.test(name))
      return "La uña no la raya; el cortaplumas sí, con facilidad: dureza entre 3 y 5.";
    if (/arenisca|conglomerad|sandstone|grauvaca|brecha|breccia|redbeds/.test(name)) return "Los granos no se dejan rayar con el cortaplumas; el cemento que los une sí, y se desgrana un poco.";
    return "El cortaplumas no la raya y deja una marca de acero; un borde de la roca raya el vidrio: dureza mayor a 5,5.";
  }
  if (/hematit|redbeds|roja|rojo|rojiz/.test(text)) return "Raya rojiza a café rojiza.";
  if (/limonit|goethit|jarosit|ocre/.test(text)) return "Raya amarillo-café.";
  if (/basalt|andesit|gabro|gabbro|diorit|anfibol|piroxen|ofiol|serpentin/.test(text)) return "Raya gris verdosa, clara.";
  if (/pizarra|slate|lutita negra|carb[oó]n|grafit/.test(text)) return "Raya gris oscura.";
  return "Raya blanca o casi blanca.";
}

/** Buttons for the tests, and where their results are written; pair with wireTests. */
export function testsHtml(unit: Unit, done: FieldTest[] = []): string {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<div class="field-tests"><b>Pruebas de terreno</b> <small>cada una toma 2 minutos</small>
    <div class="field-test-buttons">${(Object.keys(TEST_NAMES) as FieldTest[]).map((t) => `<button type="button" data-test="${t}"${done.includes(t) ? " disabled" : ""}>${TEST_NAMES[t]}</button>`).join("")}</div>
    <ul class="field-test-results">${done.map((t) => `<li><b>${TEST_NAMES[t]}:</b> ${esc(fieldTest(unit, t))}</li>`).join("")}</ul></div>`;
}

/** Whether the acid dropper came out today (Experiencia Real may leave it at camp). */
let acidAtHand = () => true;
export function setAcidAtHand(check: () => boolean): void {
  acidAtHand = check;
}

/** Each test runs once per look at the rock; `done` is told of it (for the clock and the points). */
export function wireTests(root: ParentNode, unit: Unit, done: (test: FieldTest) => void): void {
  const box = root.querySelector(".field-tests");
  if (!box) return;
  box.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-test]");
    if (!button || button.disabled) return;
    const test = button.dataset.test as FieldTest;
    if (test === "acid" && !acidAtHand()) {
      const li = document.createElement("li");
      li.textContent = "No trajiste el gotario de ácido hoy: quedó en el campamento.";
      box.querySelector(".field-test-results")!.append(li);
      button.disabled = true;
      return;
    }
    button.disabled = true;
    const li = document.createElement("li");
    li.innerHTML = `<b>${TEST_NAMES[test]}:</b> `;
    li.append(fieldTest(unit, test));
    box.querySelector(".field-test-results")!.append(li);
    done(test);
  });
}
