// Experiencia Real: the body in the field. Running spends stamina, the rocks carried in the pack make it
// heavier, and the weight both drains the stamina faster and makes it come back more slowly. Fatigue builds
// while the student pushes on and eases when they stop, faster sitting down. Water (the canteen, filled at the
// streams) and food (the energy of the day, and a few snacks in the pack) run down with the effort; without them
// the body recovers badly.

/** A piece of rock picked up after a blow: the unit it belongs to and what it weighs. */
export interface RockLoad {
  unit: string;
  kg: number;
}

export interface Survival {
  /** 0 to 100: what is left for running. */
  stamina: number;
  /** 0 to 100: how worn out the student is; at the top, running is no longer possible. */
  fatigue: number;
  rocks: RockLoad[];
  /** 0 to 100: water in the canteen and in the body. Filled again at a stream. */
  water: number;
  /** 0 to 100: food energy. A snack (colación) gives some back; dinner at camp fills it. */
  food: number;
  /** Snacks left for today. */
  snacks: number;
  /** For the teacher: the heaviest pack carried and how many pieces were broken off in all. */
  peakKg: number;
  collected: number;
  /** The gear taken out today (see hazards.ts), carried with the rocks. */
  gearKg?: number;
}

export const STAMINA_MAX = 100, FATIGUE_MAX = 100;
/** The pack holds this many pieces, and at most MAX_KG of rock; heavier loads drain the stamina sooner. */
export const MAX_ROCKS = 40;
export const MAX_KG = 25;
/** Fatigue added by one blow of the hammer: the hammer is work too. */
export const STRIKE_FATIGUE = 0.9;
/** Below this stamina, or above this fatigue, the student can no longer run. */
export const RUN_MIN_STAMINA = 1, RUN_MAX_FATIGUE = 90;

/** Snacks packed each morning. */
export const SNACKS_PER_DAY = 3;
/** Below this, thirst or hunger start to tell on the body. */
export const LOW = 20;

export function emptySurvival(): Survival {
  return { stamina: STAMINA_MAX, fatigue: 0, rocks: [], water: 100, food: 100, snacks: SNACKS_PER_DAY, peakKg: 0, collected: 0 };
}

const clamp = (v: number, low: number, high: number): number => Math.min(Math.max(v, low), high);
const round = (v: number): number => Math.round(v * 10) / 10;

/** The weight in the pack, in kilograms. */
export function loadKg(s: Survival): number {
  return round(s.rocks.reduce((sum, r) => sum + r.kg, 0));
}

/**
 * What a hand piece of rock of this resistance weighs, in kilograms: under a kilo for soft, porous beds, over
 * two for dense, hard lava and intrusives. A small random part, so no two pieces weigh the same.
 */
export function rockMass(resistance: number, jitter = 0.5): number {
  return round((0.7 + clamp(resistance, 0, 1) * 1.7) * (0.85 + 0.3 * clamp(jitter, 0, 1)));
}

/** Everything on the back: rocks and gear. */
export function carriedKg(s: Survival): number {
  return round(loadKg(s) + (s.gearKg ?? 0));
}

/** Adds a piece of rock to the pack. False when the pack is full or the piece is not a rock. */
export function carryRock(s: Survival, unit: string, kg: number): boolean {
  if (!unit || !(kg > 0) || s.rocks.length >= MAX_ROCKS || loadKg(s) + kg > MAX_KG + 1e-6) return false;
  s.rocks.push({ unit, kg: round(kg) });
  s.collected++;
  s.peakKg = Math.max(s.peakKg, loadKg(s));
  return true;
}

/** Whether the student still has the breath to run. */
export function canRun(s: Survival): boolean {
  return s.stamina > RUN_MIN_STAMINA && s.fatigue < RUN_MAX_FATIGUE && s.water > 0 && s.food > 0;
}

/**
 * Advances the body by `dt` seconds. `running` is a run actually taken (never when `canRun` is false);
 * `moving` says whether the student changed position on foot; `climb` is how much harder than flat ground the
 * way is (1 on the flat, more uphill or through scrub: the field-time factor's inverse); `sitting` is a rest.
 */
