import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { localStore } from "../scripts/local.js";
import { makeHandler } from "../server/handler.js";
import { emailIssues } from "../scripts/check-email.js";
import { channels, providers } from "../server/delivery.js";

const secret = () => randomBytes(32).toString("hex");
function fixture() {
  return {
    SESSION_SECRET: secret(),
    OTP_HASH_SECRET: secret(),
    BRIDGE_SECRET: secret(),
    GATE_PIN: String(randomInt(100000, 1000000)),
    FAMILY_KEY: secret(),
    DATABASE_URL: "postgresql://example.invalid/test",
    UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: secret(),
    GOOGLE_SCRIPT_URL: "https://script.google.com/macros/s/example/exec",
    INVITE_EXPIRES_AT: new Date(Date.now() + 86400000).toISOString(),
    RESEND_API_KEY: secret(),
    EMAIL_FROM_NAME: "Test Post",
    EMAIL_FROM_ADDRESS: "test@example.org",
    APP_BASE_URL: "https://example.org",
    WHATSAPP_VERIFICATION_ENABLED: "false",
  };
}

test("Email preflight lists only invalid variable names and never contacts a service", (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("unexpected network access"),
  );
  const env = fixture();
  assert.deepEqual(emailIssues(env), []);
  assert.deepEqual(channels(env), { whatsapp: false, email: true });
  for (const key of Object.keys(env).filter(
    (k) => !["WHATSAPP_VERIFICATION_ENABLED", "EMAIL_FROM_NAME"].includes(k),
  )) {
    const config = { ...env };
    delete config[key];
    assert.deepEqual(emailIssues(config), [key]);
  }
  assert.deepEqual(
    emailIssues({ ...env, OTP_HASH_SECRET: env.SESSION_SECRET }),
    ["OTP_HASH_SECRET"],
  );
  assert.deepEqual(
    emailIssues({
      ...env,
      EMAIL_FROM_NAME: "Name\r\nOther",
      EMAIL_VERIFICATION_ENABLED: "false",
    }),
    ["EMAIL_FROM_NAME", "EMAIL_VERIFICATION_ENABLED"],
  );
  assert.equal(
    channels({ ...env, APP_BASE_URL: "http://bad.invalid" }).email,
    false,
  );
});

