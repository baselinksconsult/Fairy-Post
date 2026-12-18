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
      allowA: 2,
      allowK: 1,
    });
    const call = browser(handler);
    await call("open", { code });
    const send = async (resend, status) =>
      call(
        "send",
        { code, channel: "email", resend, email: resend ? undefined : email },
        status,
      );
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

test("Unclaimed letters accept the guest's own email and bind only after verification", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const env = fixture(),
    sent = [];
  const handler = makeHandler(env, localStore(), {
    terminal: (target, otp) => sent.push({ ...target, otp }),
  });
  const family = browser(handler),
    guest = browser(handler),
    other = browser(handler);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code, id },
  } = await family("create", {
    name: "Guest",
    allowA: 2,
    allowK: 0,
    email: "saved@example.org",
    phone: "08030001234",
  });
  const before = (await family("family")).guests[0].methods;
  assert.equal((await guest("open", { code })).guest.canEnterEmail, true);
  const request = { code, channel: "email" };
  await guest("send", { ...request, email: "bad" }, 400);
  const first = await guest("send", {
    ...request,
    email: " Typo@Example.org ",
  });
  assert.equal(sent[0].destination, "typo@example.org");
  assert.equal(
    (await guest("open", { code })).pending.address,
    "ty***@example.org",
  );
  assert.equal((await other("open", { code })).pending, undefined);
  assert.deepEqual((await family("family")).guests[0].methods, before);
  const own = { ...request, email: "own@example.org" };
  await guest("send", { ...own, resend: first.cid }, 400);
  await guest("send", own, 429);
  t.mock.timers.tick(60000);
  const second = await guest("send", own);
  assert.equal(sent[1].destination, own.email);
  await guest("verify", { code, cid: first.cid, otp: sent[0].otp }, 403);
  const proof = { code, cid: second.cid, otp: sent[1].otp };
  await other("verify", proof, 403);
  const claimed = await guest("verify", proof);
  assert.ok(claimed.guest.device);
  assert.deepEqual(claimed.guest.methods, {
    ...before,
    email: "ow***@example.org",
  });
  assert.equal((await other("open", { code })).locked, true);
  await other("send", own, 403);
  await guest("verify", proof, 409);
  const row = (await family("family")).guests[0];
  await family(
    "contact",
    { id, version: row.version, email: "changed@example.org" },
    403,
  );
  const replacement = (await family("reset", { id })).guest.code;
  assert.equal((await guest("open", { code })).locked, true);
  await other("open", { code: replacement });
  await other(
    "send",
    { ...request, code: replacement, email: "changed@example.org" },
    403,
  );
  await other("send", { ...own, code: replacement }, 429);
  t.mock.timers.tick(60000);
  await other("send", { ...own, code: replacement });
  assert.equal(sent[2].destination, own.email);
});

test("The family email switch fixes delivery for this letter only, including resend and reset", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const env = fixture(),
    sent = [];
  const handler = makeHandler(env, localStore(), {
    terminal: (target, otp) => sent.push({ ...target, otp }),
  });
  const family = browser(handler),
    guest = browser(handler),
    other = browser(handler);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  const form = { name: "Guest", allowA: 1, allowK: 0 };
  const fixed = { ...form, emailAssigned: true };
  for (const email of [undefined, "", "invalid"])
    await family("create", { ...fixed, email }, 400);
  const email = "private@example.org";
  const {
    guest: { id, code },
  } = await family("create", { ...fixed, email });
  const opened = await guest("open", { code });
  assert.equal(opened.guest.emailAssigned, true);
  assert.equal(opened.guest.canEnterEmail, false);
  assert.equal(opened.guest.methods.email, "pr***@example.org");
  assert.ok(!JSON.stringify(opened).includes(email));
  const request = { code, channel: "email" };
  await guest("send", { ...request, email: "other@example.org" }, 403);
  await guest("send", { code, channel: "whatsapp" }, 403);
  assert.equal(sent.length, 0);
  const first = await guest("send", request);
  assert.equal(sent[0].destination, email);
  t.mock.timers.tick(60000);
  const second = await guest("send", { ...request, resend: first.cid });
  assert.equal(sent[1].destination, email);
  await guest("verify", { code, cid: second.cid, otp: sent[1].otp });
  assert.equal((await other("open", { code })).locked, true);
  const replacement = (await family("reset", { id })).guest.code;
  assert.ok((await other("open", { code: replacement })).guest.emailAssigned);
  await other(
    "send",
    { ...request, code: replacement, email: "other@example.org" },
    403,
  );
  t.mock.timers.tick(60000);
  await other("send", { ...request, code: replacement });
  assert.equal(sent[2].destination, email);
  const next = (await family("create", form)).guest;
  assert.equal(next.emailAssigned, false);
  assert.equal(
    (await guest("open", { code: next.code })).guest.canEnterEmail,
    true,
  );
  await guest("send", { code: next.code, channel: "email" }, 400);
  await guest("send", {
    code: next.code,
    channel: "email",
    email: "own@example.org",
  });
  assert.equal(sent[3].destination, "own@example.org");
});
