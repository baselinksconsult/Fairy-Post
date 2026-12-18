// Offline provider contract and queue tests with an isolated in-memory SQL engine.
import { PGlite } from "@electric-sql/pglite";
import { database, schema } from "../server/database.js";
import { makeHandler } from "../server/handler.js";
import { receive, drain, reconcile } from "../server/notifications.js";
import assert from "node:assert/strict";
const db = new PGlite();
await db.exec(schema);
let tail = Promise.resolve();
const env = {
  DATABASE_URL: "postgres://localhost/mock",
  SESSION_SECRET: "x".repeat(40),
  OTP_HASH_SECRET: "y".repeat(40),
  FAMILY_KEY: "123456789012",
  GATE_PIN: "123456",
  INVITE_EXPIRES_AT: "2040-01-01T00:00:00Z",
  META_WHATSAPP_ACCESS_TOKEN: "fake",
  META_GRAPH_API_VERSION: "v25.0",
  META_WHATSAPP_PHONE_NUMBER_ID: "123",
  META_WHATSAPP_BUSINESS_ACCOUNT_ID: "456",
  META_WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
  META_WHATSAPP_AUTH_TEMPLATE: "otp_test",
  UPSTASH_REDIS_REST_URL: "https://test.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "mock",
  RESEND_API_KEY: "fake",
  APP_BASE_URL: "https://example.org",
  EMAIL_FROM_ADDRESS: "otp@example.org",
  ORGANISER_EMAIL: "fake@example.org",
  RESEND_RPS: 50,
};
const pool = database(env);
pool.query = async (sql, args) => {
  const c = await pool.connect();
  try {
    return await c.query(sql, args);
  } finally {
    c.release();
  }
};
pool.connect = async () => {
  const ready = tail;
  let release;
  tail = new Promise((r) => (release = r));
  await ready;
  return { query: (s, p) => db.query(s, p), release };
};
const cache = new Map(),
  out = [],
  jobs = [];
let otp,
  wa = 0,
  em = 0;