function browser(handler) {
  const cookies = new Map();
  return async (action, body = {}, status = 200) => {
    const r = await handler(
      new Request("https://example.org/api/fairy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
        },
        body: JSON.stringify({ action, ...body }),
      }),
    );
    for (const cookie of r.headers.getSetCookie()) {
      const [k, v] = cookie.split(";")[0].split("=");
      cookies.set(k, v);
    }
    assert.equal(r.status, status, action);
    return r.json();
  };
}
async function setup(t) {
  const env = {
    ...fixture(),
    OTP_EXPIRY_SECONDS: "15",
    OTP_RESEND_COOLDOWN_SECONDS: "120",
  };
  const mail = new Map();
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(opts.method, "POST");
    assert.ok(opts.headers.Authorization === "Bearer " + env.RESEND_API_KEY);
    const m = JSON.parse(opts.body);
    assert.equal(
      m.from,
      env.EMAIL_FROM_NAME + " <" + env.EMAIL_FROM_ADDRESS + ">",
    );
    assert.equal(m.to.length, 1);
    const code = m.text.match(/^\d{4}$/m)[0];
    assert.match(m.text, /10 minutes.*only once/);
    assert.ok(m.html.includes(">" + code + "</td>"));
    assert.ok(m.html.includes(env.APP_BASE_URL + "/a/icon.png"));
    assert.ok(!m.html.includes("<Test>"));
    const cid = opts.headers["Idempotency-Key"].replace(/^verify\//, "");
    assert.ok(!mail.has(cid));
    mail.set(cid, { code, to: m.to[0] });
    return Response.json({ id: secret() });
  });
  const handler = makeHandler(env, localStore());
  const staff = browser(handler);
  await staff("login", { role: "family", key: env.FAMILY_KEY });
  async function create(i) {
    const email = "guest" + i + "@example.org";
    const {
      guest: { code },
    } = await staff("create", {
      name: "<Test> Family " + i,
      email,
      allowA: 2,
      allowK: 1,
    });
    const call = browser(handler);
    await call("open", { code });
    const send = async (resend, status) =>
      call("send", { code, channel: "email", resend }, status);
    const verify = async (cid, status, otp = mail.get(cid).code) =>
      call("verify", { code, cid, otp }, status);
    return { email, send, verify };
  }
  return { create, mail };
}
test("Email resend is allowed at 60 seconds, invalidates its predecessor and expires at 10 minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { create } = await setup(t);
  const guest = await create(1);
  const first = await guest.send();
  assert.equal(first.state, "sent");
  assert.equal(first.expiresIn, 600);
  assert.equal(first.resendAfter, 60);
  t.mock.timers.tick(59999);
  await guest.send(first.cid, 429);
  t.mock.timers.tick(1);
  const second = await guest.send(first.cid);
  assert.notEqual(first.cid, second.cid);
  await guest.verify(first.cid, 403);
  const other = await create(2);
  const third = await other.send();
  t.mock.timers.tick(599999);
  assert.ok((await guest.verify(second.cid)).success);
  await guest.verify(second.cid, 409);
  t.mock.timers.tick(1);
  await other.verify(third.cid, 403);
});
test("Parallel Resend deliveries use isolated recipients, proofs and single-use challenges", async (t) => {
  const { create, mail } = await setup(t);
  const guests = await Promise.all(
    Array.from({ length: 12 }, (_, i) => create(i)),
  );
  const sent = await Promise.all(guests.map((g) => g.send()));
  assert.equal(mail.size, guests.length);
  assert.equal(new Set(sent.map((s) => s.cid)).size, guests.length);
  await Promise.all(
    guests.map(async (g, i) => {
      const { cid, state, ...publicData } = sent[i];
      assert.equal(state, "sent");
      assert.equal(mail.get(cid).to, g.email);
      assert.doesNotMatch(
        JSON.stringify(publicData),
        /guest\d+@|digest|proof|otp|RESEND_API_KEY/i,
      );
      await g.verify(sent[(i + 1) % sent.length].cid, 403);
      assert.ok((await g.verify(cid)).success);
      await g.verify(cid, 409);
    }),
  );
});

test("The production handler rejects test delivery and requires Resend acceptance", async (t) => {
  const env = fixture();
  assert.throws(
    () => makeHandler(env, undefined, { terminal: () => {} }),
    /test store/,
  );
  const responses = [
    Response.json({ error: "rejected" }, { status: 403 }),
    Response.json({ id: " " }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  const target = {
    first: "Test",
    destination: "test@example.org",
    cid: secret(),
  };
  const code = String(randomInt(1000, 10000));
  await assert.rejects(
    providers.email(target, code, env, 600),
    /Delivery unavailable/,
  );
  await assert.rejects(
    providers.email(target, code, env, 600),
    /Invalid mail response/,
  );
  assert.equal(responses.length, 0);
});

test("Guest opening does not depend on venue, staff, Google or OTP delivery settings", async () => {
  const { SESSION_SECRET, DATABASE_URL, INVITE_EXPIRES_AT } = fixture();
  const core = { SESSION_SECRET, DATABASE_URL, INVITE_EXPIRES_AT };
  const open = { code: "invalid" };
  // Invalid tokens can be checked without connecting to a database.
  const request = browser(makeHandler(core));
  assert.deepEqual(await request("open", open), { locked: true });
  for (const field of Object.keys(core)) {
    const broken = browser(makeHandler({ ...core, [field]: "" }));
    await broken("open", open, 503);
  }
  for (const action of ["send", "verify"]) {
    await request(action, open, 503);
    await request(action, { ...open, role: "family" }, 503);
    for (const field of [
      "OTP_HASH_SECRET",
      "UPSTASH_REDIS_REST_TOKEN",
      "UPSTASH_REDIS_REST_URL",
    ]) {
      const broken = browser(makeHandler({ ...fixture(), [field]: "" }));
      await broken(action, { ...open, role: "family" }, 503);
    }
  }
  const expired = browser(
    makeHandler({
      ...core,
      INVITE_EXPIRES_AT: new Date(Date.now() - 1000).toISOString(),
    }),
  );
  assert.deepEqual(
    await expired("open", { code: randomBytes(18).toString("hex") }),
    { locked: true },
  );
});
