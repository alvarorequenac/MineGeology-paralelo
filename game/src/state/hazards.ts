// Experiencia Real: the risks of a real field day. The weather changes during the day; strong sun without a hat
// and sunscreen, and little water, lead to heat stroke (insolación); wind, rain and snow chill the student who
// left the windbreaker at camp; steep, wet ground and tired legs make falls likely, and a fall hurts more without
// a helmet and heals slower without a first-aid kit. Each morning the student checks the gear to take: every item
// helps, and every item weighs.

import type { Environment } from "../world/blocks";
import { LOW, type Survival } from "./survival";

export type Weather = "clear" | "hot" | "cloudy" | "wind" | "rain" | "snow";

export const WEATHER_NAMES: Record<Weather, string> = { clear: "Despejado", hot: "Sol fuerte", cloudy: "Nublado", wind: "Viento", rain: "Lluvia", snow: "Nieve" };
export const WEATHER_ICONS: Record<Weather, string> = { clear: "🌤️", hot: "☀️", cloudy: "☁️", wind: "💨", rain: "🌧️", snow: "🌨️" };

export interface GearItem {
  id: string;
  name: string;
  /** What it is for, told on the checklist. */
  use: string;
  kg: number;
}

export const GEAR: GearItem[] = [
  { id: "agua", name: "Cantimplora llena", use: "sin ella sales con poca agua", kg: 1.5 },
  { id: "colaciones", name: "Colaciones", use: "sin ellas no hay qué comer hasta la noche", kg: 0.5 },
  { id: "gorro", name: "Gorro y bloqueador", use: "protegen del sol: sin ellos llega la insolación", kg: 0.2 },
  { id: "parka", name: "Cortavientos o parka", use: "abriga con viento, lluvia o nieve", kg: 0.8 },
  { id: "casco", name: "Casco", use: "una caída duele la mitad", kg: 0.45 },
  { id: "botiquin", name: "Botiquín", use: "una herida sana tres veces más rápido", kg: 0.4 },
  { id: "hcl", name: "Gotario de ácido (HCl 10 %)", use: "sin él no hay prueba de ácido", kg: 0.1 },
  { id: "gps", name: "GPS y pilas", use: "sin él no ves tu posición en coordenadas", kg: 0.3 },
];

export interface Hazards {
  /** Gear taken out today. */
  gear: string[];
  /** The day whose gear was checked; a new day asks again. */
  checked: number;
  weather: Weather;
  /** Field minutes of the day when the weather changes again. */
  changeAt: number;
  /** 0 to 100: heat taken from the sun; at 100, heat stroke. */
  heat: number;
  /** 0 to 100: how hurt the student is after falls; it slows the walk and heals while resting. */
  injury: number;
  falls: number;
}

export function emptyHazards(): Hazards {
  return { gear: GEAR.map((g) => g.id), checked: 0, weather: "clear", changeAt: 0, heat: 0, injury: 0, falls: 0 };
}

export const has = (h: Hazards, id: string): boolean => h.gear.includes(id);
export const gearKg = (h: Hazards): number => Math.round(GEAR.filter((g) => has(h, g.id)).reduce((s, g) => s + g.kg, 0) * 10) / 10;

/** The weather that follows, by the environment and how high the ground is; `r` is a random number in [0, 1). */
export function nextWeather(env: Environment, elevation: number, r: number): Weather {
  const table: [Weather, number][] =
    env === "desert"
      ? [["hot", 0.45], ["clear", 0.3], ["wind", 0.2], ["cloudy", 0.05]]
      : env === "forest"
      ? [["cloudy", 0.3], ["rain", 0.3], ["clear", 0.2], ["wind", 0.15], ["hot", 0.05]]
      : [["clear", 0.35], ["hot", 0.15], ["cloudy", 0.25], ["wind", 0.15], ["rain", 0.1]];
  let acc = 0;
  for (const [w, p] of table) {
    acc += p;
    if (r < acc) return w === "rain" && elevation > 3000 ? "snow" : w;
  }
  return "clear";
}

/** Sets the gear for the day and the morning weather. */
export function startDay(h: Hazards, s: Survival, day: number, gear: string[], weather: Weather, minutes: number): void {
  h.gear = gear;
  h.checked = day;
  h.weather = weather;
  h.changeAt = minutes + 90 + Math.random() * 120;
  h.heat = 0;
  if (!has(h, "agua")) s.water = Math.min(s.water, 35);
  if (!has(h, "colaciones")) s.snacks = 0;
}

