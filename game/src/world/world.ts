// The three.js scene: chunked terrain at two levels of detail, bedding lines, light, sky, sun and clouds.

import * as THREE from "three";
import type { Scenario } from "../format/types";
import type { Avatar } from "../state/avatar";
import { SKIN_TONES, GEAR_COLOURS } from "../state/avatar";
import { type AvatarModel, animateAvatar, buildAvatar, disposeAvatar, fistParts, hammerParts } from "./avatar";
import { COVER, ENVIRONMENT_LOOK, type Grid, SUB, blockIndex, carveKey, cellHash, heightAt, waterLevels } from "./blocks";
import { EYE_HEIGHT } from "../explore/movement";
import { surfaceMaterial } from "./materials";
import { CHUNK, type ChunkMesh, buildChunk, holePlug } from "./mesher";
import { addRockPatterns } from "./rockPattern";
import { Forest, type TreeSpot, leafColour, treeSpots } from "./trees";
import { Spyglass } from "./spyglass";
import { Clouds } from "./clouds";
import { SUN_DIRECTION, Sun } from "./sun";

const SKY = 0x9ec3dd;
/**
 * The figure, built about 1.85 m tall, is drawn big against the blocks, as in a block game: its eyes at
 * EYE_HEIGHT, so that a terrain step comes to about its waist.
 */
const FIGURE_SCALE = EYE_HEIGHT / 1.69;
/** Field of view of the eye, in degrees; zooming narrows it. */
const FOV = 70;
/** Seconds for water to run one block further into a trench. */
const FLOW_S = 0.3;
/** How far the view may zoom out (below 1) and in. */
export const ZOOM_MIN = 0.8, ZOOM_MAX = 5;
export const VIEW_DISTANCE_M = 1400;
/** Chunks whose centre is nearer than this are drawn with fine blocks. */
export const FINE_DISTANCE_M = 330;
const FINE_RELEASE_M = 480;
/** Through the spyglass: how far the student sees, and how many far chunks may be drawn with fine blocks. */
const SPYGLASS_DISTANCE_M = 3200;
const SPYGLASS_FINE_CHUNKS = 20;
/** Powers of the spyglass, × the naked eye. */
export const SPYGLASS_MIN = 4, SPYGLASS_MAX = 20, SPYGLASS_DEFAULT = 8;

interface Chunk {
  cx: number;
  cy: number;
  /** Centre in model metres. */
  x: number;
  y: number;
  coarse: THREE.Mesh | null;
  fine: THREE.Mesh | null;
  fineRequested: boolean;
  /** The request number of the last mesh built at once on the main thread: older meshes from the worker are stale. */
  syncSeq?: number;
}

type Request = { cx: number; cy: number; sub: number; seq?: number };

