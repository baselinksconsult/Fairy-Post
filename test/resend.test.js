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

function browser(handler, ip = "127.0.0.1") {
  const cookies = new Map();
  return async (action, body = {}, status = 200) => {
    const r = await handler(
      new Request("https://example.org/api/fairy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-vercel-forwarded-for": ip,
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

test("Shared registration isolates visitors and awards the final place only once", async (t) => {
  const env = fixture(),
    sent = [];
  const handler = makeHandler(env, localStore(), {
    terminal: (target, otp) => sent.push({ ...target, otp }),
  });
  const family = browser(handler),
    visitor = browser(handler);
  const form = { capacity: 1, allowA: 2, allowK: 1 };
  await visitor("createGroup", form, 401);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  await family("createGroup", { ...form, capacity: 0 }, 400);
  const {
    group: { code },
  } = await family("createGroup", form);
  const first = browser(handler),
    second = browser(handler);
  const input = {
    code,
    name: "Guest One",
    email: "one@example.org",
    phone: "08030001234",
    channel: "email",
  };
  await first("open", { code });
  await second("open", { code });
  for (const field of ["phone", "email", "name"])
    await first("send", { ...input, [field]: "" }, 400);
  const a = await first("send", input);
  assert.equal((await second("open", { code })).pending, undefined);
  const b = await second("send", {
    ...input,
    name: "Guest Two",
    email: "two@example.org",
    phone: "08030001235",
  });
  assert.equal((await first("open", { code })).pending.cid, a.cid);
  assert.equal((await family("family")).guests.length, 0);
  assert.ok(!JSON.stringify(await family("family")).includes("Guest One"));
  await first("verify", { code, cid: b.cid, otp: sent[1].otp }, 403);
  const wins = await Promise.all([
    first("verify", { code, cid: a.cid, otp: sent[0].otp }),
    second("verify", { code, cid: b.cid, otp: sent[1].otp }),
  ]);
  assert.equal(wins.filter((w) => w.registrationClosed).length, 1);
  const index = wins.findIndex((w) => w.success),
    win = wins[index],
    owner = [first, second][index];
  assert.equal(win.guest.allowA, 2);
  assert.equal(win.guest.allowK, 1);
  assert.equal(
    (await visitor("open", { code: win.personalCode })).locked,
    true,
  );
  assert.equal((await owner("open", { code })).personalCode, win.personalCode);
  assert.equal((await visitor("open", { code })).registrationClosed, true);
  const state = await family("family");
  assert.equal(state.guests.length, 1);
  assert.equal(state.groups[0].used, 1);
  assert.ok(!JSON.stringify(state).includes("drafts"));
  const replacement = (await family("reset", { id: win.guest.id })).guest.code;
  assert.notEqual(replacement, win.personalCode);
  assert.equal((await owner("open", { code })).locked, true);
  assert.equal((await owner("open", { code: win.personalCode })).locked, true);
});
test("Shared link closure retires unfinished signups, preserves verified guests and blocks duplicates", async (t) => {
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
    group: { code },
  } = await family("createGroup", { capacity: 50, allowA: 1, allowK: 0 });
  const input = {
    code,
    channel: "email",
    name: "First",
    email: "first@example.org",
    phone: "08030001234",
  };
  await guest("open", { code });
  const a = await guest("send", input);
  await guest("send", { code, channel: "email", resend: a.cid }, 429);
  t.mock.timers.tick(60000);
  const next = await guest("send", { code, channel: "email", resend: a.cid });
  await guest("verify", { code, cid: a.cid, otp: sent[0].otp }, 403);
  const win = await guest("verify", { code, cid: next.cid, otp: sent[1].otp });
  await other("open", { code });
  const dup = await other("send", { ...input, email: "other@example.org" });
  await other("verify", { code, cid: dup.cid, otp: sent[2].otp }, 409);
  await other("closeGroup", { code }, 401);
  await family("closeGroup", { code });
  assert.equal((await other("open", { code })).registrationClosed, true);
  assert.equal((await guest("open", { code })).personalCode, win.personalCode);
  assert.ok((await guest("open", { code: win.personalCode })).guest.device);
  assert.equal((await family("family")).guests.length, 1);
});

test("One shared link supports 50 independent email verifications and rejects the 51st browser", async () => {
  const env = fixture(),
    proofs = new Map();
  const handler = makeHandler(env, localStore(), {
    terminal: (target, otp) => proofs.set(target.destination, otp),
  });
  const family = browser(handler);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  const {
    group: { code },
  } = await family("createGroup", { capacity: 50, allowA: 2, allowK: 2 });
  const guests = Array.from({ length: 50 }, (_, i) => ({
    call: browser(handler, "192.0.2." + (i + 1)),
    name: "Test Guest " + i,
    email: "test" + i + "@example.org",
    phone: "0803000" + String(1000 + i),
  }));
  await Promise.all(
    guests.map(async (x) => {
      await x.call("open", { code });
      const result = await x.call("send", {
        name: x.name,
        email: x.email,
        phone: x.phone,
        code,
        channel: "email",
      });
      x.cid = result.cid;
    }),
  );
  assert.equal(proofs.size, 50);
  assert.equal((await family("family")).guests.length, 0);
  const letters = await Promise.all(
    guests.map(async (x) => {
      const verified = await x.call("verify", {
        code,
        cid: x.cid,
        otp: proofs.get(x.email),
      });
      assert.equal(verified.guest.name, x.name);
      assert.ok(verified.personalCode);
      return verified.personalCode;
    }),
  );
  assert.equal(new Set(letters).size, 50);
  assert.equal((await family("family")).groups[0].used, 50);
  assert.equal(
    (await browser(handler)("open", { code })).registrationClosed,
    true,
  );
});

test("Family totals cross 61 with distinct shared registrations, edits and partial check-in", async () => {
  const env = fixture();
  let otp;
  const handler = makeHandler(env, localStore(), {
    terminal: (_, value) => {
      otp = value;
    },
  });
  const family = browser(handler);
  const gate = browser(handler);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  await gate("login", { role: "gate", key: env.GATE_PIN });
  const {
    group: { code },
  } = await family("createGroup", {
    capacity: 500,
    allowA: 2,
    allowK: 2,
  });
  const checkpoints = new Set([61, 62, 100, 200, 500]);
  const ids = new Set();
  for (let n = 1; n <= 500; n++) {
    const call = browser(
      handler,
      "192.0." + Math.floor(n / 250) + "." + ((n % 250) + 1),
    );
    await call("open", { code });
    const { cid } = await call("send", {
      name: "Synthetic Family " + n,
      email: "family" + n + "@example.org",
      phone: "0803000" + (1000 + n),
      code,
      channel: "email",
    });
    const { personalCode, guest } = await call("verify", { code, cid, otp });
    assert.equal(guest.no, n);
    ids.add(guest.id);
    if (n === 62) {
      const { totals } = await family("family");
      assert.equal(totals.registered, 62);
      assert.equal(totals.replied, 61);
    }
    const reply = {
      code: personalCode,
      version: guest.version,
      adults: 2,
      kids: ["Child"],
      coming: n !== 2,
      notes: "",
    };
    const saved = await call("rsvp", reply);
    if (n === 1) {
      await gate("admit", {
        id: guest.id,
        version: saved.guest.version,
        adults: 1,
        kids: [],
      });
    }
    if (n === 3) {
      await call("rsvp", { ...reply, version: saved.guest.version, adults: 1 });
    }
    if (!checkpoints.has(n)) continue;
    const { totals, guests, groups } = await family("family");
    assert.equal(groups[0].used, n);
    assert.equal(guests.length, n);
    assert.equal(ids.size, n);
    assert.deepEqual(new Set(guests.map((g) => g.id)), ids);
    assert.equal(new Set(guests.map((g) => g.code)).size, n);
    assert.deepEqual(totals, {
      registered: n,
      opened: n,
      replied: n,
      confirmed: n - 1,
      declined: 1,
      adults: 2 * (n - 1) - 1,
      children: n - 1,
      attendees: 3 * (n - 1) - 1,
      checkedIn: 1,
    });
  }
});

test("Only confirmed guests see the venue, even with organiser emails off", async () => {
  const env = {
    ...fixture(),
    VENUE_ADDRESS: "Test garden",
    VENUE_MAP: "https://maps.example.org/garden",
    ORGANISER_EMAIL: "team@example.org",
    ORGANISER_NOTIFICATIONS_ENABLED: "false",
  };
  const store = localStore();
  const notifications = [];
  const codes = [];
  const handle = makeHandler(
    env,
    (cmd) => {
      if (cmd.action === "rsvp") notifications.push(cmd.notify);
      return store(cmd);
    },
    { terminal: (target, otp) => codes.push(otp) },
  );
  const family = browser(handle);
  const guest = browser(handle);
  const other = browser(handle);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await family("create", {
    name: "Test Guest",
    allowA: 2,
    allowK: 1,
  });
  function hidden(data) {
    for (const field of ["venue", "map", "directions", "ticket"])
      assert.equal(data[field], undefined);
  }
  hidden(await guest("open", { code }));
  const { cid } = await guest("send", {
    code,
    channel: "email",
    email: "guest@example.org",
  });
  assert.equal(codes.length, 1);
  let data = await guest("verify", { code, cid, otp: codes[0] });
  hidden(data);
  for (const coming of [true, false, true]) {
    data = await guest("rsvp", {
      code,
      coming,
      adults: coming ? 1 : 0,
      kids: [],
      notes: "",
      version: data.guest.version,
    });
    for (const view of [data, await guest("open", { code })]) {
      if (coming) {
        assert.equal(view.venue, env.VENUE_ADDRESS);
        assert.equal(view.map, env.VENUE_MAP);
        assert.ok(view.ticket);
      } else hidden(view);
    }
    hidden(await other("open", { code }));
  }
  assert.deepEqual(notifications, [false, false, false]);
  assert.equal((await family("family")).guests[0].notification, "disabled");
  const { drain } = await import("../server/notifications.js");
  await drain(env, {
    query: () => assert.fail("unexpected organiser email work"),
  });
});

test("Name sign-in requires the verified email browser, including for shared links", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const env = fixture();
  let otp;
  const handler = makeHandler(env, localStore(), {
    terminal: (_, value) => {
      otp = value;
    },
  });
  const family = browser(handler),
    first = browser(handler),
    second = browser(handler),
    outsider = browser(handler);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  const name = "Amara  Rose";
  const {
    guest: { code, id },
  } = await family("create", { name, allowA: 2, allowK: 1 });
  const resume = (client, value = "  AMARA rose ") =>
    client("resume", { name: value });
  const locked = { locked: true };
  await first("open", { code });
  assert.deepEqual(await resume(first), locked);
  const a = await first("send", {
    code,
    channel: "email",
    email: "first@example.org",
  });
  assert.deepEqual(await resume(first), locked);
  const verified = await first("verify", { code, cid: a.cid, otp });
  assert.deepEqual(await resume(first), { personalCode: code });
  assert.deepEqual(await resume(first, "Amara"), locked);
  assert.deepEqual(await resume(first, ""), locked);
  await first("rsvp", {
    code,
    coming: true,
    adults: 1,
    kids: [],
    notes: "",
    version: verified.guest.version,
  });
  assert.deepEqual(await resume(outsider), locked);
  await outsider("open", { code });
  assert.deepEqual(await outsider("resume", { name, code, id }), locked);
  assert.deepEqual(await resume(outsider, "Unknown"), locked);
  const { group } = await family("createGroup", {
    capacity: 1,
    allowA: 1,
    allowK: 1,
  });
  await second("open", { code: group.code });
  const b = await second("send", {
    code: group.code,
    name: "Amara Rose",
    email: "second@example.org",
    phone: "08030001234",
    channel: "email",
  });
  const shared = await second("verify", { code: group.code, cid: b.cid, otp });
  await family("closeGroup", { code: group.code });
  assert.ok(shared.personalCode);
  assert.notEqual(shared.personalCode, code);
  assert.deepEqual(await resume(second), { personalCode: shared.personalCode });
  assert.deepEqual(await resume(first), { personalCode: code });
  assert.ok((await first("open", { code })).guest.rsvp.coming);
  await family("reset", { id });
  assert.deepEqual(await resume(first), locked);
  t.mock.timers.tick(86400001);
  assert.deepEqual(await resume(second), locked);
});

test("A duplicate name on one browser never chooses the wrong pass and guesses are limited", async () => {
  const env = fixture();
  let otp;
  const handle = makeHandler(env, localStore(), {
    terminal: (_, n) => {
      otp = n;
    },
  });
  const family = browser(handle),
    client = browser(handle);
  await family("login", { role: "family", key: env.FAMILY_KEY });
  for (const email of ["one@example.org", "two@example.org"]) {
    const {
      guest: { code },
    } = await family("create", { name: "Jo Doe", allowA: 1, allowK: 0 });
    await client("open", { code });
    const { cid } = await client("send", { channel: "email", code, email });
    await client("verify", { code, cid, otp });
  }
  assert.deepEqual(await client("resume", { name: "Jo Doe" }), {
    locked: true,
  });
  for (let n = 0; n < 11; n++) await client("resume", { name: "Other" });
  await client("resume", { name: "Other" }, 429);
});
