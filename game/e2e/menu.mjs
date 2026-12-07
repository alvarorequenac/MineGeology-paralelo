// End-to-end check of the Esc menu: saved games (save, list, file, load, delete), settings and back to the start.
// Usage: node e2e/menu.mjs [base url] [screenshot folder]
import { createRequire } from "node:module";
import { writeFileSync, readFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:5173/";
const shots = process.argv[3];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
await page.route(/goatcounter\.com|gc\.zgo\.at/, (r) => r.fulfill({ body: "", contentType: "text/javascript" }));
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const check = (ok, message) => {
  if (!ok) {
    console.error(`FAIL: ${message}`);
    process.exitCode = 1;
  } else console.log(`ok: ${message}`);
};
const menuOpen = () => page.evaluate(() => !document.getElementById("game-menu").hidden);

await page.goto(`${base}?s=quebrada-los-litres-a`);
await page.waitForFunction(() => window.__geomapper && !document.getElementById("overlay-second").hidden, null, { timeout: 60000 });
await page.click("#overlay-second");
await page.waitForFunction(() => document.getElementById("overlay").hidden);
await page.waitForTimeout(400);
console.log(`mouse captured on start: ${await page.evaluate(() => !!document.pointerLockElement)}`);
await page.evaluate(() => document.exitPointerLock?.());
await page.waitForTimeout(400);
if (!(await menuOpen())) await page.keyboard.press("Escape");
await page.waitForTimeout(400);
check(await menuOpen(), "Esc (or freeing the mouse) opens the menu");
const texts = await page.$$eval("#game-menu .menu-main", (b) => b.map((x) => x.textContent));
check(["Continuar", "Partidas guardadas", "Configuración", "Volver al inicio", "Cerrar el juego"].every((t) => texts.includes(t)), "the menu offers resume, saves, settings, home and close");
if (shots) await page.screenshot({ path: `${shots}/menu-main.png` });

// The walk stands still while it is open.
const before = await page.evaluate(() => ({ ...window.__geomapper.state.walker }));
await page.keyboard.down("KeyW");
await page.waitForTimeout(500);
await page.keyboard.up("KeyW");
const after = await page.evaluate(() => ({ ...window.__geomapper.state.walker }));
check(before.x === after.x && before.y === after.y, "the student does not walk while the menu is open");

// Settings.
await page.click('[data-view="settings"]');
await page.$eval('[data-setting="runSpeed"]', (el) => { el.value = "2.2"; el.dispatchEvent(new Event("input", { bubbles: true })); });
await page.$eval('[data-setting="jumpHeight"]', (el) => { el.value = "3"; el.dispatchEvent(new Event("input", { bubbles: true })); });
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("geomapper:settings")));
check(stored.runSpeed === 2.2 && stored.jumpHeight === 3, "run speed and jump height are kept");
check((await page.textContent('[data-show="jumpHeight"]')).includes("110 cm"), "the jump is told in a real person's centimetres");
if (shots) await page.screenshot({ path: `${shots}/menu-settings.png` });
await page.click(".menu-back");

// Saved games.
await page.click('[data-view="saves"]');
await page.fill("#save-name", "Prueba uno");
await page.click('[data-do="save"]');
check((await page.textContent(".menu-slots")).includes("Prueba uno"), "a saved game appears in the list");
if (shots) await page.screenshot({ path: `${shots}/menu-saves.png` });
const [download] = await Promise.all([page.waitForEvent("download"), page.click('.menu-slots [data-do="download"]')]);
const path = await download.path();
const file = JSON.parse(readFileSync(path, "utf8"));
check(file.format === "minegeology-partida" && file.info.name === "Prueba uno", `the file holds the saved game (${download.suggestedFilename()})`);
await page.click('.menu-slots [data-do="delete"]');
check((await page.textContent(".menu-slots")).includes("Prueba uno"), "the first tap on Eliminar only asks");
await page.click('.menu-slots [data-do="delete"]');
check(!(await page.textContent(".menu-slots")).includes("Prueba uno"), "the second tap deletes it");

// Load from the file: the attempt in it opens.
file.data = JSON.stringify({ ...JSON.parse(file.data), walked: 12345 });
const edited = `${path}.json`;
writeFileSync(edited, JSON.stringify(file));
await page.setInputFiles("#save-file", edited);
await page.waitForFunction(() => window.__geomapper?.state?.walked === 12345, null, { timeout: 60000 });
check(true, "a saved game read from a file opens");
await page.waitForFunction(() => !document.getElementById("overlay-button").hidden, null, { timeout: 60000 });
check((await page.textContent("#overlay-text")).includes("12.3 km") || (await page.textContent("#overlay-text")).includes("12,3 km") || (await page.textContent("#overlay-text")).includes("guardado"), "it is offered as the saved attempt");
await page.click("#overlay-button");
await page.waitForFunction(() => document.getElementById("overlay").hidden);
await page.evaluate(() => document.exitPointerLock?.());
await page.waitForTimeout(400);
if (!(await menuOpen())) await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.click('[data-view="saves"]');
check((await page.textContent(".menu-slots")).includes("Prueba uno"), "the file is also kept in the list");
await page.click(".menu-back");
await page.click('[data-do="resume"]');
check(!(await menuOpen()), "Continuar closes the menu");
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check(await menuOpen(), "Esc opens it again");
await page.click('[data-do="home"]');
await page.waitForURL((u) => !u.search.includes("s="), { timeout: 30000 });
check(true, "Volver al inicio goes back to the start");

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