export function tickSurvival(s: Survival, dt: number, running: boolean, moving: boolean, climb = 1, sitting = false): void {
  const load = carriedKg(s);
  const uphill = Math.max(0, Math.min(climb, 4) - 1);
  // Thirst and hunger: the body recovers at half speed and tires on its own.
  const needy = s.water < LOW || s.food < LOW;
  const recover = needy ? 0.5 : 1;
  s.water = clamp(s.water - dt * (running ? 0.45 : moving ? 0.13 + uphill * 0.08 : 0.03), 0, 100);
  s.food = clamp(s.food - dt * (running ? 0.22 : moving ? 0.07 + uphill * 0.04 : 0.015), 0, 100);
  if (running) {
    // Heavier packs burn the stamina faster, and fatigue makes every step cost more.
    s.stamina = clamp(s.stamina - dt * (9 + load * 0.5 + uphill * 6) * (1 + s.fatigue / 120), 0, STAMINA_MAX);
    s.fatigue = clamp(s.fatigue + dt * (0.9 + load * 0.07 + uphill * 0.8), 0, FATIGUE_MAX);
    return;
  }
  // Walking recovers slower than standing still, and standing slower than sitting down.
  const rest = sitting ? 1.6 : moving ? Math.max(0.1, 0.45 - uphill * 0.25 - load * 0.008) : 1;
  s.stamina = clamp(s.stamina + dt * Math.max(2, 10 - load * 0.25) * rest * recover, 0, STAMINA_MAX);
  // Walking a loaded pack uphill still wears the student down; sitting is the real rest.
  const wear = (moving ? uphill * (0.35 + load * 0.03) + load * 0.012 : 0) + (needy ? 0.4 : 0);
  const ease = (sitting ? 7 : moving ? 0.5 : 1.5) * recover;
  s.fatigue = clamp(s.fatigue + dt * (wear - ease), 0, FATIGUE_MAX);
  // Out of breath, even walking wears the student down until they stop for a moment.
  if (s.stamina <= 0 && moving) s.fatigue = clamp(s.fatigue + dt * 2.4, 0, FATIGUE_MAX);
}

/** Water from a stream: the canteen fills quickly while the student stands in it. */
export function drink(s: Survival, dt: number): void {
  s.water = clamp(s.water + dt * 30, 0, 100);
}

/** A snack from the pack: false when none are left or the student is not hungry. */
export function eatSnack(s: Survival): boolean {
  if (s.snacks <= 0 || s.food >= 95) return false;
  s.snacks--;
  s.food = clamp(s.food + 40, 0, 100);
  return true;
}

/** A blow of the hammer: a little fatigue, and a little breath. */
export function strike(s: Survival): void {
  s.fatigue = clamp(s.fatigue + STRIKE_FATIGUE, 0, FATIGUE_MAX);
  s.food = clamp(s.food - 0.3, 0, 100);
  s.stamina = clamp(s.stamina - 1.5, 0, STAMINA_MAX);
}

/** A night in camp: the body is rested again, the rocks stay in the pack. */
export function rest(s: Survival): void {
  s.stamina = STAMINA_MAX;
  s.fatigue = 0;
  s.water = 100; // the canteen filled at camp
  s.food = 100;
  s.snacks = SNACKS_PER_DAY;
}

/** How fast the student walks with this body: the pack and the fatigue slow the step, down to about 55 %. */
export function walkFactor(s: Survival): number {
  const tired = s.fatigue > 50 ? ((s.fatigue - 50) / 50) * 0.3 : 0;
  return Math.max(0.55, walkLoadFactor(s) - tired);
}

/** Mild slowdown from the weight of the pack: with a full pack (25 kg) the student walks about 15 % slower. */
export function walkLoadFactor(s: Survival): number {
  return Math.max(0.8, 1 - carriedKg(s) / 165);
}

/** Reads a saved body, ignoring anything malformed; null when the save has no usable body. */
export function parseSurvival(raw: unknown): Survival | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const stamina = Number(r.stamina), fatigue = Number(r.fatigue);
  if (!Number.isFinite(stamina) || !Number.isFinite(fatigue)) return null;
  const rocks: RockLoad[] = [];
  if (Array.isArray(r.rocks)) {
    for (const item of r.rocks) {
      if (!item || typeof item !== "object") continue;
      const piece = item as Record<string, unknown>;
      const kg = Number(piece.kg);
      if (typeof piece.unit === "string" && piece.unit && Number.isFinite(kg) && kg > 0 && kg < 100) rocks.push({ unit: piece.unit, kg: round(kg) });
      if (rocks.length >= MAX_ROCKS) break;
    }
  }
  const num = (v: unknown, fallback: number, high = 100): number => (Number.isFinite(Number(v)) && v !== null && v !== "" ? clamp(Number(v), 0, high) : fallback);
  return {
    stamina: clamp(stamina, 0, STAMINA_MAX),
    fatigue: clamp(fatigue, 0, FATIGUE_MAX),
    rocks,
    water: num(r.water, 100),
    food: num(r.food, 100),
    snacks: Math.round(num(r.snacks, SNACKS_PER_DAY, SNACKS_PER_DAY)),
    peakKg: num(r.peakKg, loadKg({ rocks } as Survival), 1000),
    collected: Math.round(num(r.collected, rocks.length, 100000)),
    ...(Number.isFinite(Number(r.gearKg)) && r.gearKg !== undefined ? { gearKg: clamp(Number(r.gearKg), 0, 20) } : {}),
  };
}
