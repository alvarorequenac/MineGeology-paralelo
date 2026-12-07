import { createRequire } from "node:module";
// End-to-end check of breaking a wall inside a hole: strong rock keeps a niche and a tunnel one can walk into;
// weak rock slumps from above. Usage: node e2e/dig.mjs [base url]
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:5173/";
const check = (ok, message) => { if (!ok) { console.error(`FAIL: ${message}`); process.exitCode = 1; } else console.log(`ok: ${message}`); };
for (const [scen, want] of [["quebrada-los-litres-a", "strong"], ["valle-del-yeso-blanco-a", "weak"]]) {
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.addInitScript(() => localStorage.setItem("geomapper:settings", JSON.stringify({ captureMouse: false })));
await page.route(/goatcounter\.com|gc\.zgo\.at/, (r) => r.fulfill({ body: "", contentType: "text/javascript" }));
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`${base}?s=${scen}`);
await page.waitForFunction(() => window.__geomapper && !document.getElementById("overlay-second").hidden, null, { timeout: 60000 });
await page.click("#overlay-second");
await page.waitForFunction(() => document.getElementById("overlay").hidden);
const spot = await page.evaluate((want) => {
  const g = window.__geomapper, grid = g.grid, nx = grid.nx, W = nx * 2, sc = g.scenario;
  const res = (cell) => { const o = grid.outcrop[cell]; if (o < 0) return null; const u = sc.outcrops[o]?.observation?.unit; return sc.units.find((x) => x.key === u)?.resistance ?? null; };
  for (let iy = 3; iy < grid.ny - 3; iy++) for (let ix = 3; ix < nx - 3; ix++) {
    const c = ix + nx * iy, r = res(c), r2 = res(c + 1);
    if (r === null || r2 === null) continue;
    if (want === "strong" ? r < 0.6 || r2 < 0.6 : r >= 0.42 || r2 >= 0.42) continue;
    if (grid.river?.[c] || grid.river?.[c + 1]) continue;
    const bx = 2 * ix + 1, by = 2 * iy;
    const h = (b) => g.heightAt((b % W + 0.5) * 5, (Math.floor(b / W) + 0.5) * 5);
    const a = bx + W * by, b = a - 1, wall = a + 1;
    if (Math.abs(h(a) - h(wall)) > 0.1 || Math.abs(h(a) - h(b)) > 0.1) continue;
    for (const x of [a, b]) g.world.dig(x, 4);
    g.state.dug.push(a, 4, b, 4);
    g.state.walker.x = (bx + 0.5) * 5 - 1; g.state.walker.y = (by + 0.5) * 5; g.state.walker.heading = 90; g.state.walker.pitch = 0;
    return { ix, iy, r, r2, a, wall, wallX: (bx + 1) * 5, top: h(wall), floor: h(a) };
  }
  return null;
}, want);
check(!!spot, `${scen}: a flat ${want} rock to dig into`);
const count = () => page.evaluate(() => ({ carved: window.__geomapper.state.carved?.length ?? 0, dug: window.__geomapper.state.dug.length, toast: document.getElementById("prompt").textContent, xp: window.__geomapper.state.progress?.xp, x: window.__geomapper.state.walker.x }));
const start = await count();
await page.waitForTimeout(1500);
const center = { x: 640, y: 400 };
await page.keyboard.press("KeyE");
for (let i = 0; i < 14; i++) { await page.mouse.click(center.x, center.y); await page.waitForTimeout(350); }
const eyeLevel = await count();
await page.evaluate(() => (window.__geomapper.state.walker.pitch = -32));
await page.waitForTimeout(300);
for (let i = 0; i < 14; i++) { await page.mouse.click(center.x, center.y); await page.waitForTimeout(350); }
const floorLevel = await count();
await page.evaluate(() => (window.__geomapper.state.walker.pitch = -5));
await page.waitForTimeout(300);
await page.keyboard.down("KeyW"); await page.waitForTimeout(1500); await page.keyboard.up("KeyW");
await page.waitForTimeout(500);
const walked = await count();
if (want === "strong") {
  check(floorLevel.carved >= 2, "strong rock: blocks broken out of the wall stay as a hole under the rock above");
  check(walked.x > spot.wallX + 0.5, "a tunnel two blocks tall can be walked into");
} else check(eyeLevel.carved === 0 && eyeLevel.dug > start.dug, "weak rock: the wall slumps from the top instead of keeping a hole");
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
}
