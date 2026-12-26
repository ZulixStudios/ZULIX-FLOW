// Drives an installed build started with --remote-debugging-port=9333.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = browser.contexts()[0].pages().find((p) => p.url().endsWith("index.html"));
const call = (c, a) => page.evaluate(([c, a]) => window.zulix.call(c, a), [c, a]);
const nav = (n) => page.click(`nav button[title="${n}"]`);
if (process.argv[2] === "verify") {
  const b = await call("bootstrap");
  assert.ok(b.settings.onboarded && b.mocks.length === 1);
  assert.equal(await call("env.reveal", { id: b.environments[0].id, name: "TOKEN" }), "s3cret");
  console.log("✔ data and encrypted secret survive restart");
} else {
  await page.click("text=Finish setup");
  await nav("Mock Server");
  await page.click("text=Save endpoint");
  await page.click("text=Start server");
  await page.waitForSelector("text=Running on 127.0.0.1:4010");
  await nav("API Tester");
  await page.fill('input[aria-label="Request URL"]', "{{BASE_URL}}/api/users");
  await page.click("button.primary:has-text('Send')");
  await page.waitForSelector(".badge.ok:has-text('200')", { timeout: 15000 });
  console.log("✔ mock server + API request on the Windows build");
  const b = await call("bootstrap");
  const env = b.environments[0];
  await call("env.save", { id: env.id, name: env.name, variables: [...env.variables, { name: "TOKEN", value: "s3cret", secret: true }] });
  console.log("✔ secret saved; OS encryption available:", b.encryption, "| SHA-256:", (await call("hash", { algorithm: "sha256", text: "abc" })).slice(0, 8));
  await page.screenshot({ path: "/tmp/installed.png" });
}
await browser.close();
