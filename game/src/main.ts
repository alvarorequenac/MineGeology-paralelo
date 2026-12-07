import { type DayState, dayState, nextDay, remaining, spend, timeOfDay } from "./explore/clock";
import { Controls } from "./explore/controls";
import { discover, outcropInReach } from "./explore/discovery";
import { BODY_RADIUS, CLIMB_SPEED, EYE_HEIGHT, FLY_CEILING_M, FLY_SPEED, SCREEN_SPEED, pace, slopeAt, step } from "./explore/movement";
import { type Settings, loadSettings, saveSettings } from "./state/settings";
import { PLACE_CARDS, missionsFor } from "./state/missions";
import { WEATHER_ICONS, WEATHER_NAMES, fall, gearKg, has, injuryFactor, nextWeather, startDay, tickHazards } from "./state/hazards";
import { openGear } from "./ui/gearView";
import { setAcidAtHand } from "./tools/fieldTests";
import { FINDS, foundIds, rollFind } from "./state/finds";
import { BADGES, type Deed, type Gain, award, emptyProgress, rankOf, reach } from "./state/progress";
import { type SlotInfo, deleteSlot, describe, folderOf, importSlot, listSlots, parseSlot, readSlot, slotFile, writeSlot } from "./state/slots";
import { GameMenu } from "./ui/gameMenu";
import { FormatError, expandTruthMap, loadPracticeLitho, loadPracticeTruth, loadScenario } from "./format/loader";
import type { Outcrop, Truth } from "./format/types";
import { LOW, RUN_MAX_FATIGUE, canRun, carryRock, drink, eatSnack, loadKg, rest as restBody, rockMass, strike, tickSurvival, walkFactor } from "./state/survival";
import { PackView } from "./ui/packView";
import { type Tool, TOOL_NAMES, TOOL_USE, coverBlows, hardnessName, otherTool, rockBlows } from "./tools/hammer";
import { DIFFICULTIES, DIFFICULTY_NAMES, DIFFICULTY_TEXT, type Difficulty, applyDifficulty, available, difficultyOf, lensUnderCover, parseDifficulty, truthFor } from "./state/difficulty";
import { browserStore, clear, load, save, saveKey, serialize } from "./state/save";
import { type GameState, type Mode, newGame } from "./state/state";
import { type Field, measurable } from "./tools/fieldwork";
import { FieldPanel } from "./ui/fieldPanel";
import { MapBoard } from "./ui/mapboard";
import { NetView } from "./ui/netview";
import { ColumnView } from "./ui/columnView";
import { EvalView } from "./ui/evalView";
import { DrillView } from "./ui/drillView";
import { Model3dView } from "./ui/model3dView";
import { SectionView } from "./ui/sectionView";
import { Notebook } from "./ui/notebook";
import { type IconName, icon } from "./ui/icons";
import { logoSvg } from "./ui/logo";
import { Sound } from "./audio/sound";
import { MusicMenu, musicPicker } from "./ui/musicMenu";
import { Gyro, gyroAvailable } from "./explore/gyro";
import { type Hit, aimAt, rayHit } from "./explore/aim";
import { RockCard } from "./ui/rockCard";
import { closeLupaFull } from "./ui/lupa";
import { Minimap } from "./ui/minimap";
import { COVER } from "./world/blocks";
import { loadIndex, renderPicker } from "./ui/picker";
import { hasSavedAvatar, loadAvatar } from "./state/avatar";
import { AvatarView } from "./ui/avatarView";
import { DIG_STEPS_LIMIT, STEP_M, SUB, blockIndex, buildGrid, canDigDeeper, carveKey, ceilingAt, grassPatches, groundAt, heightAt, isCarved, levelOf, solidAt } from "./world/blocks";
import { SPYGLASS_DEFAULT, World } from "./world/world";
import { WATER_EARSHOT_M, distanceToWater } from "./world/rivers";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const overlay = $("overlay"), overlayTitle = $("overlay-title"), overlayText = $("overlay-text");
const overlayButton = $<HTMLButtonElement>("overlay-button"), overlaySecond = $<HTMLButtonElement>("overlay-second");
const WINDS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
/** How far the hammer reaches from the middle of the student's body, metres in a straight line: on foot or flying. */
const HAMMER_REACH_M = 7;
/** The tallest step the student climbs walking, in metres: one block of ground, but not a cliff. */
const WALK_STEP_UP = 3.2;
/**
 * Gravity in the block world, m/s²: the world is drawn about 2.7 times a real person's size (EYE_HEIGHT is 4.6 m
 * for eyes at 1.69 m), so a real jump's arc and timing need gravity scaled by as much.
 */
const GRAVITY = 9.81 * (EYE_HEIGHT / 1.69);
/** Take-off speed for a jump of this height, in metres of the block world (see Settings.jumpHeight). */
const jumpSpeed = (height: number) => Math.sqrt(2 * GRAVITY * height);
/** Between two blows when the button is held, ms: one swing of the hammer. */
const STRIKE_REPEAT_MS = 320;
/** How long "Ver con lupa" stays offered after a blow, and how far the student may wander from the rock. */
const LUPA_MS = 12000;
/** Rock weaker than this cannot stand over a hole broken into its wall: it slumps, as sand does in a block game. */
const WEAK_ROCK = 0.42;

interface Choice {
  label: string;
  action: () => void;
}

function show(title: string, text: string, first?: Choice, second?: Choice): void {
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  for (const [button, choice] of [[overlayButton, first], [overlaySecond, second]] as const) {
    button.hidden = !choice;
    button.textContent = choice?.label ?? "";
    button.onclick = choice?.action ?? null;
  }
  $("overlay-difficulty").hidden = true;
  overlay.hidden = false;
}

const DIFFICULTY_KEY = "geomapper:difficulty";
const REAL_KEY = "geomapper:real";
const REAL_TEXT =
  "Experiencia Real: el cuerpo en el terreno. Correr gasta stamina; las rocas que guardas pesan en la mochila; el cansancio, la sed y el hambre se notan. Llena la cantimplora en los esteros, come una colación (H) y siéntate a descansar (T).";

/** Whether Experiencia Real was last chosen in this browser. */
function rememberedReal(): boolean {
  try {
    return localStorage.getItem(REAL_KEY) === "1" || localStorage.getItem(DIFFICULTY_KEY) === "real";
  } catch {
    return false;
  }
}
const MODE_INTRO = (rules: { field_days: number; minutes_per_day: number; sample_limit: number }) =>
  `Modo campaña: ${rules.field_days} días de terreno de ${rules.minutes_per_day / 60} horas; caminar (más en pendiente o entre vegetación), medir y muestrear cuestan tiempo, y hay ${rules.sample_limit} muestras. ` +
  "Modo libre: sin reloj ni cansancio, muestras sin límite y resultados de laboratorio al instante.";

/** The level last chosen in this browser, or medium. */
function rememberedDifficulty(): Difficulty {
  try {
    return parseDifficulty(localStorage.getItem(DIFFICULTY_KEY)) ?? "medium";
  } catch {
    return "medium"; // no storage in a private window
  }
}

/**
 * The start of a new attempt: the level of difficulty and the mode. Resolves when the student picks a mode.
 */
function askNewGame(title: string, intro: string, truth: Truth | null, current: Difficulty, currentReal: boolean): Promise<{ difficulty: Difficulty; mode: Mode; real: boolean }> {
  let chosen: Difficulty = available(current, truth) ? current : "medium";
  let real = currentReal;
  return new Promise((resolve) => {
    const pick = (mode: Mode) => () => {
      try {
        localStorage.setItem(DIFFICULTY_KEY, chosen);
        localStorage.setItem(REAL_KEY, real ? "1" : "0");
      } catch {
        // Not remembered in a private window.
      }
      resolve({ difficulty: chosen, mode, real });
    };
    show(title, intro, { label: "Modo campaña (con tiempo)", action: pick("campaign") }, { label: "Modo libre (sin tiempo)", action: pick("free") });
    const row = $("overlay-difficulty");
    const draw = () => {
      row.innerHTML = `<div class="levels" role="radiogroup" aria-label="Dificultad">${DIFFICULTIES.map((d) => {
        const off = !available(d, truth);
        return `<button type="button" role="radio" data-level="${d}" aria-checked="${d === chosen}"${off ? ' disabled title="Necesita la clave de respuestas del modo práctica"' : ""}>${DIFFICULTY_NAMES[d]}</button>`;
      }).join("")}</div><p class="level-text">${DIFFICULTY_TEXT[chosen]}</p>
        <label class="real-toggle"><input type="checkbox" id="real-check"${real ? " checked" : ""}> <b>Experiencia Real</b></label>
        <p class="level-text real-text"${real ? "" : " hidden"}>${REAL_TEXT}</p>`;
      for (const b of row.querySelectorAll<HTMLButtonElement>("[data-level]")) b.onclick = () => ((chosen = b.dataset.level as Difficulty), draw());
      row.querySelector<HTMLInputElement>("#real-check")!.onchange = (e) => ((real = (e.target as HTMLInputElement).checked), draw());
    };
    draw();
    row.hidden = false;
  });
}
/** Fills every element marked data-icon with its icon, and its caption if it has one. */
function drawIcons(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-icon]")) {
    el.innerHTML = icon(el.dataset.icon as IconName) + (el.dataset.caption ? `<span>${el.dataset.caption}</span>` : "");
  }
}
drawIcons();
document.getElementById("overlay-logo")!.innerHTML = logoSvg(window.innerWidth < 520 ? 5 : 8);
// Touch screens get touch instructions; a mouse and keyboard get the keys.
document.documentElement.classList.toggle("touch", matchMedia("(pointer: coarse)").matches);

/** A line of field slang under the title, a different one each visit. */
const MOTTOS = [
  "«¡Vamos a terreno!»",
  "«La roca no miente, cachai.»",
  "«Más vale una buena libreta que mil fotos.»",
  "«El presente es la llave del pasado.»",
  "«Agua, bloqueador y martillo: lo demás se ve en terreno.»",
  "«Si no burbujea con ácido, no es caliza, po.»",
  "«Hecho con cariño desde la cordillera.»",
  "«Ojo con el talud, que se viene abajo.»",
];
const FOOT_RING = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]] as const;

