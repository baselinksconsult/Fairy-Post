// Isolated in-memory load suite. See TESTING.md for the optional test dependency.
import { PGlite } from "@electric-sql/pglite";
import { postgres, schema } from "../server/database.js";
import { scenario, cases } from "../scripts/load.js";
import { sync } from "../api/sync.js";
import assert from "node:assert/strict";
import { drain } from "../server/notifications.js";
const db = new PGlite();
await db.exec(schema);
let tail = Promise.resolve();
const pool = {
  query: (sql, params) => db.query(sql, params),
  async connect() {
    const ready = tail;
    let release;
    tail = new Promise((r) => (release = r));
    await ready;
    return { query: pool.query, release };
  },
};
const store = (cmd, env) => postgres(cmd, env, pool);
try {
  for (const [n, mode] of [2, 5, 50, 100].flatMap((n) =>
    cases.map((mode) => [n, mode]),
  )) {
    await db.exec(
      "TRUNCATE fp_guest,fp_event,fp_limit,fp_notice,fp_message,fp_receipt",
    );
    const result = await scenario(n, mode, store);
    const env = { BRIDGE_SECRET: "x".repeat(32) };
    const req = (body, secret = env.BRIDGE_SECRET) =>
      sync(
        new Request("https://example.org/api/sync", {
          method: "POST",
          headers: { Authorization: "Bearer " + secret },
          body: JSON.stringify(body),
        }),
        env,
        pool,
      );
    assert.equal((await req({}, "bad")).status, 403);
    let mirrored = 0;
    while (true) {
      const { rows } = await (await req({})).json();
      if (!rows.length) break;
      assert.doesNotMatch(
        JSON.stringify(rows),
        /digest|challenge|pendingOtp|cooldowns/,
      );
      assert.equal((await req({ ack: rows.map((r) => r.record) })).status, 200);
      mirrored += rows.filter((r) => r.event.kind === "RSVP").length;
    }
    assert.equal(mirrored, n);
    assert.equal(
      (await db.query("select count(*)::int as n from fp_notice")).rows[0].n,
      n,
    );
    let notices = null;
    if (mode === "mixed") {
      const messages = new Set(),
        elapsed = [],
        original = globalThis.fetch;
      const start = performance.now();
      try {
        globalThis.fetch = async (url, opts) => {
          assert.equal(url, "https://api.resend.com/emails");
          const id = opts.headers["Idempotency-Key"];
          assert.ok(!messages.has(id));
          messages.add(id);
          await new Promise((r) => setTimeout(r, 15));
          elapsed.push(Math.round(performance.now() - start));
          return Response.json({ id });
        };
        const settings = {
          RESEND_API_KEY: "test",
          EMAIL_FROM_ADDRESS: "otp@example.org",
          ORGANISER_EMAIL: "test@example.org",
          APP_BASE_URL: "https://test.invalid",
          RESEND_RPS: 8,
        };
        await Promise.all([drain(settings, pool), drain(settings, pool)]);
        await drain(settings, pool);
        assert.equal(messages.size, n);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int n FROM fp_notice WHERE state='accepted'",
            )
          ).rows[0].n,
          n,
        );
        notices = {
          n: messages.size,
          max: Math.max(...elapsed),
          p95: elapsed[Math.ceil(0.95 * n) - 1],
        };
      } finally {
        globalThis.fetch = original;
      }
    }
    console.log(JSON.stringify({ ...result, mirrored, notices }));
  }
} finally {
  await db.close();
}
