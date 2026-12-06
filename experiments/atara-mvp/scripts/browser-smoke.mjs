/**
 * End-to-end browser smoke: local simulation, NO blockchain, NO external wallets.
 * CI-only optional dependency: playwright-core. Uses GitHub runner's Chrome.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const directory = await mkdtemp(join(tmpdir(), "atara-mvp-browser-"));
const code = "ui-test-owner-code-must-remain-private";
const port = 4387;
const url = "http://127.0.0.1:" + port;
const child = spawn(process.execPath, ["server.mjs"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    ATARA_ADMIN_CODE: code,
    ATARA_DATA_FILE: join(directory, "state.json"),
    PORT: String(port),
    ATARA_HOST: "127.0.0.1",
  },
  stdio: "pipe",
});
let logs = "";
child.stdout.on("data", chunk => { logs += chunk.toString(); });
child.stderr.on("data", chunk => { logs += chunk.toString(); });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 200));
    try {
      const res = await fetch(url + "/healthz");
      if (res.ok) { ready = true; break; }
    } catch {}
  }
  assert.ok(ready, "Local UI server did not boot: " + logs.slice(-700));
  const candidate = [process.env.CHROME_BIN, "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
  let chromePath;
  for (const path of candidate) {
    try { await access(path); chromePath = path; break; } catch {}
  }
  assert.ok(chromePath, "No Chrome binary on CI runner (set CHROME_BIN)");
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("dialog", dialog => dialog.accept());
  const consoleErrors = [];
  page.on("pageerror", error => consoleErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.fill("#owner-code", code);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector("#shell:not(.hidden)");
  assert.match(await page.locator("#breadcrumb-title").textContent(), /Vue globale/);
  await page.click('[data-action="open-create"]');
  await page.waitForSelector("#create-modal:not(.hidden)");
  await page.fill('input[name="name"]', "Agent E2E");
  await page.click('#create-form button[type="submit"]');
  await page.waitForSelector("#secret-modal:not(.hidden)");
  const token = await page.locator("#agent-secret").textContent();
  assert.match(token, /^[a-f0-9]{64}$/);
  await page.click('[data-action="close-secret"]');
  await page.click('button[data-view="developer"]');
  await page.fill("#payment-amount", "2");
  await page.click('#payment-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelector("#payment-result")?.textContent.includes('"status": "accepted"'));
  await page.fill("#payment-amount", "3");
  await page.click('#payment-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelector("#payment-result")?.textContent.includes('"status": "pending"'));
  await page.click('button[data-view="activity"]');
  await page.locator("#activity-full .tiny-btn").first().click();
  await page.waitForFunction(() => !document.querySelector("#activity-full")?.textContent.includes("Validation requise"));
  await page.click('button[data-view="agents"]');
  assert.match(await page.locator("#all-agents").textContent(), /Agent E2E/);
  await page.locator("#all-agents .revoker").click();
  await page.waitForFunction(() => document.querySelector("#all-agents")?.textContent.includes("Déjà révoqué"));
  assert.deepEqual(consoleErrors, [], "Unexpected frontend JS errors");
  console.log("PASS browser UI: login, create, token, accepted, pending, approve, revoke");
} finally {
  if (browser) await browser.close();
  child.kill("SIGTERM");
  await rm(directory, { recursive: true, force: true });
}