globalThis.fetch = async (url, opts) => {
  const b = JSON.parse(opts.body);
  if (url.includes("upstash")) {
    const [command, k, v] = b;
    const cmd = command.toUpperCase();
    let result;
    if (cmd === "EVAL") result = 1;
    if (cmd === "SET") {
      assert.match(v, /^[0-9a-f]{64}$/);
      assert.deepEqual(b.slice(3, 5), ["nx", "px"]);
      assert.ok(b[5] > 0 && b[5] <= 600000);
      cache.set(k, v);
      result = "OK";
    }
    if (cmd === "DEL") result = +cache.delete(k);
    if (cmd === "GET") result = cache.get(k) ?? null;
    return Response.json({ result });
  }
  if (url.includes("facebook")) {
    otp = b.template.components[0].parameters[0].text;
    return Response.json({
      messaging_product: "whatsapp",
      messages: [{ id: "wamid." + ++wa }],
    });
  }
  if (!url.includes("resend")) throw Error("invalid provider");
  if (b.to[0] === env.ORGANISER_EMAIL) {
    out.push({ key: opts.headers["Idempotency-Key"], ...b });
    return Response.json({ id: "notice" + out.length });
  }
  assert.equal(
    b.to[0],
    em === 0
      ? "owner@example.org"
      : em === 1
        ? "assigned@example.org"
        : "shared@example.org",
  );
  otp = b.text.match(/\b\d{4}\b/)[0];
  return Response.json({ id: "mail" + ++em });
};
const h = makeHandler(env, undefined, undefined, false, (p) => jobs.push(p));
const cookies = {};
async function call(action, b = {}, status = 200) {
  const r = await h(
    new Request("https://example.org/api/fairy", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: Object.entries(cookies)
          .map((x) => x.join("="))
          .join("; "),
      },
      body: JSON.stringify({ action, ...b }),
    }),
  );
  for (const s of r.headers.getSetCookie()) {
    const [k, v] = s.split(";")[0].split("=");
    cookies[k] = v;
  }
  const o = await r.json();
  assert.equal(r.status, status, action + " " + o.error);
  await Promise.all(jobs.splice(0));
  return o;
}
try {
  await call("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await call("create", {
    name: "Test Guest",
    phone: "08030001234",
    email: "guest@example.org",
    allowA: 2,
    allowK: 1,
  });
  const letter = await call("open", { code });
  assert.equal(letter.guest.methods.email, "gu***@example.org");
  assert.equal(letter.venue, undefined);
  const first = await call("send", { code, channel: "whatsapp" }, 202);
  assert.equal((await call("open", { code })).pending.state, "sent");
  const receipt = {
    id: "wa-fail",
    message: "whatsapp:wamid.1",
    status: "failed",
  };
  await Promise.all([receive(pool, receipt), receive(pool, receipt)]);
  assert.equal((await call("open", { code })).pending.state, "failed");
  assert.equal(
    (await db.query("select count(*)::int n from fp_receipt")).rows[0].n,
    1,
  );
  await call("verify", { code, cid: first.cid, otp }, 403);
  await receive(pool, {
    id: "early",
    message: "email:mail1",
    status: "delivered",
  });
  const second = await call(
    "send",
    { code, channel: "email", email: "owner@example.org" },
    202,
  );
  assert.equal(
    (await call("open", { code })).pending.address,
    "ow***@example.org",
  );
  assert.equal(
    (await call("family")).guests[0].methods.email,
    "gu***@example.org",
  );
  await reconcile(pool);
  assert.equal((await call("family")).guests[0].receipt, "delivered");
  const result = await call("verify", { code, cid: second.cid, otp });
  assert.ok(result.success);
  assert.equal(
    (await call("family")).guests[0].methods.email,
    "ow***@example.org",
  );
  const payload = {
    code,
    version: 1,
    coming: true,
    adults: 1,
    kids: ["HiddenKid"],
    notes: "HiddenNotes",
  };
  const y = await call("rsvp", payload);
  assert.ok(y.ticket);
  assert.equal(y.venue, "");
  assert.equal(y.map, "");
  await call("rsvp", payload, 409);
  await call("rsvp", { ...payload, adults: 2, version: 2 });
  await call("rsvp", { ...payload, coming: false, version: 3 });
  await db.query("UPDATE fp_notice SET due=0 WHERE state='queued'");
  await drain(env, pool);
  await receive(pool, {
    id: "notify",
    message: "email:notice3",
    status: "delivered",
  });
  assert.equal((await call("family")).guests[0].notification, "delivered");
  assert.equal(out.length, 3);
  assert.equal(new Set(out.map((x) => x.key)).size, 3);
  assert.doesNotMatch(JSON.stringify(out), /HiddenKid|HiddenNotes|invite\//);
  assert.equal(
    (
      await db.query(
        "select count(*)::int n from fp_event where event->>'kind'='RSVP'",
      )
    ).rows[0].n,
    3,
  );
  assert.doesNotMatch(
    JSON.stringify((await db.query("select snapshot from fp_event")).rows),
    /pendingOtp|digest|challenge|messageId/,
  );
  const assigned = await call("create", {
    name: "Assigned Guest",
    emailAssigned: true,
    email: "assigned@example.org",
    allowA: 1,
    allowK: 0,
  });
  const fixed = { code: assigned.guest.code, channel: "email" };
  assert.equal((await call("open", fixed)).guest.emailAssigned, true);
  await call("send", { ...fixed, email: "other@example.org" }, 403);
  const challenge = await call("send", fixed, 202);
  assert.equal(challenge.address, "as***@example.org");
  const claimed = await call("verify", {
    code: fixed.code,
    cid: challenge.cid,
    otp,
  });
  assert.ok(claimed.success);
  const { group } = await call("createGroup", {
    capacity: 50,
    allowA: 2,
    allowK: 1,
  });
  const shared = { code: group.code };
  assert.equal((await call("open", shared)).guest.shared, true);
  const signup = await call(
    "send",
    {
      ...shared,
      name: "New Guest",
      phone: "08030001239",
      email: "shared@example.org",
      channel: "email",
    },
    202,
  );
  assert.equal((await call("family")).guests.length, 2);
  assert.equal((await call("open", shared)).pending.cid, signup.cid);
  const verified = await call("verify", { ...shared, cid: signup.cid, otp });
  assert.ok(verified.success);
  assert.equal(verified.guest.no, 3);
  assert.equal(
    (await call("open", shared)).personalCode,
    verified.personalCode,
  );
  assert.equal((await call("family")).groups[0].used, 1);
  await call("closeGroup", shared);
  assert.equal(
    (await call("open", shared)).personalCode,
    verified.personalCode,
  );
  assert.ok(
    (
      await call("rsvp", {
        code: verified.personalCode,
        version: 1,
        coming: true,
        adults: 1,
        kids: [],
        notes: "",
      })
    ).ticket,
  );
  assert.equal(
    (
      await db.query(
        "SELECT body->>'phone' AS phone FROM fp_guest WHERE id=$1",
        [verified.guest.id],
      )
    ).rows[0].phone,
    "+2348030001239",
  );
  await db.query(
    "UPDATE fp_shared SET body=jsonb_set(body,'{drafts}',$1::jsonb)",
    [
      JSON.stringify({
        stale: { pendingOtp: { end: 1 } },
        active: { pendingOtp: { end: Date.now() + 600000 } },
      }),
    ],
  );
  await reconcile(pool);
  const drafts = (
    await db.query("SELECT body->'drafts' AS remaining FROM fp_shared")
  ).rows[0].remaining;
  assert.deepEqual(Object.keys(drafts), ["active"]);
  console.log(
    "Offline connected test OK",
    out.map((m) => m.subject),
  );
} catch (e) {
  console.log(e.message);
  throw e;
} finally {
  await db.close();
}
