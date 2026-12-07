// Field points, ranks and badges ("logros"): a light layer of game over the field work. Every block broken,
// station, measurement, sample, kilometre and field test earns points; milestones earn badges. Nothing here
// changes the geology or the grade: it only cheers the student on.

export interface Progress {
  xp: number;
  /** Badges earned, in order. */
  done: string[];
  /** How many of each thing the student has done (actions) or reached (stations, km...). */
  counts: Record<string, number>;
}

export type Deed =
  | "block" | "carve" | "slump" | "station" | "measurement" | "sample" | "km" | "test" | "lupa" | "drink" | "rest"
  | "snack" | "spyglass" | "rocks" | "mission" | "outcrop" | "find";

/** Points for each one. */
const POINTS: Record<Deed, number> = {
  block: 2, carve: 4, slump: 2, station: 25, measurement: 10, sample: 15, km: 20, test: 8, lupa: 5, drink: 3, rest: 2,
  snack: 1, spyglass: 3, rocks: 3, mission: 120, outcrop: 6, find: 20,
};

export interface Badge {
  id: string;
  name: string;
  text: string;
  deed: Deed;
  /** Earned when the count of the deed reaches this. */
  at: number;
  icon: string;
}

export const BADGES: Badge[] = [
  { id: "golpe", name: "Primer golpe", text: "Rompiste tu primer bloque con el martillo.", deed: "block", at: 1, icon: "🔨" },
  { id: "picapedrero", name: "Picapedrero/a", text: "50 bloques rotos.", deed: "block", at: 50, icon: "⛏️" },
  { id: "competente", name: "Roca competente", text: "Abriste un hueco en roca firme que se sostiene sola.", deed: "carve", at: 1, icon: "🪨" },
  { id: "tunel", name: "Tunelero/a", text: "20 bloques sacados de paredes de roca firme.", deed: "carve", at: 20, icon: "🕳️" },
  { id: "hallazgo", name: "¡Hallazgo!", text: "Encontraste tu primer mineral o fósil dentro de la roca.", deed: "find", at: 1, icon: "🔮" },
  { id: "coleccion", name: "Coleccionista", text: "10 hallazgos de minerales y fósiles.", deed: "find", at: 10, icon: "🗃️" },
  { id: "derrumbe", name: "Talud inestable", text: "Viste una pared de roca débil derrumbarse.", deed: "slump", at: 1, icon: "⚠️" },
  { id: "afloramiento", name: "Ojo de terreno", text: "Descubriste 10 afloramientos.", deed: "outcrop", at: 10, icon: "👀" },
  { id: "estacion", name: "Primera estación", text: "Anotaste tu primera estación en la libreta.", deed: "station", at: 1, icon: "📒" },
  { id: "cartografo", name: "Cartógrafo/a", text: "10 estaciones de terreno.", deed: "station", at: 10, icon: "🗺️" },
  { id: "rumbo", name: "Rumbo y manteo", text: "Tu primera medida con la brújula.", deed: "measurement", at: 1, icon: "🧭" },
  { id: "estructural", name: "Geólogo/a estructural", text: "20 medidas con la brújula.", deed: "measurement", at: 20, icon: "📐" },
  { id: "muestra", name: "Primera muestra", text: "Tomaste una muestra para el laboratorio.", deed: "sample", at: 1, icon: "🧪" },
  { id: "lupa", name: "Ojo de lupa", text: "Miraste 10 rocas recién rotas con la lupa.", deed: "lupa", at: 10, icon: "🔍" },
  { id: "pruebas", name: "Químico/a de terreno", text: "5 pruebas de terreno: ácido, cortaplumas o raya.", deed: "test", at: 5, icon: "⚗️" },
  { id: "caminante", name: "Caminante", text: "1 km caminado en terreno.", deed: "km", at: 1, icon: "🥾" },
  { id: "montanista", name: "Montañista", text: "10 km caminados.", deed: "km", at: 10, icon: "🏔️" },
  { id: "catalejo", name: "Vista de cóndor", text: "Miraste los cerros con el catalejo.", deed: "spyglass", at: 1, icon: "🔭" },
  { id: "estero", name: "Agua del estero", text: "Llenaste la cantimplora en un estero.", deed: "drink", at: 1, icon: "💧" },
  { id: "mochila", name: "Mochila pesada", text: "10 trozos de roca en la mochila.", deed: "rocks", at: 10, icon: "🎒" },
  { id: "mision", name: "Misión cumplida", text: "Completaste una misión de terreno.", deed: "mission", at: 1, icon: "🏅" },
];

export const RANKS: [number, string][] = [
  [0, "Mechón de geología"],
  [150, "Ayudante de terreno"],
  [400, "Geólogo/a de campo"],
  [900, "Geólogo/a de exploración"],
  [1800, "Geólogo/a senior"],
  [3200, "Leyenda del mapeo"],
];

export const emptyProgress = (): Progress => ({ xp: 0, done: [], counts: {} });

export function rankOf(xp: number): { name: string; level: number; from: number; to: number | null } {
  let level = 0;
  for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i]![0]) level = i;
  return { name: RANKS[level]![1], level: level + 1, from: RANKS[level]![0], to: RANKS[level + 1]?.[0] ?? null };
}

export interface Gain {
  xp: number;
  badges: Badge[];
  /** The new rank, when the points carried the student up one. */
  rank: string | null;
}

function settle(p: Progress, deed: Deed, before: number, xp: number): Gain {
  const rank = rankOf(p.xp).level;
  p.xp += xp;
  const badges = BADGES.filter((b) => b.deed === deed && !p.done.includes(b.id) && (p.counts[deed] ?? 0) >= b.at && before < b.at);
  for (const b of badges) p.done.push(b.id);
  const now = rankOf(p.xp);
  return { xp, badges, rank: now.level > rank ? now.name : null };
}

/** The student did something `n` times. */
export function award(p: Progress, deed: Deed, n = 1): Gain {
  const before = p.counts[deed] ?? 0;
  p.counts[deed] = before + n;
  return settle(p, deed, before, POINTS[deed] * n);
}

/** The student has reached `value` of a running total (stations, km...): points only for what is new. */
export function reach(p: Progress, deed: Deed, value: number): Gain | null {
  const before = p.counts[deed] ?? 0;
  const whole = Math.floor(value);
  if (whole <= before) return null;
  p.counts[deed] = whole;
  return settle(p, deed, before, POINTS[deed] * (whole - before));
}

export function parseProgress(raw: unknown): Progress {
  const r = raw as Partial<Progress> | null;
  if (!r || typeof r !== "object" || !Number.isFinite(r.xp)) return emptyProgress();
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.counts ?? {})) if (Number.isFinite(v)) counts[k] = Math.max(0, v as number);
  return { xp: Math.max(0, r.xp!), done: Array.isArray(r.done) ? r.done.filter((d) => typeof d === "string") : [], counts };
}
