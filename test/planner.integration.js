// After npm run build, run with Playwright Core and Chromium available locally.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeVendors } from "../server/vendors.js";

test("Planner opens without an initial 401, recovers from busy storage, and signs out", async () => {
  const { chromium } = createRequire(import.meta.url)("playwright-core");
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 780 },
    });
    page.setDefaultTimeout(5000);
    const env = {
      PLANNER_KEY: "test-planner-only",
      SESSION_SECRET: "s".repeat(36),
      APP_BASE_URL: "https://test.example",
    };
    const operations = [];
    let busy = true;
    const handler = makeVendors(env, ({ op }) => {
      if (op === "limit") return {};
      assert.equal(op, "list");
      if (busy)
        throw Object.assign(new Error("The vendor register is busy."), {
          status: 503,
        });
      return { companies: [], closed: true };
    });
    await page.route("**/*", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/vendors") {
        const response = await handler(
          new Request(req.url(), {
            method: "POST",
            headers: await req.allHeaders(),
            body: req.postData(),
          }),
        );
        operations.push([req.postDataJSON().op, response.status]);
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      }
      if (path === "/planner")
        return route.fulfill({ path: "dist/vendor/index.html" });
      if (
        [
          "/vendor/main.js",
          "/vendor/vendor.css",
          "/a/qrcode.js",
          "/a/crest.webp",
          "/a/m.svg",
        ].includes(path) ||
        path.startsWith("/fonts/")
      )
        return route.fulfill({ path: "dist" + path });
      return route.abort();
    });
    await page.goto(env.APP_BASE_URL + "/planner");
    await page.locator("#login").waitFor();
    assert.deepEqual(operations, [["config", 200]]);
    await page.fill("#login input", "wrong-password");
    await page.click("#login button");
    await page
      .getByText("Incorrect planner key.", { exact: true })
      .first()
      .waitFor();
    await page.fill("#login input", env.PLANNER_KEY);
    await page.click("#login button");
    await page.getByRole("alert").waitFor();
    assert.deepEqual(operations.slice(-2), [
      ["login", 200],
      ["list", 503],
    ]);
    assert.equal(await page.locator("#login").count(), 0);
    busy = false;
    await page.getByRole("button", { name: "Retry register" }).click();
    await page.locator("#planner").waitFor();
    assert.equal(operations.filter(([op]) => op === "login").length, 2);
    await page.reload();
    await page.locator("#planner").waitFor();
    assert.deepEqual(operations.slice(-2), [
      ["config", 200],
      ["list", 200],
    ]);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.locator("#login").waitFor();
    assert.deepEqual(operations.slice(-2), [
      ["logout", 200],
      ["config", 200],
    ]);
  } finally {
    await browser.close();
  }
});
