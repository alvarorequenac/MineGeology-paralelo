// Settings of this browser, chosen in the menu (Esc): how fast running is, how high a jump goes, and how the
// mouse turns the view. They belong to the player, not to an attempt, so they are kept apart from the saves.

export interface Settings {
  /** Running speed over walking speed. */
  runSpeed: number;
  /** Height of a jump, in metres of the block world (the figure is FIGURE_SCALE times a real person). */
  jumpHeight: number;
  /** Multiplies how far the mouse turns the view. */
  sensitivity: number;
  /** Moving the mouse up looks down, as some players prefer. */
  invertY: boolean;
  /** A click on the landscape captures the mouse, and moving it turns the view, as in desktop block games. */
  captureMouse: boolean;
  /** Walking into a step a little too tall jumps it by itself. */
  autoJump: boolean;
  /** How far the land is drawn, over the usual distance: lower is lighter for slow school computers. */
  viewDistance: number;
  /** The student's name, written into saved games and files for the teacher. */
  studentName: string;
}

export const DEFAULT_SETTINGS: Settings = { runSpeed: 1.5, jumpHeight: 1.6, sensitivity: 1, invertY: false, captureMouse: true, autoJump: true, viewDistance: 1, studentName: "" };
export const LIMITS = { runSpeed: [1.1, 2.5], jumpHeight: [0.6, 5], sensitivity: [0.3, 3], viewDistance: [0.4, 1.6] } as const;
const KEY = "geomapper:settings";

const clamp = (v: unknown, [low, high]: readonly [number, number], fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, low), high) : fallback;
};

/** Reads saved settings, keeping the defaults for whatever is missing or out of range. */
export function parseSettings(text: string | null): Settings {
  let raw: Record<string, unknown> = {};
  try {
    raw = text ? (JSON.parse(text) as Record<string, unknown>) ?? {} : {};
  } catch {
    raw = {};
  }
  const d = DEFAULT_SETTINGS;
  return {
    runSpeed: clamp(raw.runSpeed, LIMITS.runSpeed, d.runSpeed),
    jumpHeight: clamp(raw.jumpHeight, LIMITS.jumpHeight, d.jumpHeight),
    sensitivity: clamp(raw.sensitivity, LIMITS.sensitivity, d.sensitivity),
    invertY: typeof raw.invertY === "boolean" ? raw.invertY : d.invertY,
    captureMouse: typeof raw.captureMouse === "boolean" ? raw.captureMouse : d.captureMouse,
    viewDistance: clamp(raw.viewDistance, LIMITS.viewDistance, d.viewDistance),
    autoJump: typeof raw.autoJump === "boolean" ? raw.autoJump : d.autoJump,
    studentName: typeof raw.studentName === "string" ? raw.studentName.slice(0, 60) : d.studentName,
  };
}

export function loadSettings(): Settings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Not kept in a private window.
  }
}
