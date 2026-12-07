// End-to-end check of the teacher's screen: a student names themself and saves the attempt to a file; the teacher
// loads the files and sees one row per student, with a suggested mark where the place has an answer key.
// Usage: node e2e/teacher.mjs [base url] [screenshot folder]
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:5173/";
const shots = process.argv[3];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
await page.addInitScript(() => localStorage.setItem("geomapper:settings", JSON.stringify({ captureMouse: false })));
await page.route(/goatcounter\.com|gc\.zgo\.at/, (r) => r.fulfill({ body: "", contentType: "text/javascript" }));
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const check = (ok, message) => {
  if (!ok) {
    console.error(`FAIL: ${message}`);
    process.exitCode = 1;
  } else console.log(`ok: ${message}`);
};

await page.goto(`${base}?s=estero-las-tobas-a`);
await page.waitForFunction(() => window.__geomapper && !document.getElementById("overlay-second").hidden, null, { timeout: 60000 });
await page.click("#overlay-second");
await page.waitForFunction(() => document.getElementById("overlay").hidden);
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.click('[data-view="saves"]');
await page.fill('[data-setting="studentName"]', "Ana Pérez");
const [download] = await Promise.all([page.waitForEvent("download"), page.click('.menu-files [data-do="download"]')]);
check(download.suggestedFilename().includes("Ana Perez"), `the file carries the student's name (${download.suggestedFilename()})`);
const file = JSON.parse(readFileSync(await download.path(), "utf8"));
check(file.info.student === "Ana Pérez", "the saved game names the student");
// A second student, from the same file.
const second = `${await download.path()}-2.json`;
writeFileSync(second, JSON.stringify({ ...file, info: { ...file.info, student: "Benjamín Soto" } }));
const first = `${await download.path()}-1.json`;
writeFileSync(first, JSON.stringify(file));

await page.goto(`${base}?profesor=1`);
await page.waitForSelector("#teacher-files", { state: "attached", timeout: 30000 });
await page.setInputFiles("#teacher-files", [first, second]);
await page.waitForSelector(".teacher-table tr[data-row]", { timeout: 60000 });
const names = await page.$$eval(".teacher-table tr[data-row] td:first-child b", (b) => b.map((x) => x.textContent));
check(names.length === 2 && names[0] === "Ana Pérez" && names[1] === "Benjamín Soto", `one row per student (${names.join(", ")})`);
const mark = await page.textContent(".teacher-table tr[data-row] .t-mark");
check(/^\d,\d$/.test(mark.trim()), `a suggested mark where the place has an answer key (${mark.trim()})`);
await page.click(".teacher-table tr[data-row]");
check(await page.isVisible(".t-detail"), "a row opens its detail");
if (shots) await page.screenshot({ path: `${shots}/teacher.png` });
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
