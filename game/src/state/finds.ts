// Hallazgos: now and then a broken block of rock holds something worth keeping, a fossil or a mineral that
// really turns up in that kind of rock in Chile. They go to the student's collection (Esc → Logros) and earn
// points. A find is a field clue too, as in real field work: an ammonite says the rock was laid down in the sea.

export interface Find {
  id: string;
  name: string;
  icon: string;
  /** One or two sentences on what it is and where it turns up in Chile. */
  fact: string;
  /** Relative weight among the finds possible in the same rock. */
  weight: number;
  /** Whether it can turn up in a unit of this rock class and lithology. */
  in: (rockClass: string, lithology: string) => boolean;
}

const has = (lithology: string, ...words: string[]) => words.some((w) => lithology.toLowerCase().includes(w));
const igneous = (c: string) => c === "volcanic" || c === "hypabyssal" || c === "plutonic";

export const FINDS: Find[] = [
  { id: "amonite", name: "Amonite", icon: "🐚", weight: 3, fact: "Molusco marino del Jurásico y Cretácico. En la cordillera de Chile central aparecen en calizas que fueron fondo de mar hace más de 100 millones de años.", in: (c, l) => c === "sedimentary" && has(l, "amonites", "caliza") },
  { id: "bivalvo", name: "Bivalvo fósil", icon: "🦪", weight: 4, fact: "Conchas de almejas y ostras fósiles: indican un ambiente marino somero.", in: (c, l) => c === "sedimentary" && has(l, "caliza", "calcárea") },
  { id: "calcita", name: "Cristal de calcita", icon: "🧊", weight: 4, fact: "Carbonato de calcio. Burbujea con ácido clorhídrico: la prueba del HCl de tu libreta.", in: (c, l) => c === "sedimentary" && has(l, "caliza", "calcárea") },
  { id: "hoja", name: "Hoja fósil", icon: "🍃", weight: 4, fact: "Impresión de una hoja en lutita carbonosa: restos de plantas de antiguos pantanos y lagos.", in: (c, l) => has(l, "carbonosa", "lacustre") },
  { id: "pirita", name: "Cubo de pirita", icon: "✨", weight: 2, fact: "El «oro de los tontos»: sulfuro de hierro en cubos dorados. Se forma en lodos sin oxígeno y en vetas hidrotermales.", in: (c, l) => has(l, "carbonosa", "pizarra") || c === "hypabyssal" },
  { id: "jaspe", name: "Clasto de jaspe", icon: "🔴", weight: 3, fact: "Sílice roja muy dura, redondeada por ríos antiguos: los conglomerados guardan rocas de cordilleras ya erosionadas.", in: (_c, l) => has(l, "conglomerado", "brecha") },
  { id: "hematita", name: "Hematita", icon: "🟥", weight: 3, fact: "Óxido de hierro que tiñe de rojo las capas continentales: indica sedimentos depositados al aire, en clima seco.", in: (_c, l) => has(l, "roja", "rojos") },
  { id: "selenita", name: "Selenita", icon: "💎", weight: 5, fact: "Yeso transparente en láminas que se rayan con la uña. En Chile hay yeso de la evaporación de antiguos mares y lagunas.", in: (c) => c === "evaporite" },
  { id: "agata", name: "Geoda de ágata", icon: "🔮", weight: 3, fact: "Calcedonia en bandas que rellenó una burbuja de gas de la lava. Muy común en las andesitas de Chile central.", in: (c) => c === "volcanic" },
  { id: "zeolita", name: "Zeolita", icon: "❄️", weight: 2, fact: "Agujas blancas que crecen en las vesículas de lavas alteradas por agua caliente.", in: (c) => c === "volcanic" || c === "volcaniclastic" },
  { id: "pomez", name: "Pómez", icon: "☁️", weight: 4, fact: "Vidrio volcánico tan lleno de burbujas que flota en el agua: viene de erupciones explosivas.", in: (c, l) => c === "volcaniclastic" || has(l, "ignimbrita", "toba") },
  { id: "plagioclasa", name: "Fenocristal de plagioclasa", icon: "⬜", weight: 4, fact: "Los cristales blancos y tabulares de las andesitas porfídicas: crecieron en la cámara magmática antes de la erupción.", in: (c, l) => igneous(c) && has(l, "porf", "fenocristales", "pórfido") },
  { id: "cuarzo", name: "Cristal de cuarzo", icon: "🔷", weight: 3, fact: "Sílice en prismas de seis caras. Raya el vidrio: dureza 7 en la escala de Mohs.", in: (c) => c === "plutonic" || c === "hypabyssal" || c === "metamorphic" },
  { id: "turmalina", name: "Turmalina negra", icon: "⬛", weight: 1, fact: "Prismas negros y estriados que crecen en los últimos fluidos de un granito o granodiorita.", in: (c) => c === "plutonic" },
  { id: "epidota", name: "Epidota", icon: "🟩", weight: 2, fact: "Mineral verde pistacho de la alteración de rocas ígneas por fluidos calientes.", in: (c) => igneous(c) },
  { id: "quiastolita", name: "Quiastolita", icon: "✖️", weight: 3, fact: "Andalucita con una cruz oscura en su corte: crece en lutitas cocidas por el calor de un intrusivo (corneanas).", in: (_c, l) => has(l, "corneana") },
  { id: "granate", name: "Granate", icon: "🍷", weight: 2, fact: "Cristales rojos redondeados de rocas metamórficas: crecen con temperatura y presión altas.", in: (c) => c === "metamorphic" },
  { id: "crisocola", name: "Crisocola", icon: "🟢", weight: 1, fact: "Mineral de cobre verde azulado. Chile es el mayor productor de cobre del mundo: esta mancha es la pista que siguen los cateadores.", in: (c) => igneous(c) || c === "volcaniclastic" },
  { id: "cobre", name: "Cobre nativo", icon: "🟠", weight: 0.3, fact: "Cobre metálico puro, rarísimo. Se forma donde soluciones de cobre encuentran un ambiente reductor.", in: (c) => c === "volcanic" || c === "hypabyssal" },
  { id: "oro", name: "Pepita de oro", icon: "🥇", weight: 0.08, fact: "Oro en una veta de cuarzo. ¡Un hallazgo de una vez en la vida! Así empezaron los pirquineros del norte chico.", in: (c) => c === "plutonic" || c === "hypabyssal" || c === "metamorphic" },
];

/** Chance that a broken block of rock holds a find. */
export const FIND_CHANCE = 0.07;

/** The find in a block of this rock, from two random numbers in [0, 1); null most of the time. */
export function rollFind(rockClass: string, lithology: string, chance: number, pick: number): Find | null {
  if (chance >= FIND_CHANCE) return null;
  const here = FINDS.filter((f) => f.in(rockClass, lithology));
  const total = here.reduce((sum, f) => sum + f.weight, 0);
  let edge = 0;
  for (const f of here) if (pick * total < (edge += f.weight)) return f;
  return null;
}

/** The ids of the finds the student holds, from the counts of the progress ("find:amonite"...). */
export function foundIds(counts: Record<string, number>): Set<string> {
  return new Set(Object.keys(counts).filter((k) => k.startsWith("find:") && counts[k]! > 0).map((k) => k.slice(5)));
}
