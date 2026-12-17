import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { webhook } from "../server/webhooks.js";
import { notificationEmail } from "../server/email.js";
import { providers } from "../server/delivery.js";
import { makeHandler } from "../server/handler.js";
import { localStore } from "../scripts/local.js";
import { throttle } from "../server/otp.js";
const env = {
  SESSION_SECRET: "q".repeat(40),
  OTP_HASH_SECRET: "o".repeat(40),
  FAMILY_KEY: "private-test-key",
  GATE_PIN: "125491",
  META_APP_SECRET: "fake-app-secret",
  META_WHATSAPP_PHONE_NUMBER_ID: "123",
  META_WHATSAPP_BUSINESS_ACCOUNT_ID: "456",
  META_WHATSAPP_WEBHOOK_VERIFY_TOKEN: "challenge",
};
const url = "https://example.org/api/webhooks/";
function post(body, headers) {
  return new Request(url, { method: "POST", body, headers });
}
test("WhatsApp GET verification, signed status batches and untrusted senders", async () => {
  const save = [],
    hook = (req) => webhook("whatsapp", req, env, (e) => save.push(e));
  const query = new Request(
    url +
      "whatsapp?hub.mode=subscribe&hub.challenge=42&hub.verify_token=challenge",
  );
  assert.equal(await (await hook(query)).text(), "42");
  assert.equal(
    (
      await hook(
        new Request(url + "whatsapp?hub.mode=subscribe&hub.challenge=42"),
      )
    ).status,
    403,
  );
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "456",
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "123" },
              statuses: [
                { id: "wamid.1", status: "failed" },
                { id: "wamid.2", status: "delivered" },
              ],
            },
          },
        ],
      },
    ],
  });
  const headers = {
    "x-hub-signature-256":
      "sha256=" +
      createHmac("sha256", env.META_APP_SECRET).update(body).digest("hex"),
  };
  assert.equal((await hook(post(body + " ", headers))).status, 403);
  assert.equal((await hook(post(body, headers))).status, 200);
  assert.deepEqual(
    save.map((x) => x.status),
    ["failed", "delivered"],
  );
  assert.equal(
    (
      await webhook(
        "whatsapp",
        post(body, headers),
        { ...env, META_WHATSAPP_PHONE_NUMBER_ID: "222" },
        () => assert.fail(),
      )
    ).status,
    200,
  );
});
test("Resend authenticates the raw body, signing timestamp and message id", async () => {
  const key = randomBytes(32),
    e = { RESEND_WEBHOOK_SECRET: "whsec_" + key.toString("base64") };
  const save = [],
    hook = (req) => webhook("resend", req, e, (r) => save.push(r));
  for (const type of [
    "delivered",
    "bounced",
    "complained",
    "failed",
    "delivery_delayed",
    "suppressed",
  ]) {
    const body = JSON.stringify({
      type: "email." + type,
      data: { email_id: "mail1", subject: "sensitive" },
    });
    const headers = (t) => ({
      "svix-timestamp": String(t),
      "svix-id": "msg_" + type,
      "svix-signature":
        "v1,bad v1," +
        createHmac("sha256", key)
          .update("msg_" + type + "." + t + "." + body)
          .digest("base64"),
    });
    const now = Math.floor(Date.now() / 1000);
    assert.equal((await hook(post(body, headers(now - 360)))).status, 403);
    assert.equal((await hook(post(body + " ", headers(now)))).status, 403);
    assert.equal((await hook(post(body, headers(now)))).status, 200);
  }
  assert.equal(save.length, 6);
  assert.doesNotMatch(JSON.stringify(save), /sensitive/);
});
test("Organiser emails only include registration details and Lagos time", () => {
  for (const [type, label] of [
    ["confirmed", "New RSVP"],
    ["updated", "Updated RSVP"],
    ["declined", "Declined invitation"],
  ]) {
    const m = notificationEmail(
      {
        type,
        no: 2,
        name: "Ola & Ada",
        method: "email",
        children: 2,
        adults: 1,
        at: Date.UTC(2026, 11, 10, 12),
        notes: "private",
        code: "secret",
        kids: ["Jane"],
      },
      "https://example.org",
    );
    assert.equal(m.subject, label + " — Ola & Ada");
    assert.match(m.text, /13:00:00 WAT/);
    assert.match(m.html, /Ola &amp; Ada/);
    assert.match(m.text, /Total Attending: 3/);
    assert.doesNotMatch(JSON.stringify(m), /private|secret|Jane|invite\//);
  }
});
test("Pacing respects retries and Resend reuses its key. Ambiguous WhatsApp sends stop", async (t) => {
  const attempts = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    attempts.push(opts);
    if (url.includes("facebook")) throw Error("network");
    return attempts.length === 1
      ? Response.json({}, { status: 429 })
      : Response.json({ id: "accepted" });
  });
  const target = { destination: "a@example.org", first: "Ada", cid: "id1" };
  assert.equal(
    await providers.email(
      target,
      "0001",
      {
        APP_BASE_URL: "https://example.org",
        RESEND_API_KEY: "local",
        EMAIL_FROM_ADDRESS: "a@example.org",
      },
      600,
    ),
    "accepted",
  );
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].body, attempts[1].body);
  assert.equal(attempts[0].headers["Idempotency-Key"], "verify/id1");
  await assert.rejects(
    providers.whatsapp({ ...target, destination: "+2348030001234" }, "0001", {
      META_WHATSAPP_ACCESS_TOKEN: "x",
    }),
  );
  assert.equal(attempts.length, 3);
});
test("Shared throttle fails closed when the remote service fails or the budget runs out", async (t) => {
  const e = {
    UPSTASH_REDIS_REST_URL: "https://fake.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "test",
  };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++calls === 1
      ? Response.json({ result: 31 })
      : Response.json({}, { status: 503 }),
  );
  await assert.rejects(throttle(e, "ip", "send"), { status: 429 });
  await assert.rejects(throttle(e, "ip", "send"));
});
test("Auth paths, flags, masked responses, switch, replay and disabled channels", async () => {
  const codes = [],
    cfg = { ...env, WHATSAPP_VERIFICATION_ENABLED: "false" };
  const h = makeHandler(cfg, localStore(), {
    terminal: (t, c) => codes.push(c),
  });
  const cookies = {};
  async function call(data, status = 200, path = "fairy") {
    const res = await h(
      new Request("https://example.org/api/" + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: Object.entries(cookies)
            .map((kv) => kv.join("="))
            .join("; "),
        },
        body: JSON.stringify(data),
      }),
    );
    for (const s of res.headers.getSetCookie()) {
      const [k, v] = s.split(";")[0].split("=");
      cookies[k] = v;
    }
    assert.equal(res.status, status);
    return res.json();
  }
  await call({ action: "login", role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await call({
    action: "create",
    name: "Ana",
    allowA: 1,
    allowK: 0,
    email: "ana@example.org",
    phone: "08030001234",
  });
  const open = () => call({ action: "open", code });
  assert.deepEqual((await open()).guest.methods, {
    email: "an***@example.org",
  });
  const arg = { invitationToken: code, channel: "whatsapp" };
  await call(arg, 400, "auth/send-otp");
  cfg.EMAIL_VERIFICATION_ENABLED = "false";
  assert.deepEqual((await open()).guest.methods, {});
  cfg.EMAIL_VERIFICATION_ENABLED = "true";
  cfg.WHATSAPP_VERIFICATION_ENABLED = "true";
  const first = await call(arg, 200, "auth/send-otp");
  assert.equal(first.maskedDestination, "+234 803 *** 1234");
  assert.equal(first.expiresIn, 600);
  assert.equal(first.resendAfter, 60);
  await call(
    { ...arg, challengeId: first.challengeId },
    429,
    "auth/resend-otp",
  );
  const last = await call(
    { ...arg, channel: "email", challengeId: first.challengeId },
    200,
    "auth/switch-channel",
  );
  const check = (challengeId, code, status) =>
    call(
      { invitationToken: arg.invitationToken, challengeId, code },
      status,
      "auth/verify-otp",
    );
  await check(first.challengeId, codes[0], 403);
  assert.ok((await check(last.challengeId, codes[1], 200)).success);
  await check(last.challengeId, codes[1], 409);
});
test("Meta rate limit retries once with the original code, rejects invalid acceptance", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    seen.push(opts.body);
    if (seen.length === 1)
      return Response.json({ error: { code: 130429 } }, { status: 429 });
    if (seen.length === 2)
      return Response.json({
        messaging_product: "whatsapp",
        messages: [{ id: "wamid.AB" }],
      });
    return Response.json({ messages: [{}] });
  });
  const send = () =>
    providers.whatsapp({ destination: "+2348030001234" }, "0123", {
      META_WHATSAPP_ACCESS_TOKEN: "fake",
    });
  assert.equal(await send(), "wamid.AB");
  assert.equal(seen[0], seen[1]);
  await assert.rejects(send());
  assert.equal(seen.length, 3);
});
test("Sender preflight requires the assigned number and approved authentication translation", async () => {
  const { inspectMeta } = await import("../scripts/check-meta.js");
  const cfg = {
    ...env,
    META_GRAPH_API_VERSION: "v25.0",
    META_WHATSAPP_ACCESS_TOKEN: "test",
    META_WHATSAPP_AUTH_TEMPLATE: "auth_login",
    META_WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
  };
  let status = "PENDING";
  const read = async (url) =>
    Response.json({
      data: url.pathname.endsWith("/phone_numbers")
        ? [
            {
              id: "123",
              code_verification_status: "VERIFIED",
              status: "CONNECTED",
            },
          ]
        : [
            {
              name: "auth_login",
              language: "en_US",
              category: "AUTHENTICATION",
              status,
              components: [
                {
                  type: "BUTTONS",
                  buttons: [{ type: "OTP", otp_type: "COPY_CODE" }],
                },
              ],
            },
          ],
    });
  assert.equal((await inspectMeta(cfg, read)).authenticationApproved, false);
  status = "APPROVED";
  assert.ok(Object.values(await inspectMeta(cfg, read)).every(Boolean));
});
