// Optional offline integration checks. Run with node --test test/attendance.integration.js
// and @electric-sql/pglite, playwright-core and its Chromium available locally.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { schema, postgres } from "../server/database.js";
import { attendanceDay, attendanceReport } from "../server/attendance.js";
import { makeHandler } from "../server/handler.js";
import { staffSession } from "../server/staff.js";
import { transition } from "../server/state.js";

const require = createRequire(import.meta.url);
const date = "2026-12-28",
  range = attendanceDay(date);
function guest() {
  return {
    name: "Test Family",
    id: "private",
    no: 1,
    code: "privateToken",
    rsvp: { coming: true, adults: 2, kids: [{ n: "Ann" }] },
    version: 1,
    at: null,
    inK: [],
    inA: 0,
    status: 2,
  };
}

test("PostgreSQL read-only export after Sheets acknowledgement, including an RSVP-less record", async () => {
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(schema);
    const g = guest();
    for (const [i, at] of [range.start - 1, range.start, range.end].entries()) {
      const { event } = transition(
        [g],
        [],
        {
          action: "admit",
          id: g.id,
          version: g.version,
          adults: i === 2 ? 2 : 1,
          kids: i ? [0] : [],
        },
        at,
      );
      await db.query(
        "INSERT INTO fp_event(record,event,synced) VALUES ($1,$2,true)",
        ["event" + i, event],
      );
    }
    await db.query("INSERT INTO fp_guest VALUES ($1,$2),($3,$4),($5,$6)", [
      g.id,
      g,
      "other",
      { ...g, id: "other", no: 2, code: "second", at: range.start, rsvp: null },
      "absent",
      { ...guest(), id: "absent", no: 3, code: "third" },
    ]);
    await db.exec("BEGIN READ ONLY");
    const list = await postgres(
      { action: "exportAttendance", ...range },
      {},
      db,
    );
    await db.exec("COMMIT");
    assert.equal(list.length, 2);
    assert.ok(list.every((row) => !("code" in row)));
    const report = attendanceReport(list, range);
    assert.deepEqual(report.totals, { adults: 2, children: 2 });
    assert.equal(report.history.length, 1);
    assert.equal(report.history[0].type, "Subsequent arrival");
    assert.equal(report.families[0].names, "Ann");
  } finally {
    await db.close();
  }
});

test("Family export at narrow phone, iPhone, Android and desktop widths", async () => {
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
  });
  const env = {
    FAMILY_KEY: "family-test-only",
    SESSION_SECRET: "a".repeat(36),
  };
  const cookie = "fp_family=" + staffSession(env, "family", Date.now() + 60000);
  try {
    for (const width of [320, 390, 412, 1280]) {
      const page = await browser.newPage({
        viewport: { width, height: 740 },
        isMobile: width < 768,
        hasTouch: width < 768,
      });
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      page.setDefaultTimeout(6000);
      let calls = 0,
        signedIn = false;
      const g = guest();
      const handler = makeHandler(env, (cmd) => {
        if (cmd.action === "family")
          return transition([g], [], cmd, Date.now()).data;
        assert.equal(cmd.action, "exportAttendance");
        calls++;
        return [{ ...g, at: range.start, inA: 1 }];
      });
      // Fulfil every URL in memory. No network, credentials or real guest data.
      await page.route("**/*", async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (path === "/api/fairy") {
          if (req.postDataJSON().action === "exportAttendance")
            await new Promise((resolve) => setTimeout(resolve, 200));
          const response = await handler(
            new Request(req.url(), {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                cookie: signedIn ? cookie : "",
              },
              body: req.postData(),
            }),
          );
          return route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          });
        }
        const file = path === "/family" ? "live.html" : path.slice(1);
        if (
          ["live.html", "app.js", "site.css", "dust.js"].includes(file) ||
          file.startsWith("fonts/")
        )
          return route.fulfill({ path: "dist/" + file });
        return route.abort();
      });
      await page.goto("https://example.test/family");
      await page.locator("#ff").waitFor();
      assert.equal(await page.locator("#export-attendance").count(), 0);
      signedIn = true;
      await page.reload();
      if (width < 768) await page.click("#family-menu");
      await page.click('[data-tab="guests"]');
      await page.click("#export-attendance");
      const input = page.locator("#attendance-date");
      assert.equal(await input.inputValue(), date);
      assert.equal(calls, 0);
      assert.ok(
        await page
          .locator("dialog")
          .evaluate(
            (d) =>
              d.scrollWidth <= d.clientWidth &&
              d.getBoundingClientRect().right <= innerWidth,
          ),
      );
      await input.fill("2026-12-29");
      await page.click('[value="csv"]');
      await page
        .getByText("No check-in records were found for the selected date.")
        .waitFor();
      await page.click("#export-attendance");
      const format = width === 390 || width === 1280 ? "xlsx" : "csv";
      const pending = page.waitForEvent("download");
      await page.click('[value="' + format + '"]');
      assert.ok(
        await page
          .locator("dialog .btn")
          .evaluateAll((buttons) => buttons.every((b) => b.disabled)),
      );
      const download = await pending;
      assert.equal(
        download.suggestedFilename(),
        "The-Fairy-Post-Attendance-" + date + "." + format,
      );
      const bytes = readFileSync(await download.path());
      assert.equal(
        bytes.subarray(0, 2).toString("hex"),
        format === "xlsx" ? "504b" : "efbb",
      );
      await page.getByText("Attendance download started.").waitFor();
      assert.equal(calls, 2);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