export interface Moment {
  moving: boolean;
  running: boolean;
  sitting: boolean;
  /** Steepness of the ground underfoot, degrees. */
  slope: number;
  /** In a tunnel or the shade of a tree: out of the sun. */
  shaded: boolean;
  /** A random number in [0, 1) for the chance of a fall. */
  r: number;
}

export type HazardEvent = "fall" | "heatWarning" | "heatStroke" | "cold";

/** Advances the risks by `dt` seconds of play; returns what happened, for the messages. */
export function tickHazards(h: Hazards, s: Survival, dt: number, m: Moment): HazardEvent[] {
  const out: HazardEvent[] = [];
  const sunny = m.shaded ? 0 : h.weather === "hot" ? 1 : h.weather === "clear" ? 0.4 : 0;
  // The sun: much faster without a hat, faster with little water, and away in the shade or sitting down.
  const before = h.heat;
  const sunRate = sunny * (has(h, "gorro") ? 0.06 : 0.32) * (s.water < LOW ? 2 : 1) * (m.running ? 1.6 : 1);
  h.heat = Math.min(100, Math.max(0, h.heat + dt * (sunRate - (m.sitting || !sunny ? 0.5 : 0.04))));
  if (h.weather === "hot") s.water = Math.max(0, s.water - dt * 0.04);
  if (before < 60 && h.heat >= 60) out.push("heatWarning");
  if (h.heat >= 100) {
    out.push("heatStroke");
    h.heat = 55;
    s.stamina = 0;
    s.fatigue = Math.min(100, s.fatigue + 35);
  }
  // Cold and wet without the windbreaker: the body spends itself keeping warm.
  const cold = h.weather === "wind" ? 0.5 : h.weather === "rain" ? 1 : h.weather === "snow" ? 1.3 : 0;
  if (cold && !m.shaded) {
    const chill = cold * (has(h, "parka") ? 0.08 : 0.45);
    s.fatigue = Math.min(100, s.fatigue + dt * chill);
    s.food = Math.max(0, s.food - dt * chill * 0.1);
    if (!has(h, "parka") && Math.random() < dt / 40) out.push("cold");
  }
  // Falls: on steep ground, more so running, on wet ground or with tired legs.
  if (m.moving && m.slope > 28) {
    const wet = h.weather === "rain" || h.weather === "snow" ? 2.5 : 1;
    const chance = ((m.slope - 28) / 20) * 0.012 * (m.running ? 3 : 1) * wet * (s.fatigue > 70 ? 1.8 : 1);
    if (m.r < chance * dt) {
      out.push("fall");
      fall(h, s, 1);
    }
  }
  // Wounds heal slowly, three times faster with the first-aid kit, faster sitting.
  if (h.injury > 0) h.injury = Math.max(0, h.injury - dt * (has(h, "botiquin") ? 0.3 : 0.1) * (m.sitting ? 3 : 1));
  return out;
}

/** A fall: `severity` 1 for a slip, more for a drop from a height. */
export function fall(h: Hazards, s: Survival, severity: number): void {
  h.falls++;
  h.injury = Math.min(100, h.injury + severity * (has(h, "casco") ? 10 : 20));
  s.stamina = 0;
  s.fatigue = Math.min(100, s.fatigue + 10 * severity);
}

/** How much the wounds slow the walk: 1 unhurt, down to 0.6. */
export function injuryFactor(h: Hazards): number {
  return 1 - (h.injury / 100) * 0.4;
}

export function parseHazards(raw: unknown): Hazards | null {
  const r = raw as Partial<Hazards> | null;
  if (!r || typeof r !== "object") return null;
  const base = emptyHazards();
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    gear: Array.isArray(r.gear) ? r.gear.filter((g) => typeof g === "string") : base.gear,
    checked: num(r.checked, 0),
    weather: r.weather && r.weather in WEATHER_NAMES ? r.weather : "clear",
    changeAt: num(r.changeAt, 0),
    heat: Math.min(100, Math.max(0, num(r.heat, 0))),
    injury: Math.min(100, Math.max(0, num(r.injury, 0))),
    falls: num(r.falls, 0),
  };
}
