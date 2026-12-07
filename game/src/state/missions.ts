// Guided missions for each place: a short path through the work of a geologist in the field, from the first
// look around to the map and the section, and a card with the real geology the place is drawn from.

import type { Scenario } from "../format/types";
import type { GameState } from "./state";

export interface Mission {
  id: string;
  title: string;
  goal: string;
  /** How far along: done of total. */
  check: (state: GameState) => { done: number; total: number };
}

/** The geology of the region each place is modelled on: context to read, not answers to the map. */
export const PLACE_CARDS: Record<string, { region: string; text: string }> = {
  "quebrada-los-litres": {
    region: "Cordillera de la Costa de Chile central (Olmué, La Dormida)",
    text: "Aquí afloran lavas andesíticas del Cretácico Inferior, entre ellas las ocoítas, andesitas con grandes cristales de plagioclasa típicas de la Formación Veta Negra. Se intercalan con niveles marinos de arenisca calcárea y caliza, y sobre ellas vienen capas rojas continentales de arenisca y conglomerado. Es el registro de un arco volcánico que a ratos quedaba bajo el mar.",
  },
  "estero-las-tobas": {
    region: "Cordillera Principal de la Región del Maule",
    text: "La alta cordillera de Chile central guarda rellenos volcánicos y volcanoclásticos del Cenozoico, como los de la Formación Abanico: tobas, ignimbritas, lavas y sedimentos de lagos que llenaron cuencas limitadas por fallas. Más tarde esas cuencas se invirtieron y las intruyeron plutones de granodiorita del Mioceno.",
  },
  "cerro-amarillo": {
    region: "Cordillera Principal de Chile central, sobre Santiago",
    text: "Los cerros teñidos de amarillo, blanco y rojo delatan alteración hidrotermal. En esta franja de la cordillera, pórfidos del Mioceno y Plioceno intruyeron la secuencia volcánica y formaron los grandes yacimientos de cobre y molibdeno de pórfido, como Río Blanco–Los Bronces y El Teniente.",
  },
  "cerro-pizarras": {
    region: "Cordillera de la Costa de la Región del Biobío (Concepción)",
    text: "El basamento son rocas metamórficas del Paleozoico: pizarras, filitas y metaareniscas que fueron sedimentos marinos. El Batolito Costero, de granitoides del Carbonífero y Pérmico, las intruyó y cocinó en su borde, donde se forman corneanas. Encima descansan sedimentos más jóvenes, entre ellos las capas con carbón que se explotaron en Lota y Coronel.",
  },
  "valle-del-yeso-blanco": {
    region: "Cajón del Maipo, Cordillera Principal (Embalse El Yeso)",
    text: "Una sucesión del Jurásico y Cretácico Inferior: yeso que se formó al evaporarse un mar somero y que, por ser liviano y blando, sube en diapiros y deforma las capas; capas rojas continentales; y calizas y lutitas con amonites como las de la Formación Lo Valdés, que tiene su localidad tipo en el Cajón del Maipo. Todo fue plegado al levantarse los Andes.",
  },
};

const capped = (value: number, total: number) => ({ done: Math.min(value, total), total });

/** The missions of a place, built from what it holds: its units, faults and alteration. */
export function missionsFor(scenario: Scenario, tests: () => number): Mission[] {
  const outcropUnit = new Map(scenario.outcrops.map((o) => [o.id, o.observation?.unit]));
  const exposed = new Set(scenario.outcrops.map((o) => o.observation?.unit).filter((u): u is string => !!u));
  const faults = scenario.outcrops.some((o) => o.observation?.planes.some((p) => p.kind === "fault_plane"));
  const list: Mission[] = [
    { id: "reconocimiento", title: "Reconocimiento", goal: "Recorre el área: visita 3 afloramientos y abre tu primera estación.", check: (s) => capped(Math.min(s.found.visited.size, 3) + Math.min(s.stations.length, 1), 4) },
    { id: "pruebas", title: "Química de terreno", goal: "Haz 3 pruebas de terreno (ácido, cortaplumas o raya) en rocas recién rotas.", check: () => capped(tests(), 3) },
    {
      id: "unidades",
      title: "Todas las rocas",
      goal: `Describe en estaciones las ${exposed.size} rocas distintas que afloran en el área.`,
      check: (s) => capped(new Set(s.stations.map((st) => outcropUnit.get(st.outcrop)).filter((u) => u && exposed.has(u))).size, exposed.size),
    },
    { id: "brujula", title: "Rumbo y manteo", goal: "Mide 5 planos con la brújula (estratificación, foliación o diaclasas).", check: (s) => capped(s.stations.reduce((n, st) => n + st.measurements.filter((m) => m.type === "plane").length, 0), 5) },
  ];
  if (faults)
    list.push({ id: "falla", title: "Tras la falla", goal: "Encuentra una falla en terreno y mide su plano.", check: (s) => capped(s.stations.some((st) => st.measurements.some((m) => m.feature === "fault_plane")) ? 1 : 0, 1) });
  list.push(
    { id: "muestras", title: "Al laboratorio", goal: "Toma muestras de 2 rocas distintas.", check: (s) => capped(new Set(s.samples.map((m) => m.unit)).size, 2) },
    { id: "mapa", title: "El mapa", goal: "En el mapa (M), crea 2 unidades y dibuja al menos un contacto o falla.", check: (s) => capped(Math.min(s.map.units.length, 2) + Math.min(s.map.lines.length, 1), 3) },
    { id: "perfil", title: "El perfil", goal: "Traza un perfil (P) y dibuja en él al menos una unidad.", check: (s) => capped((s.section.line ? 1 : 0) + Math.min(s.section.polygons.length, 1), 2) },
    { id: "columna", title: "La historia", goal: "Arma la columna estratigráfica (C) con al menos 2 unidades.", check: (s) => capped(s.column.rows.length, 2) },
  );
  return list;
}
