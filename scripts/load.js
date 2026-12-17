import { providers } from "../server/delivery.js";
// Offline only. Every scenario uses a fresh store, simulated provider timings and isolated cookies.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { localStore } from "./local.js";
import { makeHandler } from "../server/handler.js";
import { pathToFileURL } from "node:url";
export const cases = [
  "whatsapp",
  "email",
  "mixed",
  "switch",
  "wrong",
  "expired",
  "duplicate",
  "slow",
  "failed",
  "emailFailure",
  "throttle",
  "dbFailure",
];
const now = () => performance.now();
const quantile = (values, q) =>
  Math.round(values.sort((a, b) => a - b)[Math.ceil(q * values.length) - 1]);
const secret = () => randomBytes(32).toString("hex");
function browser(handler, ip) {
  const cookies = {};
  return async (action, body = {}, expected = 200) => {
    const headers = {
      "Content-Type": "application/json",
      "x-vercel-forwarded-for": ip,
      cookie: Object.entries(cookies)
        .map((kv) => kv.join("="))
        .join("; "),
    };
    const res = await handler(
      new Request("https://test.invalid/api/fairy", {
        method: "POST",
        headers,
        body: JSON.stringify({ action, ...body }),
      }),
    );
    for (const cookie of res.headers.getSetCookie()) {
      const [key, value] = cookie.split(";")[0].split("=");
      cookies[key] = value;
    }
    assert.equal(
      res.status,
      expected,
      action + " unexpected HTTP status " + res.status,
    );
    return res.json();
  };
}
export async function scenario(n, mode, store = localStore()) {
  const env = {
    SESSION_SECRET: secret(),
    OTP_HASH_SECRET: secret(),
    GATE_PIN: "137605",
    FAMILY_KEY: secret(),
  };
  const inbox = new Map(),
    jobs = new Set(),
    ack = [],
    delivery = [],
    complete = [],
    save = [],
    recoveries = new Set();
  let deliveries = 0,
    offset = 0;
  const realNow = Date.now,
    originalFetch = globalThis.fetch,
    attempts = new Map();
  if (mode === "throttle")
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://api.resend.com/emails");
      const key = options.headers["Idempotency-Key"];
      if (!attempts.has(key)) {
        attempts.set(key, options.body);
        return Response.json({}, { status: 429 });
      }
      assert.equal(attempts.get(key), options.body);
      return Response.json({ id: key });
    };
  Date.now = () => realNow() + offset;
  try {
    const provider = {
      async terminal(t, otp) {
        deliveries++;
        await delay(mode === "slow" ? 1500 : 10);
        if (mode === "throttle") {
          // Exercise the actual HTTP retry path with a private 429 responder, no external messages.
          await providers.email(
            t,
            otp,
            {
              APP_BASE_URL: "https://test.invalid",
              RESEND_API_KEY: "mock",
              EMAIL_FROM_ADDRESS: "test@example.org",
            },
            600,
          );
        }
        if (
          (mode === "failed" && t.channel === "whatsapp") ||
          (mode === "emailFailure" && t.channel === "email")
        )
          throw Error("Simulated outage");
        inbox.set(t.cid, { otp, destination: t.destination, time: now() });
      },
    };
    const handler = makeHandler(
      env,
      (cmd, env) => {
        if (
          mode === "dbFailure" &&
          cmd.action === "rsvp" &&
          !recoveries.has(cmd.code)
        ) {
          recoveries.add(cmd.code);
          throw Error("Simulated outage");
        }
        return store(cmd, env);
      },
      provider,
      false,
      (p) => {
        jobs.add(p);
        p.finally(() => jobs.delete(p));
      },
    );
    const family = browser(handler, "staff");
    await family("login", { role: "family", key: env.FAMILY_KEY });
    const records = await Promise.all(
      Array.from({ length: n }, async (_, i) => {
        const phone = "+234803" + String(i + 1200000),
          email = "person" + i + "@example.org";
        const { guest } = await family("create", {
          name: "Person " + i,
          phone,
          email,
          allowA: 2,
          allowK: 2,
        });
        const client = browser(handler, "192.0.2." + (i + 1));
        const channel =
          mode === "email" ||
          mode === "throttle" ||
          mode === "emailFailure" ||
          (mode === "mixed" && i % 2)
            ? "email"
            : "whatsapp";
        return {
          i,
          phone,
          email,
          client,
          channel,
          code: guest.code,
          id: guest.id,
        };
      }),
    );
    const start = now();
    async function send(r, channel, duplicate = false) {
      const at = now(),
        payload = {
          code: r.code,
          channel,
        };
      const response = r.client("send", payload, 202);
      const dup = duplicate ? r.client("send", payload, 429) : null;
      const result = await response;
      ack.push(now() - at);
      if (dup) await dup;
      r.cid = result.cid;
      r.channel = channel;
      r.sent = at;
    }
    await Promise.all(
      records.map(async (r) => {
        const opened = await r.client("open", { code: r.code });
        assert.equal(opened.guest.name, "Person " + r.i);
        await send(r, r.channel, mode === "duplicate");
      }),
    );
    await Promise.all([...jobs]);
    if (mode === "expired") offset += 601000;
    await Promise.all(
      records.map(async (r, i) => {
        const { client, code, cid } = r;
        const receipt = inbox.get(cid);
        if (mode === "failed" || mode === "emailFailure")
          assert.equal(
            (await client("open", { code })).pending.state,
            "failed",
          );
        else {
          assert.ok(receipt);
          assert.equal(
            receipt.destination,
            r[r.channel === "email" ? "email" : "phone"],
          );
          delivery.push(receipt.time - r.sent);
          if (mode === "expired")
            await client("verify", { code, cid, otp: receipt.otp }, 403);
          if (mode === "wrong")
            await client("verify", {
              code,
              cid,
              otp: String((Number(receipt.otp) + 1) % 10000).padStart(4, "0"),
            }).then((r) => assert.equal(r.invalid, true));
          if (n > 1 && mode === "mixed") {
            const other = records[(i + 1) % n];
            await client(
              "verify",
              { code, cid: other.cid, otp: inbox.get(other.cid).otp },
              403,
            );
          }
        }
        if (["switch", "expired", "failed", "emailFailure"].includes(mode)) {
          await send(r, mode === "emailFailure" ? "whatsapp" : "email");
          if (receipt)
            await client("verify", { code, cid, otp: receipt.otp }, 403);
        }
      }),
    );
    await Promise.all([...jobs]);
    await Promise.all(
      records.map(async (r) => {
        const { client, code, cid } = r,
          receipt = inbox.get(cid);
        assert.equal(
          receipt.destination,
          r.channel === "email" ? r.email : r.phone,
        );
        if (["switch", "expired", "failed", "emailFailure"].includes(mode))
          delivery.push(receipt.time - r.sent);
        const result = await client("verify", { code, cid, otp: receipt.otp });
        assert.equal(result.guest.id, r.id);
        const then = now();
        const payload = {
          code,
          version: result.guest.version,
          coming: true,
          adults: 1,
          kids: [],
          notes: "",
        };
        if (mode === "dbFailure") await client("rsvp", payload, 503);
        const saved = await client("rsvp", payload);
        save.push(now() - then);
        if (mode === "duplicate") await client("rsvp", payload, 409);
        assert.ok(saved.ticket);
        complete.push(now() - start);
      }),
    );
    const { guests } = await family("family");
    assert.equal(guests.length, n);
    assert.equal(new Set(guests.map((g) => g.id)).size, n);
    assert.equal(deliveries, ack.length);
    if (mode === "throttle") assert.equal(attempts.size, n);
    for (const g of guests) {
      assert.ok(g.device && g.rsvp.coming);
      assert.equal(g.verifiedVia, records.find((r) => r.id === g.id).channel);
    }
    return {
      n,
      mode,
      requests: ack.length,
      ack95: quantile(ack, 0.95),
      ackMax: quantile(ack, 1),
      delivery95: quantile(delivery, 0.95),
      deliveryMax: quantile(delivery, 1),
      save95: quantile(save, 0.95),
      saveMax: quantile(save, 1),
      rsvp95: quantile(complete, 0.95),
      rsvpMax: quantile(complete, 1),
    };
  } finally {
    Date.now = realNow;
    globalThis.fetch = originalFetch;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const n of [2, 5, 50, 100])
    for (const mode of cases)
      console.log(JSON.stringify(await scenario(n, mode)));
}