/** Facts of Chilean geology, one on the start screen while the place loads. */
const FACTS = [
  "Chile tiene cerca de 90 volcanes activos: es parte del Cinturón de Fuego del Pacífico.",
  "La placa de Nazca se hunde bajo Sudamérica a unos 7 cm por año: de ahí los Andes, los volcanes y los terremotos.",
  "El terremoto de Valdivia de 1960 (magnitud 9,5) es el más grande registrado por instrumentos en la historia.",
  "El desierto de Atacama es el desierto no polar más seco del mundo: hay estaciones que casi nunca registran lluvia.",
  "Chuquicamata, en Calama, es uno de los rajos abiertos más grandes del mundo: cerca de 1 km de profundidad.",
  "Los pórfidos cupríferos de los Andes, como El Teniente, se formaron con fluidos de magmas hace pocos millones de años.",
  "En las calizas de la cordillera de Chile central hay amonites: esas rocas fueron fondo de mar en el Jurásico.",
  "El lapislázuli chileno sale de la cordillera de Ovalle: Chile y Afganistán son de los pocos productores del mundo.",
  "El Ojos del Salado (6.893 m) es el volcán más alto del mundo.",
  "El salar de Atacama guarda una de las mayores reservas de litio del planeta, en salmueras bajo la costra de sal.",
  "Los Andes centrales siguen subiendo: los terremotos levantan la costa de golpe, a veces más de un metro.",
  "El caliche de Atacama dio el salitre que hizo rica a la región a fines del siglo XIX.",
];
async function start(): Promise<void> {
  const fact = document.getElementById("overlay-fact");
  if (fact) fact.innerHTML = `<b>¿Sabías que…?</b> ${FACTS[Math.floor(Math.random() * FACTS.length)]!}`;
  const motto = document.getElementById("overlay-motto");
  if (motto) motto.textContent = MOTTOS[Math.floor(Math.random() * MOTTOS.length)]!;
  const params = new URLSearchParams(location.search);
  const index = await loadIndex();
  if (params.has("profesor")) {
    // The teacher's screen: no world, only the students' files.
    overlay.hidden = true;
    const { openTeacher } = await import("./ui/teacher");
    return openTeacher(document.getElementById("teacher")!, index);
  }
  if (!params.get("s") && index && index.length > 1) {
    const store = browserStore();
    show("", "Elige un escenario. Cada variante tiene otra geometría o afloramientos distintos, y su propio avance guardado.");
    renderPicker($("overlay-list"), index, (e) => !!store && !!load(store, e.scenario_id, e.variant));
    return;
  }
  const folder = (params.get("s") ?? index?.[0]?.folder ?? "quebrada-los-litres-a").replace(/[^a-z0-9-]/g, "");
  $("overlay-change").hidden = !index || index.length < 2;
  const read = async (path: string) => {
    const response = await fetch(`./${folder}/${path}`);
    // Static hosts and dev servers may answer a missing file with the site's own page.
    const missing = !response.ok || (response.headers.get("content-type") ?? "").includes("text/html");
    if (missing) throw new FormatError(`No se pudo descargar ${folder}/${path} (${response.status})`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const baked = await loadScenario(read);
  const bakedTruth = await loadPracticeTruth(read, baked.manifest);
  const litho = bakedTruth ? await loadPracticeLitho(read, baked.manifest) : null;
  const rules = baked.manifest.rules;
  const store = browserStore();
  const { scenario_id, variant } = baked.manifest;
  const intro = MODE_INTRO(rules) + (store ? "" : " Este navegador no permite guardar: el trabajo se perderá al cerrar la página.");
  let saved = store && load(store, scenario_id, variant);
  // A new attempt at another level, chosen before the page was loaded again: another level is another world.
  let fresh: { difficulty: Difficulty; mode: Mode; real: boolean } | null = null;
  const asked = parseDifficulty(params.get("d"));
  if (asked && params.get("nuevo")) {
    fresh = { difficulty: asked, mode: params.get("nuevo") === "free" ? "free" : "campaign", real: params.get("r") === "1" };
    params.delete("r");
    params.delete("nuevo");
    params.delete("d");
    history.replaceState(null, "", `?${params}`);
    if (store) clear(store, scenario_id, variant);
    saved = null;
  }
  // The world is built at the level of the saved attempt, or the one asked for in the address, or the last chosen.
  let difficulty: Difficulty = fresh?.difficulty ?? (saved ? difficultyOf(saved) : (asked ?? rememberedDifficulty()));
  if (!available(difficulty, bakedTruth)) difficulty = "medium";
  // The level shapes the scenario itself: how much rock shows, and whether it carries alteration.
  const scenario = applyDifficulty(baked, bakedTruth, difficulty);
  const truth = truthFor(bakedTruth, difficulty);
  const trueMap = bakedTruth && lensUnderCover(difficulty) ? expandTruthMap(bakedTruth, baked.manifest) : null;
  const grid = buildGrid(scenario);
  // At medium, some sectors of soil are drawn as bright green grass.
  if (difficulty === "medium") grid.grass = grassPatches(grid);
  const canvas = $<HTMLCanvasElement>("view");
  const world = new World(canvas);
  // One object for the whole attempt; "start over" refills it rather than replacing it.
  const state: GameState = saved ?? newGame(scenario, grid, undefined, fresh?.mode, difficulty, fresh?.real ?? false);
  // The blocks broken with the hammer in this attempt, before the world is meshed.
  if (state.dug?.length) {
    grid.dug = new Uint16Array(grid.nx * grid.ny * SUB * SUB);
    for (let i = 0; i + 1 < state.dug.length; i += 2) if (state.dug[i]! < grid.dug.length) grid.dug[state.dug[i]!] = Math.min(state.dug[i + 1]!, DIG_STEPS_LIMIT);
  }
  // The niches and tunnels broken into walls of strong rock.
  if (state.carved?.length) grid.carved = new Set(state.carved);
  const field: Field = { scenario, state, truth, assetUrl: (path) => `./${folder}/${path}` };
  const controls = new Controls(canvas, $("pad-move"), $("pad-look"));
  const hud = $("hud"), prompt = $("prompt"), workButton = $("work-button"), compassButton = $("compass-button");
  const spyButton = $<HTMLButtonElement>("spyglass-button"), spyInfo = $("spyglass-info");
  await world.build(scenario, grid);
  world.update(state.walker.x, state.walker.y);

  /** Where the feet stand: the top of the ground, or the floor of a tunnel carved into it. */
  let feet = heightAt(grid, state.walker.x, state.walker.y);
  // In a pool that filled a hole, the student floats with the head out of the water; X dives towards the bottom.
  let dive = 0, lastPool: number | undefined;
  const FLOAT_M = EYE_HEIGHT - 1.3;
  /**
   * The ground that holds the body: under its middle, or under its edge where that is higher but not above the
   * feet. So the body stands on the rim of a hole until it is well over it, instead of dropping in half inside
   * the wall beside it (where the camera looked through the wall into the empty background).
   */
  const supportAt = (x: number, y: number) => {
    let top = groundAt(grid, x, y, feet);
    for (const [ox, oy] of FOOT_RING) {
      const g = groundAt(grid, x + ox * BODY_RADIUS * 0.9, y + oy * BODY_RADIUS * 0.9, feet);
      if (g > top && g <= feet + 0.05) top = g;
    }
    return top;
  };
  const groundHere = () => {
    const bed = supportAt(state.walker.x, state.walker.y);
    const water = state.flight.on ? undefined : world.poolAt(state.walker.x, state.walker.y);
    return water === undefined ? bed : Math.max(bed, water - FLOAT_M - dive);
  };
  let eye = feet + EYE_HEIGHT;
  /** The eye without the jump, gliding over the steps; and the dip of the view on landing. */
  let eyeGround = eye, landDip = 0;
  /** Settings of this browser, applied as they change in the menu. */
  let settings: Settings = loadSettings();
  /** When the held button strikes again. */
  let nextStrike = 0;
  /** Set when the page is about to load something else: the autosave must not write over it. */
  let leaving = false;
  /**
   * The body as in a block game: the height of the feet (absolute, metres) and their vertical speed. Gravity
   * pulls the body down whenever there is air under the feet, after a jump or off a ledge alike; the ground only
   * catches it. jumpZ is how high the feet are over the ground under them.
   */
  let bodyZ = feet, jumpV = 0, jumpZ = 0, fallTop = feet;
  /** When the last "out of breath" warning may be repeated. */
  let runWarned = 0;
  /** Experiencia Real: sitting down to rest (T), standing in a stream, and the next breath when out of breath. */
  let sitting = false, wadingNow = false, drinkToast = false, nextBreath = 0, hungerWarned = 0;
  /** How far the eye sinks when sitting, and how much it has sunk now. */
  let sitDrop = 0;
  let playing = false;
  let fps = 0;
  let near = -1;
  let saveFailed = false;
  const origin = scenario.manifest.grid.origin;
  const persist = () => {
    if (leaving) return;
    if (store && !save(store, state)) saveFailed = true;
  };

  const onDay = (now: DayState): boolean => {
    if (now === "working") return true;
    setSpyglass(false);
    playing = false;
    panel.hide();
    notebook.hide();
    board.hide();
    net.hide();
    section.hide();
    column.hide();
    evaluation.hide();
    drill.hide();
    model.hide();
    rockCard.hide();
    document.exitPointerLock?.();
    persist();
    if (now === "day_over") {
      const body = state.survival;
      const effort = body ? ` En la mochila llevas ${loadKg(body).toFixed(1).replace(".", ",")} kg de roca (${body.rocks.length} trozos). En el campamento cenas, llenas la cantimplora, repones las colaciones y duermes: mañana empiezas descansado.` : "";
      show(`Fin del día ${state.clock.day}`, `Llevas ${(state.walked / 1000).toFixed(1)} km caminados y ${state.stations.length} estaciones. Quedan ${rules.field_days - state.clock.day} días de terreno.${effort}`, {
        label: `Comenzar el día ${state.clock.day + 1}`,
        action: () => {
          nextDay(state.clock, rules);
          if (state.survival) restBody(state.survival); // a night in camp: rested, the rocks still in the pack
          persist();
          begin();
        },
      });
    } else {
      show("Fin de la campaña", "Se acabaron los días de terreno. Aún puedes revisar tu libreta y el mapa.", { label: "Ver la libreta", action: () => { overlay.hidden = true; hud.hidden = false; notebook.open(); } });
    }
    return false;
  };
  // Free mode keeps no clock: nothing costs time and the day never ends.
  const charge = (minutes: number) => state.mode === "free" || onDay(spend(state.clock, minutes, rules));

  const resume = () => {
    panel.hide();
    notebook.hide();
    board.hide();
    net.hide();
    section.hide();
    column.hide();
    evaluation.hide();
    drill.hide();
    model.hide();
    rockCard.hide();
    pack.hide();
    closeLupaFull();
    // The mouse stays free: it is never captured by itself, so the buttons always answer a click.
  };
  const sound = new Sound();
  const panel = new FieldPanel($("field-panel"), field, charge, persist, resume, (colour) => {
    world.swing();
    world.chips(colour);
    sound.hammer();
  });
  const soundButton = $<HTMLButtonElement>("sound-button");
  const showSound = () => {
    soundButton.innerHTML = icon(sound.enabled ? "soundOn" : "soundOff");
    soundButton.title = soundButton.ariaLabel = sound.enabled ? "Sonido y música: activado" : "Sonido y música: apagado";
  };
  showSound();
  const musicSelect = $<HTMLSelectElement>("overlay-music");
  const musicMenu = new MusicMenu($("sound-menu"), soundButton, sound, () => {
    showSound();
    musicSelect.value = sound.enabled ? sound.style : "off";
  });
  musicPicker(musicSelect, sound);
  musicSelect.addEventListener("change", showSound);
  $("overlay-music-row").hidden = false;
  const notebook = new Notebook($("notebook"), field, rules, () => serialize(state), resume);
  const net = new NetView($("stereonet"), field, resume);
  const board = new MapBoard($("map"), scenario, grid, field, persist, () => command("KeyM"), () => command("KeyR"), () => command("KeyP"));
  const section = new SectionView($("section"), field, grid, persist, resume, litho);
  const column = new ColumnView($("column"), field, persist, resume);
  const evaluation = new EvalView($("evaluation"), field, grid, litho, resume);
  const here = () => ({ x: state.walker.x, y: state.walker.y, heading: state.walker.heading });
  const drill = new DrillView($("drill"), field, grid, litho, {
    position: here,
    charge: (minutes) => charge(minutes),
    changed: persist,
    close: resume,
    show3d: (id) => (resume(), model.open(id)),
  });
  const model = new Model3dView($("model3d"), field, grid, litho, {
    close: resume,
    position: here,
    pickCollar: (x, y) => (resume(), drill.open({ x, y })),
  });
  const minimap = new Minimap($<HTMLCanvasElement>("minimap"), scenario, grid, state);
  $("minimap").onclick = () => command("KeyM");
  let minimapFrame = 0;
  const rockCard = new RockCard($("rock-card"), scenario, field.assetUrl ?? ((path) => path), resume);

  // The hammer anywhere: a tap (or a click) on rock in front and in reach swings it there, and "Ver con lupa" is offered.
  const lupaButton = $<HTMLButtonElement>("lupa-button");
  // The key shows next to the words on a keyboard; on a touch screen the CSS hides it.
  lupaButton.innerHTML = icon("lens") + `<span>Ver con lupa<span class="key"> (Q)</span></span>`;
  /** What was hammered last and where the student stood, while its "Ver con lupa" is offered. */
  let hammered: { key: string; outcrop: number; x: number; y: number; standX: number; standY: number; until: number; fault: boolean; buried: boolean } | null = null;
  /** Blows each near block has taken, before its hardness gives way. Runtime only: a new attempt starts whole. */
  const strikes = new Map<number, number>();
  let toastText = "", toastUntil = 0;
  const toast = (text: string) => ((toastText = text), (toastUntil = performance.now() + 2600));
  /** A tip that repeats itself is noise: each kind is told once a session. */
  const told = new Set<string>();
  const tip = (key: string, text: string) => void (told.has(key) || (told.add(key), toast(text)));
  // Field points, rank and badges.
  const rankBox = $("rank"), badgeBox = $("badge");
  const badgeQueue: { icon: string; name: string; text: string; xp: string }[] = [];
  let badgeUntil = 0;
  const showRank = () => {
    const p = state.progress ??= emptyProgress();
    const r = rankOf(p.xp);
    const share = r.to === null ? 1 : (p.xp - r.from) / (r.to - r.from);
    const html = `<span class="rank-star">★${r.level}</span> <b>${r.name}</b><span class="long"> · ${p.xp} pts</span><span class="rank-track"><span style="width:${Math.round(share * 100)}%"></span></span>`;
    if (rankBox.innerHTML !== html) rankBox.innerHTML = html;
  };
  const celebrate = (g: Gain | null) => {
    if (!g || g.xp <= 0) return;
    for (const b of g.badges) badgeQueue.push({ icon: b.icon, name: `¡Logro! ${b.name}`, text: b.text, xp: `+${g.xp} pts` });
    if (g.rank) badgeQueue.push({ icon: "★", name: "¡Subiste de rango!", text: `Ahora eres ${g.rank}.`, xp: "" });
    if (g.badges.length || g.rank) sound.chime();
    rankBox.classList.remove("bump");
    void rankBox.offsetWidth;
    rankBox.classList.add("bump");
    showRank();
  };
  // Guided missions of this place.
  const missions = missionsFor(scenario, () => state.progress?.counts.test ?? 0);
  const missionHint = $("mission-hint");
  const checkMissions = () => {
    const p = (state.progress ??= emptyProgress());
    let current: string | null = null;
    for (const m of missions) {
      const { done, total } = m.check(state);
      const key = `m:${m.id}`;
      if (done >= total && !p.done.includes(key)) {
        p.done.push(key);
        badgeQueue.push({ icon: "🏅", name: `Misión cumplida: ${m.title}`, text: m.goal, xp: "+120 pts" });
        gain("mission");
      }
      if (current === null && !p.done.includes(key)) current = `<b>Misión:</b> ${m.title} · ${done}/${total}<span class="long"> · ${m.goal}</span>`;
    }
    const html = current ?? "<b>¡Todas las misiones cumplidas!</b>";
    if (missionHint.innerHTML !== html) missionHint.innerHTML = html;
  };
  const gain = (deed: Deed, n = 1) => {
    const p = (state.progress ??= emptyProgress()), before = p.xp;
    celebrate(award(p, deed, n));
    void before;
  };
  const track = (deed: Deed, value: number) => celebrate(reach((state.progress ??= emptyProgress()), deed, value));
  const showBadges = (now: number) => {
    if (now < badgeUntil) return;
    // Badges, ranks and missions are kept quiet on screen: they are in Esc → Logros. Only a chime tells of one.
    badgeQueue.length = 0;
    badgeBox.hidden = true;
    const next = badgeQueue.shift();
    if (!next) return;
    badgeBox.innerHTML = `<span class="badge-icon">${next.icon}</span><span class="badge-words"><b>${next.name}</b><small>${next.text}</small></span><span class="badge-xp">${next.xp}</span>`;
    badgeBox.hidden = false;
    badgeBox.classList.remove("pop");
    void badgeBox.offsetWidth;
    badgeBox.classList.add("pop");
    world.sparkle();
    badgeUntil = now + 3400;
  };
  const dropLupa = () => {
    hammered = null;
    lupaButton.hidden = true;
  };
  /** Blows a block takes with the end of the hammer in use (see tools/hammer.ts), and with the other end. */
  const blowsFor = (tool: Tool, resistance: number | null, cover: number): number =>
    resistance === null ? coverBlows(tool, cover) : rockBlows(tool, resistance);
  /** "(con el martillo: 2, cambia con E)" when the other end would break it sooner. */
  const betterTool = (resistance: number | null, cover: number): string => {
    const tool = world.toolSide, other = otherTool(tool);
    const theirs = blowsFor(other, resistance, cover);
    return theirs < blowsFor(tool, resistance, cover) ? ` Con ${other === "martillo" ? "el martillo" : "la picota"} bastarían ${theirs}: cámbialo con E.` : "";
  };
  /** Experiencia Real: each blow tires a little, and a broken piece of rock goes into the pack. */
  const blowTires = () => state.survival && strike(state.survival);
  const pocket = (unitKey: string | undefined, resistance: number): void => {
    const body = state.survival;
    if (!body || !unitKey) return;
    const kg = rockMass(resistance, Math.random());
    if (carryRock(body, unitKey, kg)) tip("pack-rock", `Guardaste un trozo de roca de ${kg.toFixed(1).replace(".", ",")} kg en la mochila (${loadKg(body).toFixed(1).replace(".", ",")} kg en total).`);
    else toast("La mochila está llena: deja algunas rocas (I) para guardar más.");
  };
  /** The rock under the hammer: an outcrop (its index), loose weathered rock, or none (soil, gravel, vegetation). */
  /** Medium and easy: the rock under the soil, from the true map; null where it is not known. */
  const underCover = (x: number, y: number): Outcrop | null => {
    const ix = Math.min(Math.max(Math.floor(x / grid.cell), 0), grid.nx - 1), iy = Math.min(Math.max(Math.floor(y / grid.cell), 0), grid.ny - 1);
    const unit = trueMap ? scenario.units[trueMap[ix + grid.nx * iy]!] : undefined;
    if (!unit) return lensUnderCover(difficulty) ? RockCard.nearest(scenario, x, y, 400) : null;
    return {
      id: `s${ix},${iy}`,
      position: { easting: origin.easting + x, northing: origin.northing + y, elevation: heightAt(grid, x, y) },
      cells: [],
      observation: { quality: "poor", unit: unit.key, features: [], planes: [], sampleable: false },
    };
  };
  const rockAt = (ix: number, iy: number): { outcrop: number } | { loose: true; fault: boolean } | null => {
    const cell = ix + grid.nx * iy;
    if (grid.outcrop[cell]! >= 0) return { outcrop: grid.outcrop[cell]! };
    // A block or two off an outcrop's edge still strikes it: the outcrop cells are coarse.
    for (let r = 1; r <= 1; r++) {
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const x = ix + i, y = iy + j;
          if (x >= 0 && y >= 0 && x < grid.nx && y < grid.ny && grid.outcrop[x + grid.nx * y]! >= 0) return { outcrop: grid.outcrop[x + grid.nx * y]! };
        }
      }
    }
    if (grid.cover[cell] === COVER.scree || grid.cover[cell] === COVER.rock) return { loose: true, fault: false };
    if (grid.cover[cell] === COVER.faultZone) return { loose: true, fault: true };
    return null;
  };
  /** True when the ground does not hide the spot struck from the student's eye. */
  const inSight = (target: { x: number; y: number; z: number }): boolean => {
    const ox = state.walker.x, oy = state.walker.y;
    const oz = groundHere() + state.flight.height + EYE_HEIGHT;
    const dx = target.x - ox, dy = target.y - oy, dz = target.z - oz;
    for (let i = 1; i < 10; i++) {
      const t = i / 10, x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      if (heightAt(grid, x, y) > z + 0.85 && solidAt(grid, x, y, z + 0.3)) return false;
    }
    return true;
  };
  const hammerAt = (sx: number, sy: number, how: "locked" | "mouse" | "touch"): boolean => {
    if (world.spyglassOn) return true; // a tap through the spyglass does nothing; it must not capture the mouse either
    if (!playing || anyOpen() || hud.hidden || !overlay.hidden || dayState(state.clock, rules) !== "working") return false;
    const explain = how !== "mouse"; // a plain click on far ground captures the mouse instead
    const r = world.screenRay(sx, sy);
    const hit = rayHit(grid, r.ox, r.oy, r.oz, r.dx, r.dy, r.dz, 80);
    if (!hit) return false;
    // Flying too: what counts is how far the rock is from the body, not whether the feet are on the ground.
    const body = groundHere() + state.flight.height + EYE_HEIGHT / 2;
    if (Math.hypot(hit.x - state.walker.x, hit.y - state.walker.y, hit.pz - body) > HAMMER_REACH_M)
      return explain && (toast(state.flight.height >= 3 ? "Demasiado lejos: baja o acércate volando a la roca para martillarla." : "Demasiado lejos: acércate a la roca para martillarla."), true);
    // Water cannot be broken: the streams and rivers keep their beds.
    // A hole that filled with water can still be dug deeper, as under water in a block game.
    if (grid.river?.[hit.ix + grid.nx * hit.iy] && !world.floodedAt(hit.x, hit.y)) return toast(hit.pz < hit.z - 1 ? "Sobre esa roca corre el estero: si la rompes se inunda todo. Pica hacia otro lado." : "Eso es agua: no se puede picar. Martilla la roca o el suelo de la orilla."), true;
    // Only what is in front of the student, and not hidden behind a rise: the hammer is not a long arm.
    const dx = hit.x - state.walker.x, dy = hit.y - state.walker.y, span = Math.hypot(dx, dy);
    const heading = (state.walker.heading * Math.PI) / 180;
    if (span > 1.4 && (dx * Math.sin(heading) + dy * Math.cos(heading)) / span < 0.2)
      return explain && (toast("Martilla lo que tienes delante: gira hacia la roca."), true);
    if (!inSight({ x: hit.x, y: hit.y, z: hit.pz })) return explain && (toast("La roca no se ve desde aquí: asómate o acércate."), true);
    const rock = rockAt(hit.ix, hit.iy);
    const buried = !rock && lensUnderCover(difficulty) ? underCover((hit.ix + 0.5) * grid.cell, (hit.iy + 0.5) * grid.cell) : null;
    const cover = grid.cover[hit.ix + grid.nx * hit.iy]!;
    const column = blockIndex(grid, hit.x, hit.y).index;
    // A blow under the top of the column strikes a block of the wall: it has its own count of blows.
    const wallLevel = levelOf(hit.pz) < levelOf(hit.z - 0.01) ? levelOf(hit.pz) : null;
    const index = wallLevel === null ? column : carveKey(column, wallLevel);
    const bottom = "Llegaste a la base del modelo: no se puede picar más hondo.";
    world.swing();
    if (!rock && !buried) {
      // Soil, gravel or leaf litter: soft, but not always one blow. It is not rock, so there is no lens to offer.
      const need = blowsFor(world.toolSide, null, cover);
      blowTires();
      const taken = (strikes.get(index) ?? 0) + 1;
      strikes.set(index, taken);
      world.chips(`#${grid.coverColours[cover]!.toString(16).padStart(6, "0")}`, hit);
      sound.hammer(null);
      crackAt(hit, wallLevel, taken, need);
      if (taken < need) return tip(`soil:${world.toolSide}`, `El suelo resiste: ${need - taken} golpe${need - taken === 1 ? "" : "s"} más.${betterTool(null, cover)}`), true;
      const broke = breakAt(hit, true, `#${grid.coverColours[cover]!.toString(16).padStart(6, "0")}`);
      if (!broke) return toast(bottom), true;
      strikes.delete(index);
      gain(broke === "slump" ? "slump" : "block");
      if (broke === "slump") return tip("slump-soil", "El suelo suelto no se sostiene: la pared se derrumba un escalón."), true;
      return tip("soil-block", "Rompiste un bloque de suelo: no es roca. Para la lupa, martilla un afloramiento o roca suelta."), true;
    }
    const outcrop = rock && "outcrop" in rock ? rock.outcrop : -1;
    const source = outcrop >= 0 ? scenario.outcrops[outcrop]! : (buried ?? RockCard.nearest(scenario, hit.x, hit.y));
    const unitKey = source?.observation?.unit;
    const unit = unitKey ? scenario.units.find((u) => u.key === unitKey) : undefined;
    const resistance = unit ? unit.resistance : null;
    const need = blowsFor(world.toolSide, resistance, cover);
    blowTires();
    const taken = (strikes.get(index) ?? 0) + 1;
    strikes.set(index, taken);
    world.chips(unit?.colour ?? "#8d8d86", hit);
    sound.hammer(resistance);
    crackAt(hit, wallLevel, taken, need);
    hammered = { key: outcrop >= 0 ? `o${outcrop}` : `${hit.ix},${hit.iy}`, outcrop, x: (hit.ix + 0.5) * grid.cell, y: (hit.iy + 0.5) * grid.cell, standX: state.walker.x, standY: state.walker.y, until: performance.now() + LUPA_MS, fault: !!rock && "fault" in rock && rock.fault, buried: !!buried };
    lupaButton.title = lupaButton.ariaLabel = "Ver con lupa (Q)";
    lupaButton.hidden = false;
    if (taken < need) {
      const left = need - taken, kind = resistance === null ? "" : ` ${hardnessName(resistance)}`;
      return tip(`rock:${kind}:${world.toolSide}`, `${left === 1 ? `La roca${kind} cede: un golpe más.` : `Roca${kind}: ${left} golpes más.`}${betterTool(resistance, cover)}`), true;
    }
    // Weak rock (tuff, gypsum, poorly cemented beds) cannot stand over a hole; strong rock can.
    const weak = (resistance ?? 0.5) < WEAK_ROCK;
    const broke = breakAt(hit, weak, unit?.colour ?? "#8d8d86");
    if (!broke) toast(bottom);
    else {
      strikes.delete(index);
      pocket(unitKey, unit?.resistance ?? 0.5);
      gain(broke === "slump" ? "slump" : "block");
      if (unit) rollForFind(unit.rock_class, unit.lithology);
      if (broke === "slump") tip("slump-rock", "Roca poco consolidada: no se sostiene y la pared se derrumba un escalón desde arriba.");
      else if (broke === "carve") (gain("carve"), tip("carve", "Roca competente: se mantiene firme sobre el hueco que abriste."));
    }
    return true;
  };
  /** Cracks spread over the block struck, blow by blow, so the student sees how much is left. */
  function crackAt(hit: Hit, wallLevel: number | null, taken: number, need: number): void {
    if (taken >= need) return world.crack(null);
    const { bx, by } = blockIndex(grid, hit.x, hit.y);
    const bottom = wallLevel !== null ? wallLevel * STEP_M : heightAt(grid, hit.x, hit.y) - STEP_M;
    world.crack({ bx, by, bottom, stage: Math.min(2, Math.floor((taken / need) * 3)) });
  }
  /**
   * As in a block game, each blow breaks the block struck: it drops one terrain step, down to the model's base.
   * Returns false where it cannot go deeper.
   */
  function breakBlock(x: number, y: number): boolean {
    const { bx, by, index } = blockIndex(grid, x, y);
    if (!canDigDeeper(grid, bx, by)) return false;
    let steps = (grid.dug?.[index] ?? 0) + 1;
    // Down into a hole carved under it: the top drops into the hole too.
    while (isCarved(grid, index, levelOf(heightAt(grid, x, y) - STEP_M - 0.01)) && steps < DIG_STEPS_LIMIT) {
      uncarve(index, levelOf(heightAt(grid, x, y) - STEP_M - 0.01));
      steps++;
    }
    world.dig(index, steps);
    const dug = (state.dug ??= []);
    const at = dug.findIndex((v, i) => i % 2 === 0 && v === index);
    if (at >= 0) dug[at + 1] = steps;
    else dug.push(index, steps);
    return true;
  }
  function uncarve(index: number, level: number): void {
    world.carve(index, level, false);
    const key = carveKey(index, level);
    state.carved = (state.carved ?? []).filter((k) => k !== key);
  }
  /**
   * Breaks the block struck: the top of its column, or a block of its wall below the top. There, weak ground
   * slumps (the column drops a step, as sand falls in a block game) and strong rock stays over the hole.
   */
  function breakAt(hit: Hit, weak: boolean, colour: string): "top" | "slump" | "carve" | null {
    const { index } = blockIndex(grid, hit.x, hit.y);
    const top = heightAt(grid, hit.x, hit.y), level = levelOf(hit.pz);
    if (level >= levelOf(top - 0.01)) return breakBlock(hit.x, hit.y) ? "top" : null;
    if (weak) {
      if (!breakBlock(hit.x, hit.y)) return null;
      world.collapse(hit.x, hit.y, level * STEP_M, top, colour, state.walker);
      sound.hammer();
      return "slump";
    }
    if (grid.base !== undefined && level * STEP_M < grid.base) return null;
    world.carve(index, level);
    (state.carved ??= []).push(carveKey(index, level));
    world.chips(colour, { x: hit.x, y: hit.y, z: level * STEP_M + 1 });
    return "carve";
  }

  /** Now and then a broken block holds a mineral or a fossil of that rock (see state/finds.ts). */
  const findCard = $("find-card");
  let findTimer = 0;
  function rollForFind(rockClass: string, lithology: string): void {
    const find = rollFind(rockClass, lithology, Math.random(), Math.random());
    if (!find) return;
    const p = (state.progress ??= emptyProgress()), key = `find:${find.id}`, first = !p.counts[key];
    p.counts[key] = (p.counts[key] ?? 0) + 1;
    gain("find");
    findCard.innerHTML = `<div class="find-icon">${find.icon}</div><b>${first ? "¡Nuevo hallazgo!" : "Otro hallazgo:"} ${find.name}</b><small>${find.fact}</small>`;
    findCard.hidden = false;
    sound.chime();
    world.sparkle();
    clearTimeout(findTimer);
    findTimer = window.setTimeout(() => (findCard.hidden = true), 5200);
    persist();
  }

  /** Opens what the hammer broke off: the station of the outcrop with the lens description, or the loose rock. */
  function openLupa(): void {
    const h = hammered;
    if (!h) return;
    gain("lupa");
    dropLupa();
    resume();
    document.exitPointerLock?.();
    if (h.outcrop >= 0) panel.open(scenario.outcrops[h.outcrop]!, true);
    else {
      if (h.buried) rockCard.open(underCover(h.x, h.y), `${h.x},${h.y}`, false, true);
      else rockCard.open(RockCard.nearest(scenario, h.x, h.y), `${h.x},${h.y}`, h.fault);
      charge(5); // a look with the lens, as at an outcrop
    }
  }
  lupaButton.onclick = () => openLupa();

  // The student's figure: the hand in first person, the whole figure in third person.
  const avatar = loadAvatar();
  world.setAvatar(avatar);

  // The end of the hammer ahead, remembered between visits: E or the button turns it round.
  const toolButton = $<HTMLButtonElement>("tool-button");
  const showTool = () => {
    const tool = world.toolSide;
    toolButton.dataset.tool = tool;
    toolButton.innerHTML = `${icon("hammer")}<span><b>${TOOL_NAMES[tool]}</b> <small>${TOOL_USE[tool]}</small></span><kbd>E</kbd>`;
  };
  function setTool(tool: Tool, announce = true): void {
    world.toolSide = tool;
    showTool();
    try {
      localStorage.setItem("geomapper:tool", tool);
    } catch {
      // Not saved in a private window.
    }
    if (announce) toast(tool === "picota" ? "Picota al frente: para suelo, grava y roca blanda." : "Martillo al frente: para roca dura (lavas, intrusivos, areniscas cementadas).");
  }
  try {
    setTool(localStorage.getItem("geomapper:tool") === "martillo" ? "martillo" : "picota", false);
  } catch {
    setTool("picota", false);
  }
  toolButton.onclick = () => (command("KeyE"), toolButton.blur());

  // Experiencia Real: stamina, fatigue and the pack, on the HUD; the pack opens with I or a tap on its weight.
  const bodyBars = $("body-bars"), packButton = $<HTMLButtonElement>("pack-button");
  const staminaFill = bodyBars.querySelector<HTMLElement>("#stamina-bar .bar-fill")!, fatigueFill = bodyBars.querySelector<HTMLElement>("#fatigue-bar .bar-fill")!;
  const waterFill = bodyBars.querySelector<HTMLElement>("#water-bar .bar-fill")!, foodFill = bodyBars.querySelector<HTMLElement>("#food-bar .bar-fill")!;
  const heatBar = $("heat-bar"), heatFill = heatBar.querySelector<HTMLElement>(".bar-fill")!, weatherChip = $("weather-chip");
  const eatButton = $<HTMLButtonElement>("eat-button"), restButton = $<HTMLButtonElement>("rest-button");
  eatButton.onclick = () => (command("KeyH"), eatButton.blur());
  restButton.onclick = () => (command("KeyT"), restButton.blur());
  let bodyText = "";
  const showBody = () => {
    const body = state.survival;
    bodyBars.hidden = !body || hud.hidden;
    if (!body) return;
    staminaFill.style.width = `${body.stamina.toFixed(1)}%`;
    staminaFill.classList.toggle("low", body.stamina < 25);
    fatigueFill.style.width = `${body.fatigue.toFixed(1)}%`;
    fatigueFill.classList.toggle("high", body.fatigue >= RUN_MAX_FATIGUE);
    waterFill.style.width = `${body.water.toFixed(1)}%`;
    waterFill.classList.toggle("low", body.water < LOW);
    foodFill.style.width = `${body.food.toFixed(1)}%`;
    foodFill.classList.toggle("low", body.food < LOW);
    const risk = state.hazards;
    heatBar.hidden = weatherChip.hidden = !risk;
    if (risk) {
      heatFill.style.width = `${risk.heat.toFixed(1)}%`;
      heatFill.classList.toggle("high", risk.heat >= 60);
      const chip = `${WEATHER_ICONS[risk.weather]} ${WEATHER_NAMES[risk.weather]}${risk.injury >= 1 ? ` · <span class="hurt">herido ${Math.round(risk.injury)} %</span>` : ""}`;
      if (weatherChip.innerHTML !== chip) weatherChip.innerHTML = chip;
    }
    const eatText = `Comer ×${body.snacks}`;
    if (eatButton.dataset.text !== eatText) (eatButton.dataset.text = eatText), (eatButton.innerHTML = `${eatText}<kbd>H</kbd>`);
    restButton.classList.toggle("on", sitting);
    const text = `${icon("backpack")}<span>Mochila ${loadKg(body).toFixed(1).replace(".", ",")} kg · ${body.rocks.length} roca${body.rocks.length === 1 ? "" : "s"}</span><kbd>I</kbd>`;
    if (text !== bodyText) packButton.innerHTML = bodyText = text;
  };
  const pack = new PackView($("pack"), scenario, () => state.survival, () => (persist(), showBody()), () => resume());
  packButton.onclick = () => (command("KeyI"), packButton.blur());
  const viewButton = $<HTMLButtonElement>("view-button");
  const setView = (third: boolean) => {
    world.thirdPerson = third;
    viewButton.innerHTML = icon(third ? "firstPerson" : "thirdPerson");
    viewButton.title = viewButton.ariaLabel = third ? "Volver a la vista en primera persona (V)" : "Verte desde atrás (V)";
    viewButton.classList.toggle("flying", third);
    try {
      localStorage.setItem("geomapper:view", third ? "third" : "first");
    } catch {
      // Not saved in a private window.
    }
  };
  try {
    setView(localStorage.getItem("geomapper:view") === "third");
  } catch {
    setView(false);
  }
  viewButton.onclick = () => (setView(!world.thirdPerson), viewButton.blur());

  // Tablets and phones: look around by turning the device itself.
  const gyro = new Gyro();
  const gyroButton = $<HTMLButtonElement>("gyro-button");
  const showGyro = () => {
    gyroButton.classList.toggle("flying", gyro.enabled);
    gyroButton.title = gyroButton.ariaLabel = gyro.enabled ? "Giroscopio activado: gira la tableta para mirar (toca para apagarlo)" : "Mirar girando la tableta (giroscopio)";
  };
  gyroButton.hidden = !gyroAvailable();
  showGyro();
  gyroButton.onclick = async () => {
    gyroButton.blur();
    if (gyro.enabled) gyro.disable();
    else if (await gyro.enable()) toast("Giroscopio activado: gira la tableta para mirar a tu alrededor. La cruz y el círculo siguen funcionando.");
    else toast("No se pudo usar el giroscopio: este equipo no lo tiene o no dio permiso para usarlo.");
    showGyro();
  };
  let overlayBeforeAvatar = false;
  const avatarView = new AvatarView($("avatar"), avatar, (a) => world.setAvatar(a), () => {
    avatarView.hide();
    if (overlayBeforeAvatar) overlay.hidden = false;
  });
  $("overlay-avatar").onclick = () => {
    overlayBeforeAvatar = !overlay.hidden;
    overlay.hidden = true;
    avatarView.open();
  };
  $("overlay-avatar-row").hidden = false;
  if (!hasSavedAvatar()) $("overlay-avatar").classList.add("first-time");
  const anyOpen = (): boolean => panel.isOpen || notebook.isOpen || board.isOpen || net.isOpen || section.isOpen || column.isOpen || evaluation.isOpen || drill.isOpen || model.isOpen || rockCard.isOpen || pack.isOpen || gameMenu.isOpen;
  /** Screens that stop the walk. The notebook does not: the student can read it, walk and look around. */
  const freezes = (): boolean => panel.isOpen || board.isOpen || net.isOpen || section.isOpen || column.isOpen || evaluation.isOpen || drill.isOpen || model.isOpen || rockCard.isOpen || pack.isOpen || gameMenu.isOpen;
  controls.allowLock = () => playing && !anyOpen() && overlay.hidden && !avatarView.isOpen;
  controls.onTap = hammerAt;

  // Settings: how fast the student runs, how high the jump, how the mouse looks around.
  const applySettings = () => {
    controls.sensitivity = settings.sensitivity;
    controls.invertY = settings.invertY;
    controls.captureMouse = settings.captureMouse;
    world.viewScale = settings.viewDistance;
  };
  applySettings();
  /** An unlock the game asked for itself (L), which must not open the menu. */
  let quietUnlock = false;
  const downloadText = (name: string, text: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  // Plain letters in file names: some browsers drop a name with accents and save the file as "download".
  const clean = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\\/:*?"<>|]+/g, " ").trim();
  const fileName = (info: SlotInfo) => `MineGeology - ${info.student ? `${clean(info.student)} - ` : ""}${clean(info.name) || "partida"}.json`;
  /** Puts a saved game in place of this browser's attempt at its scenario, and opens it. */
  const openSlot = (slot: { info: SlotInfo; data: string }): string | null => {
    if (!store) return "Este navegador no permite guardar partidas.";
    try {
      store.setItem(saveKey(slot.info.scenarioId, slot.info.variant), slot.data);
    } catch {
      return "No se pudo cargar: el almacenamiento del navegador está lleno.";
    }
    leaving = true; // the attempt now on screen must not write over the one just loaded
    gameMenu.hide();
    show(slot.info.title || scenario.manifest.title, `Cargando «${slot.info.name}»…`);
    location.search = `?s=${folderOf(slot.info)}`;
    return null;
  };
  const gameMenu: GameMenu = new GameMenu($("game-menu"), {
    resume: () => {
      gameMenu.hide();
      if (settings.captureMouse && !matchMedia("(pointer: coarse)").matches && controls.allowLock()) controls.lock();
    },
    settings: () => settings,
    setSettings: (next) => {
      settings = next;
      saveSettings(settings);
      applySettings();
    },
    slots: () => (store ? listSlots(store as Storage) : []),
    save: (name) => {
      if (!store) return "Este navegador no permite guardar partidas.";
      persist();
      return writeSlot(store, state, name, scenario.manifest.title, settings.studentName) ? null : "No se pudo guardar: el almacenamiento del navegador está lleno. Elimina alguna partida o guárdala en un archivo.";
    },
    load: (id) => {
      const slot = store && readSlot(store, id);
      if (slot) openSlot(slot);
    },
    remove: (id) => store && deleteSlot(store, id),
    download: (id) => {
      if (id && store) {
        const slot = readSlot(store, id);
        if (slot) downloadText(fileName(slot.info), slotFile(slot.info, slot.data));
        return;
      }
      persist();
      const stamp = new Date().toLocaleDateString("es-CL").replace(/\//g, "-");
      const info = { ...describeNow(`${scenario.manifest.title} ${stamp}`) };
      downloadText(fileName(info), slotFile(info, serialize(state)));
    },
    upload: async (file) => {
      const slot = parseSlot(await file.text());
      if (!slot) return "Ese archivo no es una partida de MineGeology, o está dañado.";
      if (store) importSlot(store, slot); // it stays in the list too
      return openSlot(slot);
    },
    teacher: () => {
      persist();
      leaving = true;
      gameMenu.hide();
      location.search = "?profesor=1";
    },
    home: () => {
      persist();
      leaving = true;
      gameMenu.hide();
      show("MineGeology", "Volviendo al inicio…");
      location.href = "./";
    },
    quit: () => {
      persist();
      leaving = true;
      gameMenu.hide();
      playing = false;
      sound.silence();
      // Run from "Jugar MineGeology.bat", the local server closes too; a page the game did not open cannot close itself.
      void fetch("./__cerrar", { method: "POST" }).catch(() => undefined);
      window.close();
      show("Juego cerrado", "Tu avance quedó guardado. Ya puedes cerrar esta pestaña del navegador (Ctrl + W).");
    },
    help: () => $("overlay-help").querySelector(".keys-help")!.innerHTML,
    missions: () => ({
      card: PLACE_CARDS[scenario.manifest.scenario_id] ?? null,
      summary: scenario.manifest.summary ?? "",
      title: scenario.manifest.title,
      items: missions.map((m) => ({ title: m.title, goal: m.goal, ...m.check(state), complete: !!state.progress?.done.includes(`m:${m.id}`) })),
    }),
    progress: () => {
      const p = (state.progress ??= emptyProgress()), r = rankOf(p.xp);
      return { xp: p.xp, rank: r.name, next: r.to, badges: BADGES.map((b) => ({ icon: b.icon, name: b.name, text: b.text, done: p.done.includes(b.id) })), finds: (() => { const got = foundIds(p.counts); return FINDS.map((f) => ({ icon: f.icon, name: f.name, fact: f.fact, done: got.has(f.id) })); })() };
    },
    defaultName: () => `${scenario.manifest.title} · ${state.mode === "free" ? "libre" : `día ${state.clock.day}`}`,
  });
  const describeNow = (name: string) => describe(state, name, scenario.manifest.title, undefined, settings.studentName);
  const openMenu = () => {
    setSpyglass(false);
    resume();
    sitting = false;
    persist();
    document.exitPointerLock?.();
    gameMenu.open();
  };
  // Esc while the mouse is captured frees it (the browser does that); in a game that is the menu.
  controls.onUnlock = () => {
    if (quietUnlock) return void (quietUnlock = false);
    if (playing && !leaving && !anyOpen() && overlay.hidden && !avatarView.isOpen && !hud.hidden) openMenu();
  };

  const command = (code: string): void => {
    if (hud.hidden || !overlay.hidden) return;
    if (gameMenu.isOpen) {
      // The Esc that freed the mouse can arrive after the menu opened: it must not close it at once.
      if (code === "Escape" && performance.now() - gameMenu.openedAt > 300) gameMenu.back();
      return;
    }
    if (code === "KeyZ") {
      if (!anyOpen() || world.spyglassOn) setSpyglass(!world.spyglassOn);
      return;
    }
    if (code === "Escape") {
      if (world.spyglassOn) return setSpyglass(false);
      if (musicMenu.isOpen) return musicMenu.hide();
      if (board.isOpen && board.cancelDrawing()) return; // first Esc drops the line being drawn
      if (section.isOpen && section.cancelDrawing()) return;
      if (anyOpen()) return resume();
      if (playing) openMenu();
      return;
    }
    // Any other command puts the spyglass away first.
    if (world.spyglassOn) setSpyglass(false);
    if (code === "KeyF") {
      if (!anyOpen()) toggleFlight();
      return;
    }
    if (code === "KeyV") {
      if (!anyOpen()) setView(!world.thirdPerson);
      return;
    }
    if (code === "KeyL") {
      // For those who prefer to look by moving the mouse: L captures it, L or Esc frees it.
      if (document.pointerLockElement) (quietUnlock = true), document.exitPointerLock?.();
      else if (!anyOpen() && playing) controls.lock();
      return;
    }
    if (code === "KeyB" && panel.isOpen) return resume();
    if (code === "KeyI") {
      if (pack.isOpen) return resume();
      if (!state.survival) return void toast("La mochila con peso es parte del nivel Experiencia Real.");
      resume();
      document.exitPointerLock?.();
      return pack.open();
    }
    if (code === "KeyH" || code === "KeyT") {
      const body = state.survival;
      if (!body) return void toast("Comer y descansar son parte de Experiencia Real: actívala al empezar un trabajo nuevo.");
      if (anyOpen() || state.flight.on) return;
      if (code === "KeyH") {
        if (eatSnack(body)) gain("snack"), toast(`Comes una colación: recuperas energía. Te quedan ${body.snacks}.`);
        else toast(body.snacks <= 0 ? "No te quedan colaciones: cenarás en el campamento." : "No tienes hambre todavía.");
      } else {
        sitting = !sitting;
        if (sitting) gain("rest");
        toast(sitting ? "Te sientas a descansar: el cansancio baja rápido, pero el reloj sigue corriendo. T o moverte para seguir." : "Sigues caminando.");
      }
      showBody();
      persist();
      return;
    }
    if (code === "KeyE") {
      // E turns the hammer round in the hand: the pick (picota) or the flat face (martillo) ahead.
      if (!anyOpen()) setTool(world.toolSide === "picota" ? "martillo" : "picota");
      return;
    }
    if (code === "KeyQ") {
      // Q looks: at what the hammer just broke off, or else works at the outcrop or looks at the loose rock.
      if (panel.isOpen || rockCard.isOpen) return resume();
      if (anyOpen()) return;
      if (hammered && performance.now() < hammered.until) return openLupa();
      code = "Work";
    }
    const wasOpen = { KeyM: board.isOpen, Work: panel.isOpen, KeyN: notebook.isOpen, KeyR: net.isOpen, KeyP: section.isOpen, KeyC: column.isOpen, KeyK: drill.isOpen, KeyG: model.isOpen, Evaluate: evaluation.isOpen }[code];
    if (wasOpen) return resume();
    // Close what is open without asking for the mouse: a capture granted late would freeze the panel about to open.
    panel.hide();
    notebook.hide();
    board.hide();
    net.hide();
    section.hide();
    column.hide();
    evaluation.hide();
    drill.hide();
    model.hide();
    rockCard.hide();
    document.exitPointerLock?.();
    if (code === "KeyM") board.open();
    else if (code === "KeyR") net.open();
    else if (code === "KeyP") section.open();
    else if (code === "KeyC") column.open();
    else if (code === "KeyK") drill.open();
    else if (code === "KeyG") model.open();
    else if (code === "Evaluate") evaluation.open();
    else if (code === "KeyN") notebook.open();
    else if (code === "Work" && dayState(state.clock, rules) === "working") {
      if (near >= 0) panel.open(scenario.outcrops[near]!);
      else if (looseRock) {
        rockCard.open(RockCard.nearest(scenario, looseRock.x, looseRock.y), `${looseRock.x},${looseRock.y}`, looseRock.fault);
        charge(5); // a look with the lens, as at an outcrop
      }
    } else if (code === "KeyB" && dayState(state.clock, rules) === "working") {
      if (near >= 0 && measurable(scenario.outcrops[near]!).length > 0) panel.openCompass(scenario.outcrops[near]!);
      else toast("Acércate a un afloramiento para medir con la brújula: estratificación, fallas u otros planos.");
    }
  };
  controls.onCommand = command;
  // A field test (acid, knife, streak) costs two minutes of the day and earns points.
  document.addEventListener("fieldtest", () => {
    gain("test");
    charge(2);
    persist();
  });
  $("map-button").onclick = () => command("KeyM");
  $("net-button").onclick = () => command("KeyR");
  $("section-button").onclick = () => command("KeyP");
  $("column-button").onclick = () => command("KeyC");
  $("drill-button").onclick = () => command("KeyK");
  $("model-button").onclick = () => command("KeyG");
  const evalButton = $("eval-button");
  evalButton.hidden = !truth;
  evalButton.onclick = () => command("Evaluate");
  $("notebook-button").onclick = () => command("KeyN");
  workButton.onclick = () => command("KeyQ");
  compassButton.onclick = () => command("KeyB");
  const flyButton = $<HTMLButtonElement>("fly-button"), flyPad = $("pad-fly");
  /** Free mode only. Landing puts the student back on the ground at once. */
  /** The view before taking off: flying switches to third person, to see the figure fly, and landing restores it. */
  let viewBeforeFlight: boolean | null = null;
  function toggleFlight(): void {
    if (state.mode !== "free") return;
    state.flight.on = !state.flight.on;
    if (state.flight.on) {
      viewBeforeFlight = world.thirdPerson;
      setView(true);
    } else {
      state.flight.height = 0;
      jumpZ = 0;
      jumpV = 0;
      bodyZ = fallTop = groundHere();
      if (viewBeforeFlight !== null) setView(viewBeforeFlight);
      viewBeforeFlight = null;
    }
    persist();
  }
  flyButton.onclick = () => (toggleFlight(), flyButton.blur());

  // The spyglass: held to the eye it brings the far hills close, in a round, pixelated view; the student stands still.
  let spyPower = SPYGLASS_DEFAULT;
  let spyText = "";
  const setSpyglass = (on: boolean) => {
    if (on && (!playing || anyOpen() || state.flight.height >= 3)) {
      if (state.flight.height >= 3) toast("Aterriza para usar el catalejo: en el aire no se sostiene firme.");
      return;
    }
    if (on) gain("spyglass");
    world.setSpyglass(on ? spyPower : 0);
    document.body.classList.toggle("spyglass", on);
    spyButton.classList.toggle("flying", on);
    spyButton.title = spyButton.ariaLabel = on ? "Guardar el catalejo (Z o Esc)" : "Catalejo: mirar de cerca lo lejano (Z)";
    spyInfo.hidden = !on;
    spyText = "";
    if (on) {
      dropLupa();
      world.update(state.walker.x, state.walker.y, true, state.walker.heading);
    }
  };
  const spyZoom = (factor: number) => {
    world.setSpyglass(Math.min(Math.max(world.spyglassPowerNow * factor, 4), 20));
    spyPower = world.spyglassPowerNow;
  };
  spyButton.onclick = () => (setSpyglass(!world.spyglassOn), spyButton.blur());
  spyInfo.querySelector<HTMLButtonElement>("[data-spy=in]")!.onclick = () => spyZoom(1.25);
  spyInfo.querySelector<HTMLButtonElement>("[data-spy=out]")!.onclick = () => spyZoom(0.8);
  spyInfo.querySelector<HTMLButtonElement>("[data-spy=close]")!.onclick = () => setSpyglass(false);
  /** What lies under the middle of the reticle, far away: distance, height and the kind of ground. */
  const COVER_NAMES = ["roca expuesta", "suelo", "aluvio", "derrubio", "vegetación", "zona de falla"];
  const spyReading = (): string => {
    const h = (state.walker.heading * Math.PI) / 180, p = (state.walker.pitch * Math.PI) / 180;
    const hit = rayHit(grid, state.walker.x, state.walker.y, eye, Math.cos(p) * Math.sin(h), Math.cos(p) * Math.cos(h), Math.sin(p), 3600, 2);
    const power = `<b>×${Math.round(world.spyglassPowerNow)}</b>`;
    const bearing = `${String(Math.round(state.walker.heading) % 360).padStart(3, "0")}° ${WINDS[Math.round(state.walker.heading / 45) % 8]}`;
    if (!hit) return `${power} · ${bearing} · cielo o fuera del área`;
    const cell = hit.ix + grid.nx * hit.iy;
    const ground = grid.outcrop[cell]! >= 0 ? "afloramiento" : (COVER_NAMES[grid.cover[cell]!] ?? "terreno");
    const metres = Math.round(Math.hypot(hit.x - state.walker.x, hit.y - state.walker.y) / 10) * 10;
    return `${power} · ${bearing} · a ${metres.toLocaleString("es-CL")} m<span class="long"> · cota ${Math.round(hit.z)} m</span> · ${ground}`;
  };
  $("help-button").onclick = () => {
    if (!playing) return;
    resume();
    setSpyglass(false);
    playing = false;
    document.exitPointerLock?.();
    persist();
    show("En pausa", "Tu avance se guarda solo en este navegador.", { label: "Continuar", action: begin });
    $("overlay-help").hidden = false;
  };
  window.addEventListener("resize", () => world.resize());
  // Safari ignores user-scalable=no: a pinch on the buttons must not zoom the whole page.
  for (const type of ["gesturestart", "gesturechange"]) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  window.addEventListener("pagehide", persist);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && persist());

  let mouseHinted = false;
  /** Seconds of play until the weather changes again. */
  let weatherIn = 240 + Math.random() * 240;
  if (state.hazards) world.setWeather(state.hazards.weather);
  setAcidAtHand(() => !state.hazards || has(state.hazards, "hcl"));
  const changeWeather = () => {
    const risk = state.hazards;
    if (!risk) return;
    const next = nextWeather(grid.environment, groundHere(), Math.random());
    weatherIn = 240 + Math.random() * 300;
    if (next === risk.weather) return;
    risk.weather = next;
    world.setWeather(next);
    toast(`El tiempo cambia: ${WEATHER_ICONS[next]} ${WEATHER_NAMES[next]}.${next === "rain" || next === "snow" ? " Cuidado en las pendientes." : next === "hot" ? " Protégete del sol." : ""}`);
  };
  function begin(): void {
    sound.start(); // a tap or a click started the game, so the browser lets the sound begin
    overlay.hidden = true;
    hud.hidden = false;
    playing = true;
    showRank();
    const risk = state.hazards, body = state.survival;
    if (risk && body && risk.checked !== state.clock.day) {
      // Experiencia Real: each morning, the gear and the forecast before leaving camp.
      playing = false;
      const forecast = nextWeather(grid.environment, groundHere(), Math.random());
      openGear($("gear"), risk, state.clock.day, forecast, (gear) => {
        startDay(risk, body, state.clock.day, gear, forecast, state.clock.minutes);
        body.gearKg = gearKg(risk) + 2.1;
        world.setWeather(forecast);
        weatherIn = 240 + Math.random() * 240;
        persist();
        begin();
      });
      return;
    }
    // As in a block game: the mouse is captured to look around; Esc frees it and opens the menu.
    if (settings.captureMouse && !matchMedia("(pointer: coarse)").matches && controls.allowLock()) {
      controls.lock();
      if (!mouseHinted) toast("Mueve el mouse para mirar · clic para martillar (mantén apretado para seguir) · Esc: menú");
      mouseHinted = true;
    }
  }

  $("overlay-help").hidden = false;
  const restart = (mode: Mode, real: boolean) => {
    if (store) clear(store, scenario_id, variant);
    const next = newGame(scenario, grid, undefined, mode, difficulty, real);
    Object.assign(state, next);
    if (!next.survival) delete state.survival;
    if (!next.hazards) delete state.hazards;
    sitting = false;
    state.dug = [];
    state.carved = [];
    world.clearDigs();
    jumpZ = 0;
    jumpV = 0;
    feet = bodyZ = fallTop = heightAt(grid, state.walker.x, state.walker.y);
    eye = eyeGround = feet + EYE_HEIGHT;
    world.update(state.walker.x, state.walker.y);
    persist();
    begin();
  };
  const choose = async () => {
    const next = await askNewGame(scenario.manifest.title, intro, bakedTruth, difficulty, state.survival ? true : rememberedReal());
    if (next.difficulty === difficulty) return restart(next.mode, next.real);
    // Another level is another world: load the page again with the choice, which starts the attempt.
    show(scenario.manifest.title, "Preparando el terreno…");
    params.set("d", next.difficulty);
    params.set("nuevo", next.mode);
    if (next.real) params.set("r", "1");
    location.search = `?${params}`;
  };
  const level = `nivel ${DIFFICULTY_NAMES[difficulty].toLowerCase()}${state.survival ? " con Experiencia Real" : ""}`;
  if (fresh) {
    show(scenario.manifest.title, `${DIFFICULTY_NAMES[difficulty]}${fresh.real ? " · Experiencia Real" : ""} · ${fresh.mode === "free" ? "modo libre" : "modo campaña"}. ${DIFFICULTY_TEXT[difficulty]}${fresh.real ? ` ${REAL_TEXT}` : ""}`, { label: "Comenzar", action: begin });
    persist();
  } else if (saved) {
    const where = state.mode === "free" ? `en modo libre, ${level}` : `en modo campaña, ${level}, día ${state.clock.day}`;
    show(scenario.manifest.title, `Tienes un trabajo guardado ${where}: ${state.stations.length} estaciones, ${(state.walked / 1000).toFixed(1)} km caminados.`, {
      label: "Continuar",
      action: () => (state.mode === "free" || dayState(state.clock, rules) === "working" ? begin() : onDay(dayState(state.clock, rules))),
    }, { label: "Empezar de nuevo (borra lo guardado)", action: () => void choose() });
  } else void choose();

  const slopeBox = $("slope");
  const showSlope = () => {
    if (state.flight.on) {
      slopeBox.className = "panel";
      slopeBox.innerHTML = `Volando a <b>${Math.round(state.flight.height)} m</b><span class="long"> sobre el suelo · Espacio sube, X baja, F aterriza. Para ver la roca hay que bajar.</span>`;
      return;
    }
    const s = slopeAt(grid, state.walker.x, state.walker.y, state.walker.heading);
    const degrees = Math.abs(s.degrees);
    const way = s.along > 0.02 ? "↑ sube" : s.along < -0.02 ? "↓ baja" : "plano";
    let text = `<span class="long">Pendiente hacia donde miras: </span><b>${degrees.toFixed(0)}°</b> (${Math.round(Math.abs(s.along) * 100)} %) ${way}`;
    if (state.mode === "campaign") {
      const ix = Math.min(Math.max(Math.floor(state.walker.x / grid.cell), 0), grid.nx - 1);
      const iy = Math.min(Math.max(Math.floor(state.walker.y / grid.cell), 0), grid.ny - 1);
      const kmh = pace(s.along, grid.cover[ix + grid.nx * iy]!);
      text += ` · ${kmh.toFixed(1).replace(".", ",")} km/h<span class="long"> · ${(6 / kmh).toFixed(1).replace(".", ",")} min cada 100 m</span>`;
    }
    slopeBox.className = `panel ${degrees < 8 ? "easy" : degrees < 20 ? "moderate" : degrees < 30 ? "hard" : "steep"}`;
    slopeBox.innerHTML = text;
  };

  let last = performance.now();
  let sinceCheck = 1, sinceSave = 0;
  let walking = false, runningNow = false;
  let lastClock = "";
  let looseRock: { x: number; y: number; fault: boolean } | null = null;
  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.25); // a slow frame must not turn into slow motion
    last = now;
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

    document.body.classList.toggle("notebook-open", notebook.isOpen);
    const tilt = gyro.enabled ? gyro.take() : { heading: 0, pitch: 0 };
    if (playing && !freezes()) {
      // Holding the button down with the mouse captured keeps striking, as in a block game.
      if (controls.striking()) {
        if (!nextStrike) nextStrike = now + STRIKE_REPEAT_MS;
        else if (now >= nextStrike) {
          hammerAt(innerWidth / 2, innerHeight / 2, "locked");
          nextStrike = now + STRIKE_REPEAT_MS;
        }
      } else nextStrike = 0;
      const spying = world.spyglassOn;
      const zoom = controls.zoom();
      if (spying) {
        if (zoom !== 1) spyZoom(zoom); // the wheel and the pinch turn the spyglass's draw tube
      } else world.zoomBy(zoom);
      const look = controls.look(dt);
      const power = world.magnification;
      look.heading += tilt.heading * power; // the device turns the view by as much as it turned, at any zoom
      look.pitch += tilt.pitch * power;
      // Zoomed in, the same drag turns the view less, as with binoculars.
      state.walker.heading = (((state.walker.heading + look.heading / power) % 360) + 360) % 360;
      state.walker.pitch = Math.max(-85, Math.min(85, state.walker.pitch + look.pitch / power));
      let intent = spying ? { forward: 0, right: 0 } : controls.move(); // the student stands still to look through it
      // Sitting: a step stands the student up again.
      if (sitting && (intent.forward !== 0 || intent.right !== 0 || state.flight.on)) sitting = false;
      if (sitting) intent = { forward: 0, right: 0 };
      const flying = state.flight.on;
      const wantsJump = controls.takeJump();
      if (flying) {
        state.flight.height = Math.min(Math.max(state.flight.height + controls.vertical() * CLIMB_SPEED * dt, 0), FLY_CEILING_M);
        jumpZ = 0;
        jumpV = 0;
      } else if (wantsJump && !spying && jumpZ <= 0.01 && jumpV <= 0) {
        // Space on foot: a jump. The same key climbs in flight. Sitting, the student first stands up.
        if (sitting) sitting = false;
        else jumpV = jumpSpeed(settings.jumpHeight);
      }
      const body = state.survival;
      const wantsRun = !flying && !spying && controls.running() && (intent.forward !== 0 || intent.right !== 0);
      // Experiencia Real: running needs breath, and the pack and the fatigue slow every step.
      const run = wantsRun && (!body || canRun(body));
      runningNow = run;
      if (body && wantsRun && !run && now > runWarned) {
        runWarned = now + 4000;
        toast(body.fatigue >= RUN_MAX_FATIGUE ? "Estás agotado: detente un momento para descansar." : "Sin aliento: camina o detente para recuperar la stamina.");
      }
      // In the air the student keeps going, but cannot speed up or turn much: a jump is not a glide.
      const airborne = jumpZ > 0.01 || jumpV > 0;
      const speed = flying ? FLY_SPEED : SCREEN_SPEED * (run ? settings.runSpeed : 1) * (body ? walkFactor(body) : 1) * (state.hazards ? injuryFactor(state.hazards) : 1) * (airborne && !run ? 0.9 : 1);
      // On the ground a step of one block is taken in stride; in the air the feet must be over a block to land on it.
      // The rise is counted from the bed under the walker: a swimmer at the surface of a deep pool is far above it.
      const bed = groundAt(grid, state.walker.x, state.walker.y, bodyZ);
      const moved = step(state.walker, grid, intent.forward, intent.right, dt, state.mode === "campaign", speed, flying ? Number.POSITIVE_INFINITY : Math.max(0, bodyZ - bed) + (airborne ? 0.05 : WALK_STEP_UP), flying ? undefined : bodyZ);
      // Walking into a rise too tall to step over, but low enough to jump: take off by itself, as at a curb.
      if (settings.autoJump && !flying && !airborne && moved.blocked && moved.rise !== undefined && moved.rise < WALK_STEP_UP + settings.jumpHeight && intent.forward > 0.1) {
        jumpV = jumpSpeed(Math.min(settings.jumpHeight, moved.rise - WALK_STEP_UP + 0.6));
      }
      if (!flying) {
        feet = bodyZ;
        const ground = groundHere();
        if (jumpV > 0 || bodyZ > ground + 0.01) {
          // In the air: gravity, the same going up and coming down.
          jumpV -= GRAVITY * dt;
          bodyZ += jumpV * dt;
          fallTop = Math.max(fallTop, bodyZ);
          // Under the roof of a tunnel the head stops short.
          const roof = ceilingAt(grid, state.walker.x, state.walker.y, ground) - EYE_HEIGHT - 0.25;
          if (bodyZ > roof) (bodyZ = Math.max(roof, ground)), (jumpV = Math.min(jumpV, 0));
          if (bodyZ <= ground) {
            // Landing: the knees take the fall, and the view dips for a moment.
            if (jumpV < -3) landDip = Math.min(0.9, -jumpV * 0.045);
            const drop = fallTop - ground;
            // Falling further than a person can jump down: in Experiencia Real it hurts.
            if (drop > 6.5 && state.hazards && state.survival && playing && world.poolAt(state.walker.x, state.walker.y) === undefined) {
              fall(state.hazards, state.survival, Math.min(3, (drop - 5) / 5));
              landDip = 0.9;
              toast(`¡Caíste desde ${(drop / 2.72).toFixed(1).replace(".", ",")} m y te golpeaste!${has(state.hazards, "botiquin") ? " Con el botiquín te curas más rápido." : ""}`);
            }
            bodyZ = ground;
            jumpV = 0;
          }
        } else {
          // On the ground: up a step at once (the eye eases up), and the body rests on it. In water the body
          // rises to the surface at a swimmer's pace instead.
          const swimming = world.poolAt(state.walker.x, state.walker.y) !== undefined;
          bodyZ = swimming && ground - bodyZ > 0.5 ? bodyZ + Math.min(ground - bodyZ, 6 * dt) : ground;
          jumpV = 0;
        }
        if (bodyZ <= ground + 0.01 && jumpV === 0) fallTop = bodyZ;
        jumpZ = Math.max(0, bodyZ - ground);
        feet = bodyZ;
      }
      walking = moved.distance > 0 && !flying;
      if (body && !flying) {
        tickSurvival(body, dt, run && walking, walking, moved.factor > 0 ? 1 / moved.factor : 1, sitting);
        const risk = state.hazards;
        if (risk) {
          const slope = Math.abs(slopeAt(grid, state.walker.x, state.walker.y, state.walker.heading).degrees);
          const shaded = ceilingAt(grid, state.walker.x, state.walker.y, feet) < Number.POSITIVE_INFINITY;
          for (const event of tickHazards(risk, body, dt, { moving: walking, running: run && walking, sitting, slope, shaded, r: Math.random() })) {
            if (event === "fall") {
              landDip = 0.9;
              charge(10);
              toast(`¡Te resbalaste y caíste en la pendiente!${risk.weather === "rain" || risk.weather === "snow" ? " El suelo mojado resbala." : ""} ${has(risk, "casco") ? "El casco te protegió." : "Sin casco, el golpe fue fuerte."}`);
            } else if (event === "heatWarning") toast(has(risk, "gorro") ? "Hace mucho calor: bebe agua y descansa a la sombra (T)." : "El sol te está afectando: sin gorro ni bloqueador. Bebe agua y descansa (T).");
            else if (event === "heatStroke") {
              sitting = true;
              charge(20);
              toast("¡Insolación! Te mareas y tienes que sentarte. Bebe agua y protégete del sol.");
            } else if (event === "cold") toast("Tienes frío: sin cortavientos, el viento y la lluvia te cansan más.");
          }
        }
        if (sitting) charge(dt * 2); // a rest costs field time: two minutes for each second sitting
        if (wadingNow && body.water < 100) {
          drink(body, dt);
          if (!drinkToast) (drinkToast = true), toast("Llenas la cantimplora en el estero y bebes."), gain("drink");
        } else if (!wadingNow) drinkToast = false;
        if (now > hungerWarned && (body.water < LOW || body.food < LOW)) {
          hungerWarned = now + 20000;
          toast(body.water < LOW ? "Tienes sed: busca un estero para llenar la cantimplora." : `Tienes hambre: come una colación (H)${body.snacks ? "" : ", aunque ya no te quedan"}.`);
        }
        // Out of breath: the student hears their own breathing, quicker the worse it is.
        const effort = Math.max((40 - body.stamina) / 40, (body.fatigue - 60) / 40);
        if (effort > 0 && now > nextBreath) {
          sound.breath(effort);
          nextBreath = now + 1300 - effort * 550;
        }
      }
      if (!flying) state.walked += moved.distance;
      // The route, for the teacher's map: a point every 15 m walked, at most 8000 points.
      if (!flying && moved.distance > 0) {
        const route = (state.route ??= []), n = route.length;
        if (n < 16000 && (n < 2 || Math.hypot(state.walker.x - route[n - 2]!, state.walker.y - route[n - 1]!) > 15)) route.push(Math.round(state.walker.x), Math.round(state.walker.y));
      }
      if (moved.minutes > 0) charge(moved.minutes);
      sinceCheck += dt;
      sinceSave += dt;
      if (sinceCheck > 0.25) {
        sinceCheck = 0;
        world.update(state.walker.x, state.walker.y, state.flight.height < 80, state.walker.heading); // high up, the coarse blocks are enough
        if (spying) {
          const text = spyReading();
          if (text !== spyText) spyInfo.querySelector("span.read")!.innerHTML = spyText = text;
        }
        discover(scenario, grid, state.found, state.walker.x, state.walker.y, state.flight.height);
        // Running totals for the field points and badges.
        track("station", state.stations.length);
        track("measurement", state.stations.reduce((n, st) => n + st.measurements.length, 0));
        track("sample", state.samples.length);
        track("km", state.walked / 1000);
        track("outcrop", state.found.visited.size);
        if (state.survival) track("rocks", state.survival.rocks.length);
        checkMissions();
        // The streams are heard from WATER_EARSHOT_M away, louder as the student comes near, loudest wading.
        const water = distanceToWater(grid, state.walker.x, state.walker.y, WATER_EARSHOT_M);
        const above = Math.max(state.flight.height, 0);
        const wading = water === 0 && above < 1;
        wadingNow = wading || (above < 1 && world.floodedAt(state.walker.x, state.walker.y));
        sound.setWater(Math.max(0, 1 - (water + above) / WATER_EARSHOT_M) ** 2, wading, walking);
        // What the crosshair points at: an outcrop close by, or loose weathered rock.
        near = -1;
        looseRock = null;
        let aimed = -1;
        if (state.flight.height < 3) {
          const a = aimAt(grid, state.walker.x, state.walker.y, eye, state.walker.heading, state.walker.pitch);
          if (a) {
            const cell = a.ix + grid.nx * a.iy;
            aimed = grid.outcrop[cell]!;
            const fault = grid.cover[cell] === COVER.faultZone;
            if (aimed < 0 && (fault || grid.cover[cell] === COVER.scree)) looseRock = { x: (a.ix + 0.5) * grid.cell, y: (a.iy + 0.5) * grid.cell, fault };
          }
          // The rock pointed at first, then any outcrop within reach, and loose rock only where neither is.
          near = aimed >= 0 ? aimed : outcropInReach(scenario, grid, state.walker.x, state.walker.y);
          if (near >= 0) looseRock = null;
        }
        // "Ver con lupa" is offered while the student stays by the rock hammered.
        if (hammered && (performance.now() > hammered.until || Math.hypot(state.walker.x - hammered.standX, state.walker.y - hammered.standY) > HAMMER_REACH_M)) dropLupa();
        showSlope();
      }
      if (sinceCheck === 0) {
        world.setStations(state.stations.map((st) => ({
          x: st.easting - origin.easting, y: st.northing - origin.northing,
          colour: state.map.units.find((u) => u.id === st.unit)?.colour ?? null,
        })));
      }
      if (sinceSave > 5) {
        sinceSave = 0;
        persist();
      }
    } else {
      controls.look(dt);
      controls.zoom();
      controls.takeJump(); // a panel or pause swallows the press; it must not make the student jump on closing
      walking = false;
      if (playing && state.survival) tickSurvival(state.survival, dt, false, false); // looking through the lens is a rest
    }
    const canWork = (near >= 0 || looseRock !== null) && playing && !anyOpen() && !world.spyglassOn;
    workButton.hidden = !canWork;
    // The compass button lights up wherever there is a plane to put it on.
    compassButton.classList.toggle("ready", canWork && near >= 0 && measurable(scenario.outcrops[near]!).length > 0);
    const workMode = near >= 0 ? "work" : "look";
    if (canWork && workButton.dataset.mode !== workMode) {
      workButton.dataset.mode = workMode;
      workButton.innerHTML = icon(near >= 0 ? "hammer" : "lens") + `<span>${near >= 0 ? "Trabajar" : "Mirar"}<span class="key"> (Q)</span></span>`;
      workButton.title = workButton.ariaLabel = near >= 0 ? "Trabajar en el afloramiento (Q)" : "Mirar la roca suelta con la lupa (Q)";
    }
    const toastOn = now < toastUntil && playing;
    prompt.hidden = !saveFailed && !toastOn;
    const promptText = saveFailed ? "No se pudo guardar en este navegador. Exporta tu libreta para no perder el trabajo." : toastOn ? toastText : "";
    if (promptText && prompt.textContent !== promptText) prompt.textContent = promptText;
    if (hammered && (anyOpen() || !playing)) lupaButton.hidden = true;
    else if (hammered) lupaButton.hidden = false;

    // Swimming: X held dives, Space held swims up to the surface (to climb out), letting go floats.
    const pool = state.flight.on ? undefined : world.poolAt(state.walker.x, state.walker.y);
    if (pool === undefined) dive = 0;
    else {
      // Water that has just come (a hole dug under water, a pool reached): the body stays where it is.
      if (lastPool === undefined) dive = Math.max(0, pool - FLOAT_M - bodyZ);
      const v = playing ? controls.vertical() : 0;
      // No deeper than the bottom: diving on against it would only store up a long swim back.
      const deepest = Math.max(0, pool - FLOAT_M - groundAt(grid, state.walker.x, state.walker.y, feet));
      dive = Math.max(-FLOAT_M, Math.min(deepest, dive + (v < 0 ? 7 : v > 0 ? -9 : dive < 0 ? 4 : -5) * dt));
    }
    lastPool = pool;
    // The ground under the body: in flight the body rides over it; on foot the physics above moved the feet.
    const ground = groundHere();
    if (state.flight.on || !playing && Math.abs(bodyZ - ground) > 50) bodyZ = fallTop = feet = ground;
    sitDrop += ((sitting ? EYE_HEIGHT * 0.42 : 0) - sitDrop) * Math.min(1, dt * 6);
    const target = (state.flight.on ? ground : bodyZ) + EYE_HEIGHT + state.flight.height - sitDrop;
    flyButton.hidden = state.mode !== "free" || hud.hidden;
    const flight = state.flight.on ? "on" : "off";
    if (flyButton.dataset.state !== flight) {
      flyButton.dataset.state = flight;
      flyButton.classList.toggle("flying", state.flight.on);
      flyButton.innerHTML = icon(state.flight.on ? "land" : "fly");
      flyButton.title = flyButton.ariaLabel = state.flight.on ? "Aterrizar (F)" : "Volar (F)";
    }
    flyPad.hidden = !state.flight.on;
    // The ground is glided over (the blocks are steps); the jump itself is followed exactly, or it feels floaty.
    // Stepping up a block the eye eases up quickly; in the air it follows the body exactly (the jump is added below).
    const inAir = !state.flight.on && (jumpZ > 0.01 || jumpV !== 0);
    if (state.flight.on) eyeGround += (target - eyeGround) * Math.min(1, dt * 9);
    else eyeGround = inAir || target < eyeGround ? target : eyeGround + (target - eyeGround) * Math.min(1, dt * 14);
    landDip *= Math.max(0, 1 - dt * 7);
    showBadges(now);
    if (playing && state.hazards && (weatherIn -= dt) <= 0) changeWeather();
    eye = eyeGround - landDip;
    const under = pool !== undefined && eye < pool;
    if (document.body.classList.contains("underwater") !== under) document.body.classList.toggle("underwater", under);
    world.look(state.walker.x, state.walker.y, eye, state.walker.heading, state.walker.pitch);
    world.inset = panel.isOpen ? $("field-panel").offsetWidth : notebook.isOpen ? $("notebook").offsetWidth : 0;
    world.setHeight(state.flight.height);
    world.runKick(walking && runningNow, dt);
    world.animate(dt, walking);
    if (playing && !document.hidden) world.watchSpeed(dt);
    if (!model.isOpen) world.render(); // the 3D model draws on its own canvas
    if (!hud.hidden && ++minimapFrame % 3 === 0) minimap.draw();

    const levelName = DIFFICULTY_NAMES[difficulty] + (state.survival ? " · Real" : "");
    const clockText = state.mode === "free" ? `Modo libre · ${levelName}<span class="long"> · sin límite de tiempo</span>` : `Día ${state.clock.day}/${rules.field_days} · ${levelName} · ${timeOfDay(state.clock)}<span class="long"> · quedan ${remaining(state.clock, rules)}</span>`;
    showBody();
    if (clockText !== lastClock) $("clock").innerHTML = lastClock = clockText;
    // Without the GPS (left at camp in Experiencia Real) there are no coordinates: only the map and the compass.
    $("coords").textContent = state.hazards && !has(state.hazards, "gps") ? "Sin GPS: ubícate con el mapa y la brújula" : `E ${Math.round(origin.easting + state.walker.x)} · N ${Math.round(origin.northing + state.walker.y)} · ${Math.round(ground)} m`;
    $("compass").textContent = `${String(Math.round(state.walker.heading) % 360).padStart(3, "0")}° ${WINDS[Math.round(state.walker.heading / 45) % 8]}`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // For the end-to-end test and for debugging in the console.
  Object.assign(window, {
    __geomapper: { state, grid, scenario, world, sound, fps: () => fps, heightAt: (x: number, y: number) => heightAt(grid, x, y), dayState: () => dayState(state.clock, rules), save: persist, board, net, panel, section, column, evaluation, drill, model },
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  show("No se pudo cargar el escenario", message);
  console.error(error);
});
