// End-to-end run of the real Electron app. Usage: node tests/e2e.mjs [screenshotDir]  (needs a display, e.g. xvfb-run)
import { _electron } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const shots = process.argv[2] ?? "test-shots";
fs.mkdirSync(shots, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zulix-e2e-"));
const errors = [];
async function launch() {
  const app = await _electron.launch({ args: [".", `--user-data-dir=${profile}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])] });
  const first = await app.firstWindow();
  if (first.url().includes("splash")) {
    await first.waitForSelector("#status");
    await first.screenshot({ path: `${shots}/splash.png` }).catch(() => {});
  }
  let page;
  for (let i = 0; i < 200 && !page; i++) { page = app.windows().find((w) => w.url().endsWith("index.html")); if (!page) await new Promise((r) => setTimeout(r, 50)); }
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector(".shell");
  await new Promise((r) => setTimeout(r, 900));
  return { app, page };
}
const nav = (page, name) => page.click(`nav button[title="${name}"]`);
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.png` });
const step = (s) => console.log("✔", s);

let { app, page } = await launch();
await page.waitForSelector("text=Welcome to ZULIX FLOW");
await shot(page, "onboarding");
await page.click("text=Finish setup");
await page.waitForSelector("text=Welcome to ZULIX FLOW", { state: "detached" });
step("splash, main window and first-launch onboarding");

await nav(page, "Mock Server");
await page.click("text=Save endpoint");
await page.click("text=Start server");
await page.waitForSelector("text=Running on 127.0.0.1:4010");
await shot(page, "mock");
step("mock server started");

await nav(page, "API Tester");
await page.fill('input[aria-label="Request URL"]', "{{BASE_URL}}/api/users");
await page.click("button.primary:has-text('Send')");
await page.waitForSelector(".badge.ok:has-text('200')");
await shot(page, "tester");
step("request with environment variable against mock server");

await page.click("button[title='Save (Ctrl+S)']");
await page.click(".modal button.primary");
await page.fill(".modal input", "List users");
await page.click(".modal button.primary");
await page.waitForSelector(".tab:has-text('List users')");
await nav(page, "Collections");
await page.waitForSelector("text=List users");
await shot(page, "collections");
step("collection created and request saved");

await nav(page, "Environments"); await page.waitForSelector("text=Set active"); await shot(page, "environments");
await nav(page, "History"); await page.waitForSelector("button:has-text('Replay')"); await shot(page, "history");
step("environments and history");
await nav(page, "JSON Studio"); await page.click("button:has-text('Minify')"); await page.click("button:has-text('Format')"); await shot(page, "json");
await page.click("role=tab[name='Tree']"); await page.click("text=Expand all"); await page.waitForSelector(".treerow:has-text('modules')");
await page.click("role=tab[name='XML']"); await page.click("button:has-text('Format')"); await page.waitForSelector("text=Valid XML");
step("JSON format/minify/tree and XML");
await nav(page, "Code Generator"); await page.waitForSelector("text=curl -X GET"); await shot(page, "codegen");
await nav(page, "Developer Tools"); await page.click("button:has-text('Generate')");
assert.match(await page.textContent(".output"), /^[0-9a-f-]{36}/);
await page.click("role=tab[name='Hash']"); await page.fill("textarea", "abc"); await page.click("button.primary:has-text('Hash')");
await page.waitForSelector("text=ba7816bf");
await page.click("role=tab[name='Regex']"); await page.fill("input[placeholder='Pattern']", "b(c)"); await page.fill("textarea", "abcd"); await page.click("button.primary:text-is('Test')");
await page.waitForSelector('text=at 1');
await shot(page, "tools");
step("code generator, UUID, hash, regex worker");
await nav(page, "Settings"); 
await page.click("text=View license"); await page.waitForSelector("text=MIT License"); await shot(page, "settings");
await nav(page, "Overview"); await shot(page, "overview");
await app.close();

({ app, page } = await launch());
assert.equal(await page.locator("text=Welcome to ZULIX FLOW").count(), 0);
await nav(page, "Collections");
await page.waitForSelector("text=List users");
step("restart keeps data and skips onboarding");
await app.close();
assert.deepEqual(errors, []);
step("no renderer errors");