export class World {
  readonly scene = new THREE.Scene();
  // The near plane stays very close to the eye: walking right up to a block must not let the camera look through it.
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.08, VIEW_DISTANCE_M * 1.2);
  readonly renderer: THREE.WebGLRenderer;
  private readonly material = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly chunks = new Map<string, Chunk>();
  private grid!: Grid;
  private worker: Worker | null = null;
  private pending = 0;
  private whenIdle: (() => void) | null = null;
  chunksLoaded = 0;
  /**
   * The student's arm and hammer, held in front of the camera as in a block game. They live in a scene of their
   * own, drawn after the terrain over a cleared depth buffer: never sunk into the ground, and still shaded properly.
   */
  private readonly hand = new THREE.Group();
  private readonly handScene = new THREE.Scene();
  private readonly handCamera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 10);
  /** The rock patterns on the block faces; switched off on devices too slow for them (see `watchSpeed`). */
  private patterns: { enabled: boolean; time: number } = { enabled: true, time: 0 };
  private slowTime = 0;
  private fastTime = 0;
  /** Zoom of the view, from a pinch or the mouse wheel: 1 is the normal eye. */
  zoom = 1;
  private swingTime = -1;
  /** The hammer in the first-person hand, turning on its shaft; and the end of it that is ahead now. */
  private readonly tool = new THREE.Group();
  private side: "picota" | "martillo" = "picota";
  private toolAngle = -Math.PI / 2 + 0.5;
  /** The hammer in the figure's hand, in third person. */
  private figureTool: THREE.Object3D | null = null;
  private walkPhase = 0;
  private readonly flying: { mesh: THREE.Mesh; velocity: THREE.Vector3; life: number }[] = [];
  private readonly chipGeometry = new THREE.BoxGeometry(0.07, 0.07, 0.07);
  /** Dust kicked up by the boots, and the golden motes that drift in the Andean light. */
  private readonly dustGeometry = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  private readonly dust: { mesh: THREE.Mesh; velocity: THREE.Vector3; life: number; max: number }[] = [];
  private dustClock = 0;
  /** The sky: deep blue overhead, fading to the haze of the horizon with a warm band of Andean light. */
  private readonly skyUniforms = { horizon: { value: new THREE.Color(SKY) }, zenith: { value: new THREE.Color(0x3d78c2) }, glow: { value: new THREE.Color(0xffc99a) } };
  private readonly skyDome = (() => {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: "varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `uniform vec3 horizon; uniform vec3 zenith; uniform vec3 glow; varying vec3 vDir;
          void main() {
            float h = normalize(vDir).y;
            vec3 col = mix(horizon, zenith, smoothstep(0.02, 0.6, h));
            col = mix(col, glow, exp(-abs(h) * 12.0) * 0.45);
            if (h < 0.0) col = horizon;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }`,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false,
      }),
    );
    dome.renderOrder = -1000;
    dome.frustumCulled = false;
    return dome;
  })();
  private readonly skyLight = new THREE.HemisphereLight(0xdfeaff, 0x9a7458, 1.15);
  private readonly sunLight = new THREE.DirectionalLight(0xffe6c2, 1.6);
  /** The weather shown: how grey the sky, how dim the sun, how close the haze, and what falls from the sky. */
  private weather = { grey: 0, sun: 1, haze: 1, kind: "clear" };
  private weatherNow = { grey: 0, sun: 1, haze: 1 };
  private rain: THREE.LineSegments | null = null;
  private snow: THREE.Points | null = null;
  /** Birds gliding in wide circles over the student: a pair of wings each, flapping now and then. */
  private readonly birds: { group: THREE.Group; left: THREE.Mesh; right: THREE.Mesh; angle: number; radius: number; height: number; speed: number; phase: number; soar?: boolean }[] = [];
  /** Lizards on the ground near the student: they bask, and dart off when the student comes close. */
  private readonly lizards: { group: THREE.Group; x: number; y: number; heading: number; flee: number }[] = [];
  private birdCentre = new THREE.Vector3();
  /**
   * What is left of a broken tree: leaves that flutter down and fade, and pieces of trunk and branches that fall
   * onto the ground and lie there a while. A piece lying on a block that is broken later falls again.
   */
  private readonly debris: { mesh: THREE.Mesh; velocity: THREE.Vector3; spin: THREE.Vector3; life: number; max: number; leaf: boolean; resting: boolean; half: number }[] = [];
  private readonly leafGeometry = new THREE.BoxGeometry(1, 0.2, 1);
  private readonly woodGeometry = new THREE.BoxGeometry(1, 1, 1);
  private motes: THREE.Points | null = null;
  private motePhase = new Float32Array(0);
  /** Width in pixels of a panel covering the right of the view; the arm moves left to stay visible. */
  inset = 0;
  /** How far the student sees; it grows when flying. */
  private viewDistance = VIEW_DISTANCE_M;
  /** The player's choice of how far to draw (Configuración), over VIEW_DISTANCE_M. */
  viewScale = 1;
  /** The figure seen from behind in third person, scaled to the block world (eyes at EYE_HEIGHT). */
  private figure: AvatarModel | null = null;
  private avatar: Avatar | null = null;
  /** A flag at each station, in the colour of the unit assigned there. */
  private readonly flags = new THREE.Group();
  private flagKey = "";
  /** Third person: the camera stands behind the student, who is drawn. */
  thirdPerson = false;
  /** Height over the ground; above a few metres the figure flies like a superhero. */
  private flightHeight = 0;
  /** The spyglass held to the eye: its power (×), or 0 when it is put away. See spyglass.ts. */
  private spyglassPower = 0;
  private spyglass: Spyglass | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.patterns = addRockPatterns(this.material);
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, VIEW_DISTANCE_M * 0.45, VIEW_DISTANCE_M);
    this.scene.add(this.skyLight, this.skyDome);
    this.skyDome.onBeforeRender = (_r, _s, camera) => {
      this.skyDome.position.copy(camera.position);
      this.skyDome.scale.setScalar((camera as THREE.PerspectiveCamera).far * 0.9);
    };
    const sun = this.sunLight;
    sun.position.copy(SUN_DIRECTION); // from the north, as the sun shines in Chile
    this.scene.add(sun);
    this.scene.add(this.sun.group);
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera); // so that what the camera holds is drawn
    this.handScene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a5c, 1.25));
    const handSun = new THREE.DirectionalLight(0xfff2d6, 1.7);
    handSun.position.set(-0.8, 1, 0.9); // over the left shoulder
    this.handScene.add(handSun, this.hand);
    this.buildHand();
    this.resize();
  }

  /** The trees of a forest, and the few of temperate land (see trees.ts). */
  private forest: Forest | null = null;
  /** Clouds drifting slowly over the area (see clouds.ts). */
  private clouds: Clouds | null = null;
  /** The sun in the sky, where the light comes from (see sun.ts). */
  private readonly sun = new Sun();

  private plantTrees(grid: Grid): void {
    const spots = treeSpots(grid);
    if (!spots.length) return;
    this.forest = new Forest(spots, grid);
    this.scene.add(this.forest.group);
  }

  /** Puts a flag at each station: x, y in model metres, colour of its unit (white while unassigned). */
  setStations(stations: { x: number; y: number; colour: string | null }[]): void {
    const key = stations.map((s) => `${s.x},${s.y},${s.colour}`).join(";");
    if (key === this.flagKey || !this.grid) return;
    this.flagKey = key;
    this.flags.traverse((o) => o instanceof THREE.Mesh && (o.geometry.dispose(), (o.material as THREE.Material).dispose()));
    this.flags.clear();
    if (!this.flags.parent) this.scene.add(this.flags);
    for (const s of stations) {
      const ground = heightAt(this.grid, s.x, s.y);
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.25, 4.2, 0.25), new THREE.MeshLambertMaterial({ color: 0x7a5a3a }));
      pole.position.set(s.x, ground + 2.1, -s.y);
      const flag = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 0.1), new THREE.MeshLambertMaterial({ color: s.colour ?? "#f4f1e8" }));
      flag.position.set(s.x + 0.9, ground + 3.6, -s.y);
      this.flags.add(pole, flag);
    }
  }

  /** Dresses the hand in first person and the figure in third person. */
  setAvatar(a: Avatar): void {
    this.avatar = a;
    this.hand.traverse((o) => o instanceof THREE.Mesh && (o.geometry.dispose(), (o.material as THREE.Material).dispose()));
    this.hand.clear();
    this.buildHand();
    if (this.figure) {
      this.scene.remove(this.figure.group);
      disposeAvatar(this.figure);
    }
    this.figure = buildAvatar(a);
    this.figureTool = this.figure.tool;
    this.toolSide = this.side;
    this.figure.group.scale.setScalar(FIGURE_SCALE);
    this.figure.group.visible = this.thirdPerson;
    this.scene.add(this.figure.group);
  }

  /**
   * The right forearm coming in from the lower right corner, the fist closed on the grip and the geological
   * hammer upright in it, its head pointing ahead: the pick (picota) or the flat striking face (martillo) towards
   * what the student is about to strike. Blocky, as the rest of the world, but in proportion: a sleeve rolled to
   * the elbow, a forearm that narrows to the wrist, and a hand with knuckles and a thumb over the grip.
   */
  private buildHand(): void {
    const a = this.avatar;
    const skin = a ? SKIN_TONES[a.skin]! : "#c9956b";
    const sleeveColour = a ? (a.vest ? GEAR_COLOURS[a.vestColour]! : a.shirtColour) : "#3d6b8f";
    const shade = new THREE.Color(skin).multiplyScalar(0.9);
    const add = (parent: THREE.Object3D, w: number, h: number, d: number, colour: THREE.ColorRepresentation, x: number, y: number, z: number, kind: "skin" | "cloth" | "canvas" = "skin") => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), surfaceMaterial(kind, colour, kind === "skin" ? 1 : Math.max(w, d) * 7, kind === "skin" ? 1 : h * 7));
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    // The fist, around a grip that runs along Y through the origin. Seen from behind: the back of the hand to the
    // right, the fingers wrapped round the front and the left of the grip, the thumb closed over the top, and the
    // wrist leaving towards the student.
    const fist = new THREE.Group();
    fist.scale.setScalar(1.4);
    this.hand.add(fist);
    const knuckle = new THREE.Color(skin).multiplyScalar(1.05), deep = new THREE.Color(skin).multiplyScalar(0.8);
    add(fist, 0.034, 0.104, 0.092, skin, 0.036, -0.004, 0.022); // back of the hand
    add(fist, 0.05, 0.096, 0.05, shade, 0.012, -0.006, 0.045); // palm, behind the grip
    for (let i = 0; i < 4; i++) {
      const y = 0.034 - i * 0.025, tone = i % 2 ? shade : skin;
      add(fist, 0.068, 0.022, 0.026, tone, 0.004, y, -0.03); // finger, across the front of the grip
      add(fist, 0.02, 0.023, 0.026, knuckle, 0.046, y, -0.026); // knuckle
      add(fist, 0.024, 0.022, 0.05, i % 2 ? deep : shade, -0.03, y, -0.004); // fingertip, folded back on the left
    }
    const thumb = add(fist, 0.026, 0.024, 0.07, shade, -0.008, 0.056, -0.006); // thumb over the top
    thumb.rotation.y = -0.45;
    add(fist, 0.03, 0.022, 0.032, knuckle, 0.03, 0.052, 0.04); // the base of the thumb

    // The forearm runs back from the wrist, out of view at the lower right corner.
    const forearm = new THREE.Group();
    forearm.position.set(0.025 * 1.4, -0.006, 0.07 * 1.4);
    forearm.rotation.set(0.72, 0.36, 0);
    this.hand.add(forearm);
    add(forearm, 0.096, 0.084, 0.07, shade, 0, 0, 0.02); // wrist, a little narrower
    add(forearm, 0.11, 0.094, 0.2, skin, 0, 0.002, 0.15); // forearm
    add(forearm, 0.128, 0.112, 0.06, new THREE.Color(sleeveColour).multiplyScalar(0.78), 0, 0.004, 0.27, "canvas"); // rolled cuff
    add(forearm, 0.134, 0.118, 0.34, sleeveColour, 0, 0.006, 0.45, "cloth"); // sleeve, up to the elbow and beyond

    // The hammer turns on its own axis to show the pick or the face ahead (see toolSide).
    this.tool.clear();
    this.tool.position.set(0, 0.09, 0); // held near the end of the grip, as for a full swing
    hammerParts(this.tool, a?.hammer ?? "punta", 1.3);
    this.hand.add(this.tool);
    this.tool.rotation.y = this.toolAngle;
    this.hand.scale.setScalar(1);
  }

  /** Which end of the hammer is ahead: the pick for soft rock and soil, the flat face for hard rock. */
  get toolSide(): "picota" | "martillo" {
    return this.side;
  }

  set toolSide(side: "picota" | "martillo") {
    this.side = side;
    if (this.figureTool) this.figureTool.rotation.y = side === "picota" ? -Math.PI / 2 : Math.PI / 2;
  }

  /** Sideways position, at `depth` in front of the camera, that puts the arm in the right part of what is visible. */
  private handX(depth: number): number {
    const width = this.renderer.domElement.clientWidth || window.innerWidth;
    const right = 1 - (2 * Math.min(this.inset, width * 0.8)) / width; // visible part, in screen units from -1 to 1
    const ndc = -1 + (right + 1) * 0.76;
    return ndc * Math.tan(((FOV / 2) * Math.PI) / 180) * this.camera.aspect * depth;
  }

  /** From the air the student sees further: fog and the far plane move out with the height over the ground. */
  setHeight(height: number): void {
    this.flightHeight = height;
    // Through the spyglass the far hills come out of the haze: the whole area is in view.
    const near = VIEW_DISTANCE_M * this.viewScale + height * 8;
    const distance = this.spyglassPower > 0 ? Math.max(SPYGLASS_DISTANCE_M, near) : near;
    if (Math.abs(distance - this.viewDistance) < 20) return;
    this.viewDistance = distance;
    const look = ENVIRONMENT_LOOK[this.grid?.environment ?? "temperate"];
    const fog = this.scene.fog as THREE.Fog;
    const clear = this.spyglassPower > 0 ? 1.6 : 1; // the lens sees through more of the haze
    fog.near = distance * look.fogNear * clear;
    fog.far = distance * look.fogFar * clear;
    this.camera.far = Math.max(distance * 1.2, fog.far * 1.1);
    this.camera.updateProjectionMatrix();
  }

  /** Starts one swing of the hammer: a click is one blow, not a burst of them. */
  swing(): void {
    this.swingTime = 0;
  }

  /**
   * The ray under screen point x, y (client pixels), in model coordinates: origin at the camera, unit direction,
   * x east, y north, z up.
   */
  screenRay(x: number, y: number): { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number } {
    const box = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((x - box.left) / box.width) * 2 - 1, -((y - box.top) / box.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    return { ox: o.x, oy: -o.z, oz: o.y, dx: d.x, dy: -d.z, dz: d.y };
  }

  /** Golden sparks around the student, for a badge or a new rank. */
  sparkle(): void {
    const colours = ["#ffd45e", "#fff2b0", "#f0a43a", "#ffffff"];
    for (let i = 0; i < 40; i++) {
      const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(colours[i % colours.length]!), transparent: true, opacity: 1, depthWrite: false });
      const mesh = new THREE.Mesh(this.chipGeometry, material);
      const a = Math.random() * Math.PI * 2, r = 1.5 + Math.random() * 2.5;
      mesh.position.copy(this.camera.localToWorld(new THREE.Vector3(Math.cos(a) * r, -1.5 + Math.random() * 2, -4 + Math.sin(a) * r)));
      mesh.scale.setScalar(1.2 + Math.random() * 1.5);
      this.scene.add(mesh);
      this.debris.push({ mesh, velocity: new THREE.Vector3((Math.random() - 0.5) * 1.5, 2 + Math.random() * 2.5, (Math.random() - 0.5) * 1.5), spin: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6), life: 0, max: 1.4 + Math.random() * 0.8, leaf: true, resting: false, half: 0.05 });
    }
  }

  /** Rock chips flying from in front of the student, or from model point `at`, in the colour of the rock. */
  chips(colour: string, at?: { x: number; y: number; z: number }): void {
    const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(colour) });
    const from = at
      ? new THREE.Vector3(at.x, at.z + 0.4, -at.y)
      : this.thirdPerson && this.figure
      ? this.figure.group.localToWorld(new THREE.Vector3(0.25, 0.6, -0.9)) // in front of the figure, where the hammer strikes
      : this.camera.localToWorld(new THREE.Vector3(this.handX(1.5) - 0.25, -0.45, -1.5));
    for (let i = 0; i < 18; i++) {
      const mesh = new THREE.Mesh(this.chipGeometry, material);
      mesh.position.copy(from);
      mesh.scale.setScalar(0.45 + Math.random() * 1.15);
      const velocity = this.camera.localToWorld(new THREE.Vector3((Math.random() - 0.5) * 2.4, 1.2 + Math.random() * 2.2, 0.6 + Math.random())).sub(this.camera.position);
      this.scene.add(mesh);
      // The blow lands about a fifth of a second in.
      this.flying.push({ mesh, velocity, life: -0.18 });
    }
    this.puff(from, colour, 5, 1.1);
  }

  /**
   * A little cloud of dust, rock flour and trodden soil: points that rise, grow and fade. Used by the hammer
   * and by the boots on the trail.
   */
  private puff(from: THREE.Vector3, colour: string, count: number, spread: number): void {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshLambertMaterial({
        color: new THREE.Color(colour).multiplyScalar(0.78 + Math.random() * 0.22),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.dustGeometry, material);
      mesh.position.copy(from).add(new THREE.Vector3((Math.random() - 0.5) * spread, Math.random() * spread * 0.6, (Math.random() - 0.5) * spread));
      mesh.scale.setScalar(0.45 + Math.random() * 0.9);
      const velocity = new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.35 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8);
      this.scene.add(mesh);
      this.dust.push({ mesh, velocity, life: 0, max: 0.55 + Math.random() * 0.45 });
    }
  }

  /** A tree whose ground was broken: a burst of leaves from the crown, and its trunk and branches falling. */
  private fellTree(s: TreeSpot): void {
    const h = s.height, crown = Math.max(1.5, h * 0.18);
    const leaf = leafColour(s);
    const leaves = Math.round(Math.min(70, 18 + h * 1.4));
    for (let i = 0; i < leaves; i++) {
      const material = new THREE.MeshLambertMaterial({ color: leaf.clone().multiplyScalar(0.8 + Math.random() * 0.4), transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(this.leafGeometry, material);
      const a = Math.random() * Math.PI * 2, r = Math.random() * crown;
      mesh.position.set(s.x + Math.cos(a) * r, s.z + h * (0.55 + Math.random() * 0.45), -s.y + Math.sin(a) * r);
      mesh.scale.setScalar(0.4 + Math.random() * 0.45);
      this.scene.add(mesh);
      this.debris.push({ mesh, velocity: new THREE.Vector3(Math.cos(a) * 1.5, 0.5 + Math.random() * 1.5, Math.sin(a) * 1.5), spin: new THREE.Vector3(Math.random() * 4, Math.random() * 4, Math.random() * 4), life: 0, max: 2.5 + Math.random() * 2, leaf: true, resting: false, half: 0.05 });
    }
    const bark = new THREE.MeshLambertMaterial({ color: 0x4a3828 });
    const pieces = Math.round(Math.min(9, 3 + h / 6));
    for (let i = 0; i < pieces; i++) {
      const trunk = i < 2; // the two first are lengths of trunk; the rest, branches
      const thick = trunk ? Math.max(0.35, h * 0.035) : Math.max(0.18, h * 0.015), long = trunk ? h * 0.22 : h * (0.08 + Math.random() * 0.08);
      const mesh = new THREE.Mesh(this.woodGeometry, bark);
      mesh.scale.set(thick, long, thick);
      mesh.position.set(s.x + (Math.random() - 0.5) * 1.2, s.z + h * (trunk ? 0.15 + i * 0.25 : 0.4 + Math.random() * 0.5), -s.y + (Math.random() - 0.5) * 1.2);
      mesh.rotation.set(Math.random() * 0.4, Math.random() * Math.PI, Math.random() * 0.4);
      this.scene.add(mesh);
      const a = Math.random() * Math.PI * 2;
      this.debris.push({ mesh, velocity: new THREE.Vector3(Math.cos(a) * 2, 1 + Math.random() * 2, Math.sin(a) * 2), spin: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3), life: 0, max: 40 + Math.random() * 20, leaf: false, resting: false, half: thick / 2 });
    }
    const dustAt = new THREE.Vector3(s.x, s.z + 0.5, -s.y);
    this.puff(dustAt, `#${leaf.getHexString()}`, 8, 2.5);
  }

  /**
   * Weak ground undercut: the column over the broken block slumps one step. Lumps of it tumble out of the
   * hole towards the student and a cloud of dust rises from the hole and from the top.
   */
  collapse(x: number, y: number, holeZ: number, top: number, colour: string, toward: { x: number; y: number }): void {
    const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(colour) });
    const out = Math.atan2(-(toward.y - y), toward.x - x); // three.js angle of the way out, towards the student
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(this.chipGeometry, material);
      const size = 3 + Math.random() * 5;
      mesh.scale.setScalar(size);
      mesh.position.set(x + (Math.random() - 0.5) * 3, holeZ + 0.6 + Math.random() * 1.8, -y + (Math.random() - 0.5) * 3);
      this.scene.add(mesh);
      const a = out + (Math.random() - 0.5) * 1.6, v = 1.5 + Math.random() * 3;
      this.debris.push({ mesh, velocity: new THREE.Vector3(Math.cos(a) * v, Math.random() * 2, Math.sin(a) * v), spin: new THREE.Vector3(Math.random() * 3, Math.random() * 3, Math.random() * 3), life: 0, max: 6 + Math.random() * 4, leaf: false, resting: false, half: size * 0.035 });
    }
    this.puff(new THREE.Vector3(x, holeZ + 1.2, -y), colour, 14, 3.5);
    if (top - holeZ > 3) this.puff(new THREE.Vector3(x, top + 0.3, -y), colour, 8, 4);
  }

  /** Moves the leaves and the wood of broken trees; wood comes to rest on the ground, and falls if it gives way. */
  private animateDebris(dt: number): void {
    const grid = this.grid;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]!;
      d.life += dt;
      const ground = grid ? heightAt(grid, d.mesh.position.x, -d.mesh.position.z) : -Infinity;
      if (d.resting && d.mesh.position.y - d.half > ground + 0.3) d.resting = false; // the block under it was broken
      if (!d.resting) {
        if (d.leaf) {
          // Leaves drift: little gravity, a lot of air, a sideways flutter.
          d.velocity.y = Math.max(d.velocity.y - 3 * dt, -2.2);
          d.velocity.x *= 1 - dt * 0.8;
          d.velocity.z *= 1 - dt * 0.8;
          d.mesh.position.x += Math.sin(d.life * 5 + i) * dt * 0.8;
        } else d.velocity.y -= 9.8 * dt;
        d.mesh.position.addScaledVector(d.velocity, dt);
        d.mesh.rotation.x += d.spin.x * dt;
        d.mesh.rotation.y += d.spin.y * dt;
        d.mesh.rotation.z += d.spin.z * dt;
        if (d.mesh.position.y - d.half <= ground) {
          // On the ground: wood lies down along it; a leaf just stops.
          d.mesh.position.y = ground + d.half;
          d.velocity.set(0, 0, 0);
          d.resting = true;
          if (!d.leaf) d.mesh.rotation.set(Math.PI / 2, d.mesh.rotation.y, 0);
        }
      }
      if (d.leaf) (d.mesh.material as THREE.MeshLambertMaterial).opacity = Math.min(1, (d.max - d.life) / 0.8);
      else if (d.max - d.life < 2) d.mesh.scale.multiplyScalar(1 - dt * 1.5); // wood shrinks away at the end
      if (d.life >= d.max) {
        this.scene.remove(d.mesh);
        if (d.leaf) (d.mesh.material as THREE.Material).dispose();
        this.debris.splice(i, 1);
      }
    }
  }

  /** Golden motes drifting in the sun, in a box that follows the camera. */
  private buildMotes(): void {
    const count = 150;
    const positions = new Float32Array(count * 3);
    this.motePhase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 48;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 24;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 48;
      this.motePhase[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: 0xffe6ac,
      size: 0.17,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.motes = new THREE.Points(geometry, material);
    this.motes.frustumCulled = false;
    this.scene.add(this.motes);
  }

  private buildBirds(): void {
    const wing = new THREE.BoxGeometry(2.2, 0.06, 0.7);
    wing.translate(1.1, 0, 0);
    const body = new THREE.BoxGeometry(0.35, 0.3, 1.2);
    const material = new THREE.MeshLambertMaterial({ color: 0x24211d });
    // Two condors: black, with the white collar and the white band of the wings; they soar and never flap.
    const white = new THREE.MeshLambertMaterial({ color: 0xf2efe6 });
    const band = new THREE.BoxGeometry(1.4, 0.07, 0.3);
    band.translate(1.2, 0, 0.2);
    for (let i = 0; i < 2; i++) {
      const group = new THREE.Group();
      const left = new THREE.Mesh(wing, material), right = new THREE.Mesh(wing, material);
      left.add(new THREE.Mesh(band, white));
      right.add(new THREE.Mesh(band, white));
      right.rotation.y = Math.PI;
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.35, 0.25), white);
      collar.position.set(0, 0, -0.55);
      group.add(new THREE.Mesh(body, material), collar, left, right);
      group.scale.setScalar(3.2 + Math.random() * 0.6);
      this.scene.add(group);
      this.birds.push({ group, left, right, angle: Math.random() * Math.PI * 2, radius: 140 + Math.random() * 120, height: 150 + Math.random() * 80, speed: (0.03 + Math.random() * 0.02) * (i ? -1 : 1), phase: Math.random() * 10, soar: true });
    }
    for (let i = 0; i < 4; i++) {
      const group = new THREE.Group();
      const left = new THREE.Mesh(wing, material), right = new THREE.Mesh(wing, material);
      right.rotation.y = Math.PI;
      group.add(new THREE.Mesh(body, material), left, right);
      group.scale.setScalar(0.8 + Math.random() * 0.5);
      this.scene.add(group);
      this.birds.push({ group, left, right, angle: Math.random() * Math.PI * 2, radius: 60 + Math.random() * 120, height: 70 + Math.random() * 90, speed: (0.06 + Math.random() * 0.08) * (Math.random() < 0.5 ? -1 : 1), phase: Math.random() * 10 });
    }
  }

  private buildLizards(): void {
    const skin = new THREE.MeshLambertMaterial({ color: 0x6f6a48 });
    const back = new THREE.MeshLambertMaterial({ color: 0x4d5a3a });
    for (let i = 0; i < 5; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.55), back);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.18), skin);
      head.position.z = -0.35;
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.6), skin);
      tail.position.z = 0.55;
      for (const [x, z] of [[-0.15, -0.15], [0.15, -0.15], [-0.15, 0.18], [0.15, 0.18]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.05), skin);
        leg.position.set(x!, -0.03, z!);
        group.add(leg);
      }
      group.add(body, head, tail);
      group.scale.setScalar(1.6); // drawn big, like everything else next to the 2.7x figure
      group.visible = false;
      this.scene.add(group);
      this.lizards.push({ group, x: 0, y: 0, heading: 0, flee: -1 });
    }
  }

  private animateLizards(dt: number): void {
    const grid = this.grid;
    if (!grid || !this.lizards.length) return;
    const cx = this.camera.position.x, cy = -this.camera.position.z;
    for (const l of this.lizards) {
      const d = Math.hypot(l.x - cx, l.y - cy);
      if (!l.group.visible || d > 70) {
        // A new lizard somewhere ahead, basking on dry ground (not in water).
        const a = Math.random() * Math.PI * 2, r = 18 + Math.random() * 30;
        l.x = cx + Math.cos(a) * r;
        l.y = cy + Math.sin(a) * r;
        const ix = Math.floor(l.x / grid.cell), iy = Math.floor(l.y / grid.cell);
        if (ix < 0 || iy < 0 || ix >= grid.nx || iy >= grid.ny || grid.river?.[ix + grid.nx * iy] || grid.cover[ix + grid.nx * iy] === COVER.vegetation) {
          l.group.visible = false;
          continue;
        }
        l.heading = Math.random() * Math.PI * 2;
        l.flee = -1;
        l.group.visible = true;
      }
      if (l.flee < 0 && d < 7) {
        l.flee = 1.2; // off it goes, away from the student
        l.heading = Math.atan2(l.x - cx, l.y - cy);
      }
      if (l.flee > 0) {
        l.flee -= dt;
        l.x += Math.sin(l.heading) * 9 * dt;
        l.y += Math.cos(l.heading) * 9 * dt;
        if (l.flee <= 0) l.group.visible = false; // gone under a stone
      }
      l.group.position.set(l.x, heightAt(grid, l.x, l.y) + 0.12, -l.y);
      l.group.rotation.y = -l.heading;
    }
  }

  private animateBirds(dt: number): void {
    // The circles drift after the student, slowly, so the birds are not tied to the camera.
    this.birdCentre.lerp(this.camera.position, Math.min(1, dt * 0.05));
    for (const b of this.birds) {
      b.angle += b.speed * dt;
      b.phase += dt;
      const x = this.birdCentre.x + Math.cos(b.angle) * b.radius, z = this.birdCentre.z + Math.sin(b.angle) * b.radius;
      const y = Math.max(this.birdCentre.y, this.camera.position.y) + b.height + Math.sin(b.phase * 0.3) * 6;
      b.group.position.set(x, y, z);
      // Facing along the circle, banked into the turn.
      b.group.rotation.set(0, -b.angle - (b.speed > 0 ? 0 : Math.PI), b.speed > 0 ? -0.25 : 0.25);
      // Flap for a while, then glide.
      const flapping = !b.soar && Math.sin(b.phase * 0.5) > 0.3;
      const flap = flapping ? Math.sin(b.phase * 9) * 0.55 : 0.08;
      b.left.rotation.z = flap;
      b.right.rotation.z = -flap;
    }
  }

  /** Drops of water kicked up by the boots in a stream. */
  private splash(x: number, y: number, z: number): void {
    const material = new THREE.MeshBasicMaterial({ color: 0xd8ecf5, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 7; i++) {
      const mesh = new THREE.Mesh(this.chipGeometry, material);
      mesh.position.set(x + (Math.random() - 0.5) * 0.6, y + 0.1, z + (Math.random() - 0.5) * 0.6);
      mesh.scale.setScalar(0.6 + Math.random() * 0.8);
      this.scene.add(mesh);
      this.flying.push({ mesh, velocity: new THREE.Vector3((Math.random() - 0.5) * 2, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 2), life: 0.001 });
    }
  }

  /** Changes the weather shown: the light and the sky ease over to it, and rain or snow begin to fall. */
  setWeather(kind: "clear" | "hot" | "cloudy" | "wind" | "rain" | "snow"): void {
    const looks = { clear: [0, 1, 1], hot: [0, 1.15, 0.9], cloudy: [0.5, 0.65, 0.8], wind: [0.15, 0.95, 0.85], rain: [0.75, 0.5, 0.5], snow: [0.6, 0.7, 0.45] } as const;
    const [grey, sun, haze] = looks[kind];
    this.weather = { grey, sun, haze, kind };
  }

  private animateWeather(dt: number): void {
    const k = Math.min(1, dt * 0.4), now = this.weatherNow, want = this.weather;
    now.grey += (want.grey - now.grey) * k;
    now.sun += (want.sun - now.sun) * k;
    now.haze += (want.haze - now.haze) * k;
    const look = ENVIRONMENT_LOOK[this.grid?.environment ?? "temperate"];
    const sky = new THREE.Color(look.sky).lerp(new THREE.Color(0x8d949b), now.grey);
    (this.scene.background as THREE.Color).copy(sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(sky);
    this.skyUniforms.horizon.value.copy(sky);
    this.skyUniforms.zenith.value.copy(sky).lerp(new THREE.Color(0x2f6fc0), 0.75 * (1 - now.grey));
    this.skyUniforms.glow.value.set(0xffc99a).lerp(sky, 1 - 0.8 * Math.min(1, now.sun));
    const clear = this.spyglassPower > 0 ? 1.6 : 1;
    fog.near = this.viewDistance * look.fogNear * clear * now.haze;
    fog.far = this.viewDistance * look.fogFar * clear * Math.max(0.6, now.haze);
    this.sunLight.intensity = 1.6 * now.sun;
    this.skyLight.intensity = 1.15 * (0.8 + 0.2 * now.sun);
    // Rain: short streaks falling fast around the camera. Snow: flakes drifting down.
    const raining = want.kind === "rain", snowing = want.kind === "snow";
    if (raining && !this.rain) this.rain = this.precipitation(true) as THREE.LineSegments;
    if (snowing && !this.snow) this.snow = this.precipitation(false) as THREE.Points;
    for (const [field, on, speed] of [[this.rain, raining, 38], [this.snow, snowing, 3.2]] as const) {
      if (!field) continue;
      const material = field.material as THREE.Material & { opacity: number };
      material.opacity += ((on ? (speed > 10 ? 0.45 : 0.9) : 0) - material.opacity) * k * 2;
      field.visible = material.opacity > 0.02;
      if (!field.visible) continue;
      field.position.set(this.camera.position.x, this.camera.position.y, this.camera.position.z);
      const p = field.geometry.getAttribute("position") as THREE.BufferAttribute;
      const step = speed > 10 ? 2 : 1;
      for (let i = 0; i < p.count; i += step) {
        let y = p.getY(i) - speed * dt;
        let x = p.getX(i) + (speed > 10 ? 0 : Math.sin((y + i) * 0.3) * dt * 0.8);
        if (y < -25) {
          y += 50;
          x = (Math.random() - 0.5) * 70;
          const z = (Math.random() - 0.5) * 70;
          p.setZ(i, z);
          if (step === 2) (p.setX(i + 1, x + 0.15), p.setZ(i + 1, z));
        }
        p.setX(i, x);
        p.setY(i, y);
        if (step === 2) p.setY(i + 1, y + 1.4);
      }
      p.needsUpdate = true;
    }
  }

  private precipitation(rain: boolean): THREE.Object3D {
    const count = rain ? 1400 : 1600;
    const positions = new Float32Array(count * 3 * (rain ? 2 : 1));
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * 70, y = (Math.random() - 0.5) * 50, z = (Math.random() - 0.5) * 70;
      if (rain) positions.set([x, y, z, x + 0.15, y + 1.4, z], i * 6);
      else positions.set([x, y, z], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const object = rain
      ? new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xc9d6e0, transparent: true, opacity: 0, depthWrite: false }))
      : new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, transparent: true, opacity: 0, depthWrite: false }));
    object.frustumCulled = false;
    this.scene.add(object);
    return object;
  }

  /** Dust from the boots, in the colour of the ground at the student's feet. */
  private footstepDust(): void {
    const grid = this.grid;
    if (!grid) return;
    const p = this.figure?.group.position ?? this.camera.position;
    const x = p.x + (Math.random() - 0.5) * 0.7, z = p.z + (Math.random() - 0.5) * 0.7;
    const ix = Math.min(Math.max(Math.floor(x / grid.cell), 0), grid.nx - 1);
    const iy = Math.min(Math.max(Math.floor(-z / grid.cell), 0), grid.ny - 1);
    const cover = grid.cover[ix + grid.nx * iy]!;
    const colour = `#${(grid.coverColours[cover] ?? grid.dirtColour).toString(16).padStart(6, "0")}`;
    const y = heightAt(grid, x, -z);
    // In a stream the boots splash instead.
    if (grid.river?.[ix + grid.nx * iy] || this.floodedAt(x, -z)) return this.splash(x, grid.flood?.get(blockIndex(grid, x, -z).index) ?? y, z);
    this.puff(new THREE.Vector3(x, y + 0.15, z), colour, 3, 0.8);
  }

  /** Moves the arm and the chips; `walking` makes the arm bob. Call once a frame. */
  animate(dt: number, walking: boolean): void {
    this.forest?.animate(dt);
    this.patterns.time = (this.patterns.time + dt) % 3600;
    this.clouds?.animate(dt, this.camera);
    this.sun.animate(this.camera);
    if (walking) this.walkPhase += dt * 9;
    const bob = walking ? Math.sin(this.walkPhase) * 0.018 : 0;
    let blow = 0;
    if (this.swingTime >= 0) {
      this.swingTime += dt;
      const t = this.swingTime / 0.42; // one click, one swing
      if (t >= 1) this.swingTime = -1;
      else blow = Math.sin(Math.PI * t) ** 2;
    }
    // A strike: the wrist cocks back, then the head comes down and forward onto the rock.
    const cock = this.swingTime >= 0 && this.swingTime < 0.12 ? Math.sin((this.swingTime / 0.12) * Math.PI) * 0.35 : 0;
    this.hand.position.set(this.handX(0.6), -0.25 + bob - blow * 0.07, -0.6 - blow * 0.12);
    this.hand.rotation.set(-0.42 + cock - blow * 1.0, -0.1, -0.1 + bob * 2);
    // Turning the hammer round (E): a quick spin on its shaft to the other end.
    // Not quite straight ahead: a little towards the middle of the view, so the side of the head shows.
    const want = this.side === "picota" ? -Math.PI / 2 + 0.5 : Math.PI / 2 + 0.5;
    this.toolAngle += (want - this.toolAngle) * Math.min(1, dt * 14);
    this.tool.rotation.y = this.toolAngle;
    this.hand.visible = !this.thirdPerson && !this.spyglassPower;
    if (this.figure) {
      this.figure.group.visible = this.thirdPerson && !this.spyglassPower;
      const flying = this.flightHeight > 1.5;
      // Flying: the body flat, the right fist forward, the left arm along the side, legs together.
      this.figure.group.rotation.x = flying ? -Math.PI / 2 + 0.12 : 0;
      if (flying) {
        this.walkPhase += dt * 3;
        this.figure.armR.rotation.x = Math.PI; // reaching ahead of the head
        this.figure.armL.rotation.x = 0.15 + Math.sin(this.walkPhase) * 0.05;
        this.figure.legL.rotation.x = this.figure.legR.rotation.x = Math.sin(this.walkPhase * 0.7) * 0.06;
      } else {
        animateAvatar(this.figure, this.walkPhase, walking);
        if (blow) this.figure.armR.rotation.x = -1.6 * blow - 0.6;
      }
    }
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const chip = this.flying[i]!;
      chip.life += dt;
      chip.mesh.visible = chip.life > 0;
      if (chip.life <= 0) continue;
      chip.velocity.y -= 9.8 * dt;
      chip.mesh.position.addScaledVector(chip.velocity, dt);
      chip.mesh.rotation.x += dt * 8;
      chip.mesh.rotation.z += dt * 6;
      if (chip.life > 0.9) {
        this.scene.remove(chip.mesh);
        (chip.mesh.material as THREE.Material).dispose();
        this.flying.splice(i, 1);
      }
    }
    this.animateDebris(dt);
    this.animateBirds(dt);
    this.animateWeather(dt);
    this.animateLizards(dt);
    if (this.crackBox?.visible && performance.now() > this.crackUntil) this.crackBox.visible = false;
    this.flow(dt);
    // Dust from the boots, and the hammer's little cloud.
    this.dustClock = walking ? this.dustClock + dt : 0;
    if (walking && this.dustClock > 0.23) {
      this.dustClock = 0;
      this.footstepDust();
    }
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const mote = this.dust[i]!;
      mote.life += dt;
      if (mote.life >= mote.max) {
        this.scene.remove(mote.mesh);
        (mote.mesh.material as THREE.Material).dispose();
        this.dust.splice(i, 1);
        continue;
      }
      mote.velocity.y -= 0.55 * dt;
      mote.mesh.position.addScaledVector(mote.velocity, dt);
      mote.mesh.scale.multiplyScalar(1 + dt * 0.85);
      (mote.mesh.material as THREE.MeshLambertMaterial).opacity = 0.55 * (1 - mote.life / mote.max);
    }
    if (this.dust.length > 110) {
      const old = this.dust.splice(0, this.dust.length - 110);
      for (const mote of old) {
        this.scene.remove(mote.mesh);
        (mote.mesh.material as THREE.Material).dispose();
      }
    }
    // The golden motes drift and wrap around the camera.
    if (this.motes) {
      const attr = this.motes.geometry.getAttribute("position") as THREE.BufferAttribute;
      const cam = this.camera.position, t = this.patterns.time;
      for (let i = 0; i < attr.count; i++) {
        const phase = this.motePhase[i]!;
        let x = attr.getX(i) + Math.sin(t * 0.55 + phase) * dt * 0.26;
        let y = attr.getY(i) + (0.08 + 0.06 * Math.sin(t * 0.4 + phase)) * dt;
        let z = attr.getZ(i) + Math.cos(t * 0.47 + phase * 1.3) * dt * 0.22;
        if (x - cam.x > 24) x -= 48; else if (cam.x - x > 24) x += 48;
        if (y - cam.y > 12) y -= 24; else if (cam.y - y > 12) y += 24;
        if (z - cam.z > 24) z -= 48; else if (cam.z - z > 24) z += 48;
        attr.setXYZ(i, x, y, z);
      }
      attr.needsUpdate = true;
    }
  }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.handCamera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.handCamera.updateProjectionMatrix();
  }

  private toMesh(mesh: ChunkMesh): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(mesh.colours, 3));
    geometry.setAttribute("pattern", new THREE.BufferAttribute(mesh.patterns, 1));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.computeBoundingSphere();
    return new THREE.Mesh(geometry, this.material);
  }

  private receive(cx: number, cy: number, sub: number, data: ChunkMesh, seq = Number.POSITIVE_INFINITY): void {
    const chunk = this.chunks.get(`${cx},${cy}`)!;
    if (sub !== 1 && chunk.syncSeq !== undefined && seq < chunk.syncSeq) {
      // Built before a block was broken, and already replaced by the mesh made at once: dropped.
      this.pending -= 1;
      if (this.pending === 0) this.whenIdle?.();
      return;
    }
    const mesh = this.toMesh(data);
    if (sub !== 1 && this.plugs.length) this.unplug(`${cx},${cy}`);
    if (sub === 1) {
      chunk.coarse = mesh;
      this.chunksLoaded += 1;
    } else if (chunk.fineRequested) {
      if (chunk.fine) {
        // Meshed again after a block was broken: the new mesh takes the old one's place as it is.
        mesh.visible = chunk.fine.visible;
        this.scene.remove(chunk.fine);
        chunk.fine.geometry.dispose();
        chunk.fine = mesh;
        this.scene.add(mesh);
        this.pending -= 1;
        if (this.pending === 0) this.whenIdle?.();
        return;
      }
      chunk.fine = mesh;
    } else {
      mesh.geometry.dispose(); // released while it was being built
      return;
    }
    mesh.visible = false;
    this.scene.add(mesh);
    this.pending -= 1;
    if (this.pending === 0) this.whenIdle?.();
  }

  private seq = 0;
  private urgent: Worker | null = null;
  /** Tells both meshing workers of a change to the ground. */
  private tell(message: object): void {
    this.worker?.postMessage(message);
    this.urgent?.postMessage(message);
  }
  private request(r: Request): void {
    this.pending += 1;
    r.seq = ++this.seq;
    if (this.worker) this.worker.postMessage(r);
    else this.receive(r.cx, r.cy, r.sub, buildChunk(this.grid, r.cx, r.cy, r.sub));
  }

  /** Meshes every chunk coarsely, in a worker where one is available. Fine chunks follow the student. */
  build(scenario: Scenario, grid: Grid): Promise<void> {
    this.grid = grid;
    const look = ENVIRONMENT_LOOK[grid.environment];
    (this.scene.background as THREE.Color).setHex(look.sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(look.sky);
    fog.near = VIEW_DISTANCE_M * look.fogNear;
    fog.far = VIEW_DISTANCE_M * look.fogFar;
    this.camera.far = Math.max(this.camera.far, fog.far * 1.1);
    this.camera.updateProjectionMatrix();
    this.plantTrees(grid);
    if (!this.motes) this.buildMotes();
    if (!this.birds.length) this.buildBirds();
    if (!this.lizards.length) this.buildLizards();
    this.clouds = new Clouds(grid);
    this.scene.add(this.clouds.group);
    // No drawn bedding lines over the blocks: they floated over the holes and read as cracks. The colours of the strata show the layering.

    try {
      this.worker = new Worker(new URL("./mesh.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent<Request & { mesh: ChunkMesh }>) => this.receive(e.data.cx, e.data.cy, e.data.sub, e.data.mesh, e.data.seq);
      this.worker.onerror = () => {
        // Fall back to meshing on the main thread for whatever is still missing.
        this.worker?.terminate();
        this.worker = null;
        this.pending = 0;
        for (const chunk of this.chunks.values()) {
          if (!chunk.coarse) this.request({ cx: chunk.cx, cy: chunk.cy, sub: 1 });
          chunk.fineRequested = false;
        }
      };
      this.worker.postMessage({ grid });
      // A second worker only for the chunks touched by the hammer, so a hole shows at once even while the
      // first is busy with the chunks ahead of a walk.
      try {
        this.urgent = new Worker(new URL("./mesh.worker.ts", import.meta.url), { type: "module" });
        this.urgent.onmessage = (e: MessageEvent<Request & { mesh: ChunkMesh }>) => this.receive(e.data.cx, e.data.cy, e.data.sub, e.data.mesh, e.data.seq);
        this.urgent.onerror = () => (this.urgent?.terminate(), (this.urgent = null));
        this.urgent.postMessage({ grid });
      } catch {
        this.urgent = null;
      }
      this.floodTarget = waterLevels(grid); // a saved attempt may have trenches by a stream
    } catch {
      this.worker = null;
    }

    return new Promise((resolve) => {
      this.whenIdle = () => {
        this.whenIdle = null;
        resolve();
      };
      for (let cy = 0; cy < grid.ny; cy += CHUNK) {
        for (let cx = 0; cx < grid.nx; cx += CHUNK) {
          const x = (Math.min(cx + CHUNK, grid.nx) + cx) / 2 * grid.cell, y = (Math.min(cy + CHUNK, grid.ny) + cy) / 2 * grid.cell;
          this.chunks.set(`${cx},${cy}`, { cx, cy, x, y, coarse: null, fine: null, fineRequested: false });
        }
      }
      for (const chunk of [...this.chunks.values()]) this.request({ cx: chunk.cx, cy: chunk.cy, sub: 1 });
    });
  }

  /**
   * Breaks one near block down to `steps` steps below the ground, as with the hammer, and meshes again the chunks
   * whose blocks or side faces it touches.
   */
  dig(index: number, steps: number): void {
    const grid = this.grid, wide = grid.nx * SUB;
    grid.dug ??= new Uint16Array(wide * grid.ny * SUB);
    grid.dug[index] = steps;
    this.tell({ dig: [index, steps] });
    const bx = index % wide, by = Math.floor(index / wide);
    // The trees standing on that block lose their ground: they break up into falling leaves and pieces of wood.
    for (const spot of this.forest?.breakBlock(grid, index) ?? []) this.fellTree(spot);
    const waiting = this.remesh([index]);
    // Until those chunks come back, a plain stand-in shows the inside of the hole.
    if (waiting.size) {
      const mesh = this.toMesh(holePlug(grid, index));
      // Behind the chunk's own faces wherever the two meet, so the stand-in never fights them for the pixel.
      mesh.material = this.plugMaterial;
      this.scene.add(mesh);
      this.plugs.push({ mesh, waiting });
    }
    // The water of a stream beside it may run in now.
    this.floodTarget = waterLevels(grid);
  }

  /** Breaks out (or fills back) the block of column `index` at `level`, under the top: a niche or a tunnel. */
  carve(index: number, level: number, on = true): void {
    const grid = this.grid;
    grid.carved ??= new Set();
    if (on) grid.carved.add(carveKey(index, level));
    else grid.carved.delete(carveKey(index, level));
    this.tell({ carved: [...grid.carved] });
    this.remesh([index]);
  }

  /** Meshes again the near chunks holding these blocks or their neighbours. */
  /** The cracks over the block being struck: three stages, drawn once on small canvases. */
  private crackBox: THREE.Mesh | null = null;
  private crackTextures: THREE.CanvasTexture[] = [];
  private crackUntil = 0;
  crack(at: { bx: number; by: number; bottom: number; stage: number } | null): void {
    if (!at) {
      if (this.crackBox) this.crackBox.visible = false;
      return;
    }
    if (!this.crackTextures.length) {
      let seed = 7;
      const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext("2d")!;
      for (let stage = 0; stage < 3; stage++) {
        // Each stage adds more jagged cracks to the last.
        ctx.strokeStyle = "rgba(25, 18, 12, 0.9)";
        ctx.lineWidth = 1.5;
        for (let n = 0; n < 3 + stage * 3; n++) {
          let x = 4 + rand() * 24, y = 4 + rand() * 24;
          ctx.beginPath();
          ctx.moveTo(x, y);
          for (let k = 0; k < 4 + stage; k++) ctx.lineTo((x += (rand() - 0.5) * 12), (y += (rand() - 0.5) * 12));
          ctx.stroke();
        }
        const copy = document.createElement("canvas");
        copy.width = copy.height = 32;
        copy.getContext("2d")!.drawImage(canvas, 0, 0);
        const texture = new THREE.CanvasTexture(copy);
        texture.magFilter = texture.minFilter = THREE.NearestFilter;
        texture.colorSpace = THREE.SRGBColorSpace;
        this.crackTextures.push(texture);
      }
      this.crackBox = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      this.scene.add(this.crackBox);
    }
    const box = this.crackBox!, size = this.grid.cell / SUB;
    (box.material as THREE.MeshBasicMaterial).map = this.crackTextures[at.stage]!;
    (box.material as THREE.MeshBasicMaterial).needsUpdate = true;
    box.scale.set(size + 0.04, 2.5 + 0.04, size + 0.04);
    box.position.set((at.bx + 0.5) * size, at.bottom + 1.25, -(at.by + 0.5) * size);
    box.visible = true;
    this.crackUntil = performance.now() + 4000;
  }

  /** Stand-ins for holes just dug, each with the chunks it waits for. */
  private plugs: { mesh: THREE.Mesh; waiting: Set<string> }[] = [];
  private readonly plugMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
  private unplug(key: string): void {
    this.plugs = this.plugs.filter((p) => {
      p.waiting.delete(key);
      if (p.waiting.size) return true;
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      return false;
    });
  }

  /** Meshes again the near chunks around these blocks; returns the keys of those still on their way. */
  private remesh(blocks: Iterable<number>): Set<string> {
    const grid = this.grid, wide = grid.nx * SUB;
    const keys = new Set<string>();
    for (const index of blocks) {
      const bx = index % wide, by = Math.floor(index / wide);
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ix = Math.floor((bx + dx) / SUB), iy = Math.floor((by + dy) / SUB);
        if (ix < 0 || iy < 0 || ix >= grid.nx || iy >= grid.ny) continue;
        keys.add(`${Math.floor(ix / CHUNK) * CHUNK},${Math.floor(iy / CHUNK) * CHUNK}`);
      }
    }
    const waiting = new Set<string>();
    // Meshed by the second worker, or at once here without it: waiting behind the chunks ahead of a walk let
    // the student see the sky through a hole dug fast. Older meshes of the same chunk are dropped on arrival.
    for (const key of keys) {
      const chunk = this.chunks.get(key);
      if (!chunk?.fineRequested) continue;
      chunk.syncSeq = ++this.seq;
      if (this.urgent) {
        this.pending += 1;
        this.urgent.postMessage({ cx: chunk.cx, cy: chunk.cy, sub: SUB, seq: chunk.syncSeq });
        waiting.add(key);
        continue;
      }
      const mesh = this.toMesh(buildChunk(grid, chunk.cx, chunk.cy, SUB));
      if (chunk.fine) {
        mesh.visible = chunk.fine.visible;
        this.scene.remove(chunk.fine);
        chunk.fine.geometry.dispose();
      } else mesh.visible = false;
      chunk.fine = mesh;
      this.scene.add(mesh);
    }
    return waiting;
  }

  /** Where the water should stand (see waterLevels), and the clock of its flow, one block every FLOW_S. */
  private floodTarget = new Map<number, number>();
  private flowClock = 0;

  /**
   * Lets the water run one block further towards where it should stand, a few times a second, so the student
   * sees it flow into a trench. Water that has nowhere to stand any more goes at once.
   */
  private flow(dt: number): void {
    const grid = this.grid;
    if (!grid) return;
    const now = grid.flood;
    if (!this.floodTarget.size && !now?.size) return;
    if ((this.flowClock += dt) < FLOW_S) return;
    this.flowClock = 0;
    const wide = grid.nx * SUB, next = new Map(now ?? []), changed: number[] = [];
    for (const b of next.keys()) if (!this.floodTarget.has(b)) next.delete(b), changed.push(b);
    const wet = (b: number) => {
      if (now?.has(b)) return true;
      const ix = Math.floor((b % wide) / SUB), iy = Math.floor(Math.floor(b / wide) / SUB);
      return !(grid.dug?.[b]) && (grid.river?.[ix + grid.nx * iy] ?? 0) > 0;
    };
    for (const [b, level] of this.floodTarget) {
      if (Math.abs((now?.get(b) ?? -Infinity) - level) < 1e-6) continue;
      if (![1, -1, wide, -wide].some((d) => wet(b + d))) continue; // not reached yet: next time
      next.set(b, level);
      changed.push(b);
    }
    if (!changed.length) return;
    grid.flood = next;
    this.tell({ flood: [...next] });
    this.remesh(changed);
  }

  /** The surface of the water that ran into the broken block at x, y, metres; undefined where there is none. */
  poolAt(x: number, y: number): number | undefined {
    return this.grid?.flood?.get(blockIndex(this.grid, x, y).index);
  }

  /** Whether water stands at model point x, y because it ran into a broken block. */
  floodedAt(x: number, y: number): boolean {
    return !!this.grid?.flood?.has(blockIndex(this.grid, x, y).index);
  }

  /** Mends every broken block, for a new attempt. */
  clearDigs(): void {
    if (!this.grid?.dug && !this.grid?.carved) return;
    this.grid.dug = undefined;
    this.grid.carved = undefined;
    this.forest?.mend();
    for (const d of this.debris) this.scene.remove(d.mesh);
    this.debris.length = 0;
    this.tell({ clearDigs: true });
    for (const plug of this.plugs) this.scene.remove(plug.mesh), plug.mesh.geometry.dispose();
    this.plugs = [];
    this.floodTarget = new Map();
    this.grid.flood = undefined;
    for (const chunk of this.chunks.values()) if (chunk.fineRequested) this.request({ cx: chunk.cx, cy: chunk.cy, sub: SUB });
  }

  /** Choose the level of detail of each chunk for a student at model x, y. Call a few times a second. */
  update(x: number, y: number, fine = true, heading = 0): void {
    this.forest?.update(x, y);
    const half = (CHUNK * this.grid.cell) / 2;
    const looked = this.spyglassPower > 0 && fine ? this.chunksInSight(x, y, heading) : null;
    for (const chunk of this.chunks.values()) {
      // Distance to the chunk's square, not to its centre, so the ground underfoot is always fine.
      const distance = Math.hypot(Math.max(Math.abs(chunk.x - x) - half, 0), Math.max(Math.abs(chunk.y - y) - half, 0));
      const wanted = fine && (distance < FINE_DISTANCE_M || !!looked?.has(chunk));
      if (wanted && !chunk.fineRequested) {
        chunk.fineRequested = true;
        this.request({ cx: chunk.cx, cy: chunk.cy, sub: SUB });
      } else if (!wanted && (!fine || distance > FINE_RELEASE_M) && chunk.fineRequested) {
        chunk.fineRequested = false;
        if (chunk.fine) {
          this.scene.remove(chunk.fine);
          chunk.fine.geometry.dispose();
          chunk.fine = null;
        }
      }
      const visible = distance < this.viewDistance;
      if (chunk.fine) chunk.fine.visible = visible;
      if (chunk.coarse) chunk.coarse.visible = visible && !chunk.fine;
    }
  }

  /** Place the camera at model x, y (metres east and north), eye elevation, heading and pitch in degrees. */
  look(x: number, y: number, eye: number, heading: number, pitch: number): void {
    this.camera.rotation.set((pitch * Math.PI) / 180, (-heading * Math.PI) / 180, 0);
    this.camera.position.set(x, eye, -y);
    if (this.figure) {
      // The figure stands where the student stands; eye is EYE_HEIGHT above the feet, plus any flight.
      this.figure.group.rotation.order = "YXZ"; // turn to the heading first, then lean
      this.figure.group.rotation.y = (-heading * Math.PI) / 180;
      if (this.flightHeight > 1.5) {
        // Lying flat, the figure's middle sits where the eyes would be, so the camera looks along its back.
        const h = (heading * Math.PI) / 180, k = FIGURE_SCALE / 1.75;
        this.figure.group.position.set(x - Math.sin(h) * 1.6 * k, eye - 1.2 * k, -y + Math.cos(h) * 1.6 * k);
      } else this.figure.group.position.set(x, eye - EYE_HEIGHT, -y);
    }
    if (this.spyglassPower > 0) {
      // The spyglass is at the student's own eye, whatever the view was.
    } else if (this.thirdPerson && this.figure && this.flightHeight > 1.5) {
      // In flight the camera follows from above and to one side, so that the outstretched figure reads as flying.
      const h = (heading * Math.PI) / 180;
      const fwd = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h)), right = new THREE.Vector3(Math.cos(h), 0, Math.sin(h));
      const centre = this.figure.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)).addScaledVector(fwd, 1.4);
      const k = FIGURE_SCALE / 1.75;
      this.camera.position.copy(centre).addScaledVector(fwd, -8.5 * k).addScaledVector(right, 4.5 * k).add(new THREE.Vector3(0, (4.5 + Math.sin((pitch * Math.PI) / 180) * 3) * k, 0));
      this.camera.lookAt(centre.clone().addScaledVector(fwd, 6));
    } else if (this.thirdPerson) {
      // Behind and a little above, looking the same way, kept above the ground.
      const back = this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-EYE_HEIGHT * 2.9);
      this.camera.position.add(back).add(new THREE.Vector3(0, EYE_HEIGHT * 0.45, 0));
      if (this.grid) {
        // A rise or a wall between the head and the camera: bring the camera in front of it, so the view never
        // ends up inside a block when the student stands with their back to a face.
        const head = new THREE.Vector3(x, eye, -y), p = this.camera.position, ray = p.clone().sub(head);
        for (let i = 1; i <= 24; i++) {
          const q = head.clone().addScaledVector(ray, i / 24);
          if (heightAt(this.grid, q.x, -q.z) + 0.6 > q.y) {
            p.copy(head).addScaledVector(ray, Math.max(0, (i - 1.5) / 24));
            break;
          }
        }
        const floor = heightAt(this.grid, p.x, -p.z) + 1.2;
        if (p.y < floor) p.y = floor;
      }
    }
  }

  get patternsOn(): boolean {
    return this.patterns.enabled;
  }

  /**
   * Adaptive quality: after about two seconds of frames slower than 20 per second the rock patterns are switched
   * off, so a weak tablet keeps walking smoothly with plain block colours. Call once a frame with its duration.
   */
  watchSpeed(dt: number): void {
    if (!this.patterns.enabled || dt <= 0) return;
    if (dt > 0.05) ((this.slowTime += dt), (this.fastTime = 0));
    else if ((this.fastTime += dt) > 1) this.slowTime = 0;
    if (this.slowTime > 2) this.patterns.enabled = false;
  }

  /** Running widens the view a little, as in a block game: the eased share of that widening. */
  private kick = 0;
  runKick(on: boolean, dt: number): void {
    const k = this.kick + ((on && !this.spyglassPower ? 1 : 0) - this.kick) * Math.min(1, dt * 6);
    if (Math.abs(k - this.kick) < 1e-4) return;
    this.kick = k;
    const base = (2 * Math.atan(Math.tan(((FOV / 2) * Math.PI) / 180) / this.magnification) * 180) / Math.PI;
    this.camera.fov = base * (1 + 0.1 * k);
    this.camera.updateProjectionMatrix();
  }

  /** Zooms the view by `factor`, within ZOOM_MIN and ZOOM_MAX. */
  zoomBy(factor: number, force = false): void {
    const zoom = Math.min(Math.max(this.zoom * factor, ZOOM_MIN), ZOOM_MAX);
    if (Math.abs(zoom - this.zoom) < 1e-4 && !force) return;
    this.zoom = zoom;
    this.camera.fov = (2 * Math.atan(Math.tan(((FOV / 2) * Math.PI) / 180) / this.magnification) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  /** The far chunks in the spyglass's field of view, nearest first, up to SPYGLASS_FINE_CHUNKS. */
  private chunksInSight(x: number, y: number, heading: number): Set<Chunk> {
    const h = (heading * Math.PI) / 180;
    const fx = Math.sin(h), fy = Math.cos(h);
    const half = (CHUNK * this.grid.cell) / 2;
    // Half the horizontal field of view, widened by the chunk's own half-width at its distance.
    const halfView = Math.atan(Math.tan(((FOV / 2) * Math.PI) / 180) * this.camera.aspect / this.magnification);
    const seen: { chunk: Chunk; d: number }[] = [];
    for (const chunk of this.chunks.values()) {
      const dx = chunk.x - x, dy = chunk.y - y, d = Math.hypot(dx, dy);
      if (d < FINE_DISTANCE_M || d > SPYGLASS_DISTANCE_M) continue;
      const off = Math.acos(Math.min(1, Math.max(-1, (dx * fx + dy * fy) / d)));
      if (off < halfView + Math.atan((half * 1.42) / d)) seen.push({ chunk, d });
    }
    seen.sort((a, b) => a.d - b.d);
    return new Set(seen.slice(0, SPYGLASS_FINE_CHUNKS).map((s) => s.chunk));
  }

  /** Power of the view: the pinch or wheel zoom times the spyglass, when it is held to the eye. */
  get magnification(): number {
    return this.zoom * (this.spyglassPower || 1);
  }

  get spyglassOn(): boolean {
    return this.spyglassPower > 0;
  }

  get spyglassPowerNow(): number {
    return this.spyglassPower;
  }

  /** Holds the spyglass to the eye at `power` (×), or puts it away with 0. */
  setSpyglass(power: number): void {
    const next = power > 0 ? Math.min(Math.max(power, SPYGLASS_MIN), SPYGLASS_MAX) : 0;
    if (next === this.spyglassPower) return;
    const was = this.spyglassPower;
    this.spyglassPower = next;
    this.zoomBy(1, true);
    if ((was > 0) !== (next > 0)) {
      this.viewDistance = -1; // refresh fog and far plane
      this.setHeight(this.flightHeight);
    }
  }

  render(): void {
    if (this.spyglassPower > 0) {
      (this.spyglass ??= new Spyglass()).render(this.renderer, this.scene, this.camera);
      return;
    }
    this.renderer.render(this.scene, this.camera);
    if (!this.hand.visible) return;
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.handScene, this.handCamera);
    this.renderer.autoClear = true;
  }
}
