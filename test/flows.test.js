import { test } from "node:test";
import assert from "node:assert/strict";
import { makeHandler } from "../server/handler.js";
import { localStore } from "../scripts/local.js";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const env = {
  OTP_HASH_SECRET: "xxxx".repeat(10),
  SESSION_SECRET: "test".repeat(10),
  FAMILY_KEY: "testfamilyonly",
  GATE_PIN: "105945",
  VENUE_ADDRESS: "Private location",
};
const invitation = {
  name: "A Guest",
  phone: "08030001234",
  allowA: 2,
  allowK: 2,
};
function browser(handler) {
  let cid;
  const jar = new Map();
  return async (action, params = {}, expected = 200) => {
    const res = await handler(
      new Request("https://example.test/api/fairy", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
        },
        body: JSON.stringify({ action, cid, ...params }),
      }),
    );
    const data = await res.json();
    if (data.cid) cid = data.cid;
    assert.equal(res.status, expected, action + " " + JSON.stringify(data));
    for (const cookie of res.headers.getSetCookie()) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      const [k, v] = cookie.split(";")[0].split("=");
      jar.set(k, v);
    }
    return data;
  };
}
async function system() {
  const box = {};
  const handle = makeHandler(env, localStore(), {
    terminal: (t, otp) => (box.code = otp),
  });
  const [family, gate, guest, other] = Array.from({ length: 4 }, () =>
    browser(handle),
  );
  await family("login", { role: "family", key: env.FAMILY_KEY });
  await gate("login", { role: "gate", key: env.GATE_PIN });
  const {
    guest: { id, code },
  } = await family("create", invitation);
  return { family, gate, guest, other, id, code, box };
}
test("Role boundaries, verification, private venue and phone reset", async () => {
  const { family, guest, gate, other, id, code, box } = await system();
  await gate("family", {}, 401);
  await other("create", invitation, 401);
  await other("login", { role: "family", key: "FAIRY" }, 401);
  await family("create", invitation, 409);
  const unopened = await guest("open", { code });

  assert.deepEqual(unopened.guest.methods, { whatsapp: "+234 803 *** 1234" });
  assert.equal(unopened.venue, undefined);
  await guest("rsvp", { code }, 403);
  assert.equal((await guest("send", { code })).state, "sent");
  await guest("send", { code }, 429);
  assert.equal(
    (
      await guest("verify", {
        code,
        otp: box.code === "0123" ? "1234" : "0123",
      })
    ).invalid,
    true,
  );
  const verified = await guest("verify", { code, otp: box.code });
  assert.equal(verified.venue, undefined);
  assert.deepEqual(await other("open", { code }), { locked: true });
  const yes = {
    code,
    coming: true,
    version: 1,
    kids: ["Jo"],
    adults: 1,
    notes: "",
  };
  await guest("rsvp", { ...yes, adults: 3 }, 400);
  const { ticket, venue } = await guest("rsvp", yes);
  assert.equal(venue, env.VENUE_ADDRESS);
  await other("pass", { code, ticket }, 401);
  const { qr } = await guest("pass", { code, ticket });
  const renewed = await family("reset", { id });
  assert.equal((await gate("scan", { text: qr })).kind, "bad");
  assert.deepEqual(await guest("open", { code }), { locked: true });
  assert.notEqual(renewed.guest.code, code);
  const replacement = await guest("open", { code: renewed.guest.code });
  assert.deepEqual(replacement.guest.methods, unopened.guest.methods);
  await guest(
    "send",
    {
      code: renewed.guest.code,
      channel: "email",
      destination: "someone@example.com",
    },
    403,
  );
  await guest("wish", { code: renewed.guest.code, text: "Hi" }, 403);
  await family("logout", { role: "family" });
  await family("family", {}, 401);
});
test("Decline, edit, wishes, duplicate admission, concurrent lanes, late arrivals and pass expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const { family, gate, guest, code, id, box } = await system();
  await guest("open", { code });
  await guest("send", { code });
  await guest("verify", { code, otp: box.code });
  const no = await guest("rsvp", {
    code,
    version: 1,
    kids: [],
    adults: 0,
    coming: false,
  });
  assert.equal(no.ticket, undefined);
  await guest("wish", { code, text: "Happy birthday" });
  const yes = await guest("rsvp", {
    code,
    version: 2,
    kids: ["Bo", "Ki"],
    adults: 2,
    coming: true,
    notes: "No nuts",
  });
  const { qr } = await guest("pass", { code, ticket: yes.ticket });
  assert.equal((await gate("scan", { text: qr + "x" })).kind, "bad");
  const scan = await gate("scan", { text: qr });
  assert.equal(scan.kind, "ok");
  assert.equal(scan.g.rsvp.notes, "No nuts");
  assert.equal(scan.g.code, undefined);
  assert.equal(scan.g.phone, undefined);
  const first = { id, version: scan.g.version, kids: [0], adults: 1 };
  await Promise.all([gate("admit", first), gate("admit", first, 409)]);
  const repeated = await gate("scan", { text: qr });
  assert.equal(repeated.kind, "bad");
  t.mock.timers.tick(20000);
  const fresh = await guest("pass", { code, ticket: yes.ticket });
  const late = await gate("scan", { text: fresh.qr });
  assert.equal(late.kind, "warn");
  await gate("admit", { ...first, version: late.g.version }, 409);
  await gate("admit", {
    ...first,
    version: late.g.version,
    kids: [0, 1],
    adults: 2,
  });
  await guest(
    "rsvp",
    { code, version: 5, coming: false, kids: [], adults: 0 },
    409,
  );
  assert.equal((await gate("gate")).counts.kidsIn, 2);
  assert.equal((await family("family")).wishes[0].w, "Happy birthday");
  t.mock.timers.tick(25000);
  assert.equal((await gate("scan", { text: qr })).kind, "bad");
  assert.notEqual((await guest("pass", { code, ticket: yes.ticket })).qr, qr);
});
test("Production does not fall back to local test data", async () => {
  await browser(makeHandler({}))("login", { role: "gate", key: "0000" }, 503);
});
test("Apps Script mock stores replies, retries pending form delivery and checks the shared secret", () => {
  const rows = [[]],
    responses = [],
    cache = new Map();
  let available = false;
  const sheet = {
    getLastRow: () => rows.length,
    getMaxColumns: () => 26,
    getMaxRows: () => 1000,
    getRange: (r, c, h = 1, w = 1) => ({
      getValues: () =>
        rows.slice(r - 1, r - 1 + h).map((row) => row.slice(c - 1, c - 1 + w)),
      setValues: (entries) => rows.push(...entries),
      setValue: (value) => {
        rows[r - 1][c - 1] = value;
      },
    }),
    getDataRange: () => ({ getValues: () => rows }),
    appendRow: (row) => rows.push(row),
  };
  const secret = "s".repeat(48);
  const values = { BRIDGE_SECRET: secret, BOOK_ID: "book", FORM_ID: "form", SYNC_URL: "https://staging.example/api/sync" };
  const props = {
    getProperty: (k) => values[k],
    setProperty: (k, v) => {
      values[k] = v;
    },
  };
  const triggers = [];
  let interval;
  const add = (name) =>
    triggers.push({
      getHandlerFunction: () => name,
      getEventType: () => "clock",
    });
  const scripts = {
    getProjectTriggers: () => triggers.slice(),
    EventType: { CLOCK: "clock" },
    deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
    newTrigger: (name) => ({
      timeBased: () => ({
        everyMinutes: (n) => {
          interval = n;
          return { create: () => add(name) };
        },
      }),
    }),
  };
  const lock = {
    waitLock() {},
    tryLock: () => true,
    releaseLock() {},
    hasLock: () => true,
  };
  const context = vm.createContext({
    ScriptApp: scripts,
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getUserLock: () => lock, getScriptLock: () => lock },
    CacheService: {
      getScriptCache: () => ({
        get: (key) => cache.get(key),
        put: (key, val) => cache.set(key, val),
      }),
    },
    SpreadsheetApp: {
      openById: () => ({ getSheetByName: () => sheet, getUrl: () => "test" }),
      flush() {},
    },
    ContentService: {
      createTextOutput: (value) => ({ setMimeType: () => value }),
      MimeType: { JSON: 1 },
    },
    Utilities: { getUuid: () => String(rows.length) },
    FormApp: {
      ItemType: { TEXT: "text" },
      openById: () => ({
        getDestinationId: () => "book",
        getEditUrl: () => "test",
        getResponses: () =>
          responses.map((fields) => ({
            getItemResponses: () => [{ getResponse: () => fields[0] }],
          })),
        getItems: () =>
          vm.runInContext("questions", context).map((q) => ({
            asTextItem: () => ({
              getTitle: () => q,
              createResponse: (v) => v,
            }),
          })),
        createResponse: () => {
          const values = [];
          return {
            withItemResponse: (v) => values.push(v),
            submit: () => {
              if (!available) throw new Error("offline");
              responses.push(values);
            },
          };
        },
      }),
    },
  });
  vm.runInContext(readFileSync("google/Code.gs", "utf8"), context);
  rows[0] = Array.from(
    vm.runInContext("historyColumns.concat(statusColumns)", context),
  );
  rows[0][8] = "WhatsApp";
  context.setup();
  context.setup();
  assert.equal(values.SYNC_URL, "https://staging.example/api/sync");
  add("unrelated");
  context.installSync();
  context.installSync();
  assert.equal(interval, 5);
  assert.equal(triggers.length, 2);
  context.stopSync();
  assert.equal(triggers[0].getHandlerFunction(), "unrelated");
  add("syncHistory");
  assert.throws(() => context.installSync(), /Earlier sync/);
  context.stopSync();
  const command = (cmd, secret = values.BRIDGE_SECRET) =>
    JSON.parse(
      context.doPost({
        postData: { contents: JSON.stringify({ cmd, secret }) },
      }),
    );
  assert.equal(command({ action: "family" }, "wrong").status, 403);
  const event = { kind: "RSVP", at: Date.now(), n: "Jo", no: 1, t: "Reply" };
  const batch = [
    {
      record: "first",
      event,
      snapshot: {
        phone: "+2348030001234",
        email: "person@example.test",
        rsvp: { coming: true, kids: [], adults: 1, notes: "No nuts" },
      },
    },
  ];
  let failAck = true;
  context.UrlFetchApp = {
    fetch: (url, options) => {
      assert.equal(url, values.SYNC_URL);
      assert.equal(options.headers.Authorization, "Bearer " + secret);
      assert.equal(options.followRedirects, false);
      const { ack } = JSON.parse(options.payload);
      if (ack) assert.ok(rows.some((row) => row[5] === ack[0]));
      return {
        getResponseCode: () => (ack && failAck ? 503 : 200),
        getContentText: () =>
          JSON.stringify(ack ? { ok: true } : { rows: batch }),
      };
    },
  };
  values.SYNC_URL = "http://wrong.example/api/sync";
  assert.throws(() => context.syncHistory(), /SYNC_URL/);
  values.SYNC_URL = "https://staging.example/api/sync";
  assert.throws(() => context.syncHistory(), /503/);
  failAck = false;
  context.syncNow();
  context.syncHistory();
  assert.equal(rows.length, 2);
  assert.equal(rows.at(-1)[4], "Pending");
  assert.equal(rows.at(-1)[9], "person@example.test");
  const exported = command({ action: "export", offset: 0 });
  assert.equal(exported.data.rows[0].snapshot.email, "person@example.test");
  assert.equal(command({ action: "bind" }).status, 400);
  context.retryPending();
  available = true;
  context.retryPending();
  context.retryPending();
  assert.equal(responses.length, 1);
  assert.ok(responses[0].includes("No nuts"));
  batch.push({
    record: "next",
    event: { ...event, kind: "Wish", value: "Congratulations!" },
  });
  context.syncHistory();
  context.retryPending();
  assert.equal(responses[1].at(-1), "Congratulations!");
  batch.length = 0;
  context.syncNow();
  assert.equal(rows.length, 3);
  assert.equal(responses.length, 2);
  rows[0][2] = "Wrong";
  assert.throws(() => context.syncHistory(), /History column/);
});

test("A letter is sealed when unknown or expired. OTPs expire and are tied to the browser", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const cfg = {
    ...env,
    INVITE_EXPIRES_AT: new Date(Date.now() + 700000).toISOString(),
  };
  let actual;
  const handler = makeHandler(cfg, localStore(), {
    terminal: (_, otp) => (actual = otp),
  });
  const [family, guest, other] = [1, 2, 3].map(() => browser(handler));
  await family("login", { role: "family", key: env.FAMILY_KEY });
  assert.deepEqual((await family("family")).guests, []);
  const {
    guest: { code },
  } = await family("create", invitation);
  assert.match(code, /^[a-f0-9]{36}$/);
  for (const token of ["bad", "f".repeat(36)])
    assert.deepEqual(await other("open", { code: token }), { locked: true });
  const letter = await guest("open", { code });
  assert.ok(letter.invitation.name);
  assert.equal(letter.guest.rsvp, undefined);
  assert.ok((await family("family")).guests[0].openedAt);
  await guest("verify", { code, otp: "1234" }, 403);
  await guest("send", { code });
  await other("verify", { code, otp: "1234" }, 403);
  assert.equal((await guest("open", { code })).pending.cooldowns.whatsapp, 60);
  t.mock.timers.tick(600001);
  await guest("verify", { code, otp: "1234" }, 403);
  await guest("send", { code });
  await guest("verify", { code, otp: actual });
  t.mock.timers.tick(100001);
  assert.deepEqual(await guest("open", { code }), { locked: true });
  assert.deepEqual(await guest("send", { code }), { locked: true });
});
test("Rate limits, separate roles, sign-out, session expiry and manual search", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const { guest, gate, other, family, code, box } = await system();
  await family("gate", {}, 401);
  await gate("create", invitation, 401);
  for (const query of ["A guest", "01", "08030001234", "+2348030001234"]) {
    const result = await gate("find", { query });
    assert.equal(result.g.name, invitation.name);
    assert.equal(result.g.phone, undefined);
  }
  await guest("send", { code });
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await guest("verify", {
          code,
          otp: box.code === "0000" ? "0011" : "0000",
        })
      ).invalid,
      true,
    );
  await guest("verify", { code, otp: box.code }, 429);
  for (let i = 0; i < 7; i++)
    await other("login", { role: "gate", key: "000000" }, 401);
  await other("login", { role: "gate", key: env.GATE_PIN }, 429);
  await gate("logout", { role: "gate" });
  await gate("gate", {}, 401);
  t.mock.timers.tick(8 * 3600000);
  await family("family", {}, 401);
});
test("Meta authentication template sends a single code to the registered number", async (t) => {
  const cfg = {
    ...env,
    META_WHATSAPP_PHONE_NUMBER_ID: "123",
    META_WHATSAPP_BUSINESS_ACCOUNT_ID: "456",
    META_GRAPH_API_VERSION: "v25.0",
    META_WHATSAPP_AUTH_TEMPLATE: "fairy_login",
    META_WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
    META_WHATSAPP_ACCESS_TOKEN: "private",
  };
  let payload;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://graph.facebook.com/v25.0/123/messages");
    assert.equal(opts.headers.Authorization, "Bearer private");
    payload = JSON.parse(opts.body);
    return Response.json({
      messaging_product: "whatsapp",
      messages: [{ id: "wamid.test" }],
    });
  });
  const h = makeHandler(cfg, localStore()),
    f = browser(h),
    g = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await f("create", invitation);
  const sent = await g("send", { code, channel: "whatsapp" });
  assert.equal(sent.state, "sent");
  assert.equal(payload.to, "2348030001234");
  assert.equal(payload.type, "template");
  const [body, btn] = payload.template.components;
  const otp = body.parameters[0].text;
  assert.match(otp, /^\d{4}$/);
  assert.equal(btn.sub_type, "url");
  assert.equal(btn.index, "0");
  assert.deepEqual(btn.parameters, body.parameters);
  assert.equal(sent.otp, undefined);
  assert.ok((await g("verify", { code, otp })).guest.device);
});
test("Contact validation, masked destinations, single use and family edits revoke a pending code", async () => {
  const codes = [],
    store = localStore(),
    h = makeHandler(env, store, {
      terminal: (t, otp) => codes.push({ t, otp }),
    });
  const f = browser(h),
    g = browser(h),
    other = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  for (const fields of [
    { email: "a..b@test.com" },
    { phone: "090" },
    { phone: "+999111222333" },
  ])
    await f("create", { ...invitation, ...fields }, 400);
  const { guest } = await f("create", {
    ...invitation,
    email: "Adela@Example.org",
  });
  const { code, id } = guest;
  assert.deepEqual(guest.methods, {
    whatsapp: "+234 803 *** 1234",
    email: "ad***@example.org",
  });
  await f(
    "create",
    { ...invitation, phone: "", email: "adela@example.org" },
    409,
  );
  await f("create", { ...invitation, phone: "+234 803 000 1234" }, 409);
  await g("open", { code });
  await g("contact", { id, email: "test@example.net" }, 401);
  await g("send", { code, channel: "sms" }, 400);
  const wa = await g("send", { code, channel: "whatsapp" });
  const em = await g("send", {
    code,
    channel: "email",
  });
  assert.equal(codes[1].t.destination, "adela@example.org");
  await g("verify", { code, cid: wa.cid, otp: codes[0].otp }, 403);
  await other("verify", { code, cid: em.cid, otp: codes[1].otp }, 403);
  await g("send", { code, channel: "whatsapp" }, 429);
  const edited = await f("contact", {
    id,
    version: 1,
    email: "updated@example.org",
    phone: "",
  });
  assert.deepEqual(
    await g("verify", { code, cid: em.cid, otp: codes[1].otp }),
    { locked: true },
  );
  const updated = await g("open", { code: edited.guest.code });
  assert.deepEqual(updated.guest.methods, { email: "up***@example.org" });
  await g("send", { code: edited.guest.code, channel: "whatsapp" }, 400);
  const single = (
    await f("create", { ...invitation, phone: "", email: "only@yahoo.com" })
  ).guest;
  const active = await g("send", { code: single.code, channel: "email" });
  const proof = { code: single.code, otp: codes.at(-1).otp, cid: active.cid };
  assert.ok((await g("verify", proof)).guest.device);
  await g("verify", proof, 409);
  const family = await f("family");
  assert.equal(family.guests[1].verifiedVia, "email");
  assert.ok(family.guests[1].verifiedAt);
  assert.doesNotMatch(
    JSON.stringify(family),
    /updated@example|only@yahoo|"digest"|pendingOtp|challenge|8030001234/,
  );
});
test("Resend uses registered address, HTML and text. Failed delivery allows immediate WhatsApp", async (t) => {
  const cfg = {
    ...env,
    APP_BASE_URL: "https://example.test",
    RESEND_API_KEY: "test",
    EMAIL_FROM_ADDRESS: "test@example.test",
  };
  let received;
  const delivered = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://api.resend.com/emails");
    delivered.push(JSON.parse(opts.body));
    return Response.json({}, { status: 400 });
  });
  const h = makeHandler(cfg, localStore(), {
    ...(await import("../server/delivery.js")).providers,
    whatsapp: (_, otp) => {
      received = otp;
      return "wamid.123";
    },
  });
  const f = browser(h),
    g = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await f("create", {
    ...invitation,
    email: "sophie@icloud.com",
    name: "<Sophie> Family",
  });
  assert.equal((await g("send", { code, channel: "email" })).state, "failed");
  const mail = delivered[0];
  assert.equal(mail.to[0], "sophie@icloud.com");
  assert.match(mail.html, /&lt;Sophie&gt;/);
  assert.match(mail.text, /\b\d{4}\b/);
  assert.doesNotMatch(mail.html, /Private location/);
  assert.equal((await g("send", { code, channel: "whatsapp" })).state, "sent");
  assert.ok((await g("verify", { code, otp: received })).guest.device);
});
test("Five requests per rolling hour shared between email and WhatsApp", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const h = makeHandler(env, localStore(), { terminal: () => {} });
  const f = browser(h),
    g = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await f("create", { ...invitation, email: "sophie@outlook.com" });
  for (let i = 0; i < 5; i++) {
    await g("send", { code, channel: i % 2 ? "email" : "whatsapp" });
    t.mock.timers.tick(60000);
  }
  await g("send", { code, channel: "email" }, 429);
  t.mock.timers.tick(3300000);
  await g("send", { code, channel: "email" });
});

test("Concurrent attempt, stale provider completion, session reset and sanitised export", async () => {
  const { snapshot } = await import("../server/database.js");
  const sample = snapshot({
    device: "binding",
    code: "token",
    challenge: { digest: "proof" },
    challenges: { browser: { destination: "private", digest: "value" } },
    phone: "registered",
    pendingOtp: { address: "secret" },
    requests: [1],
    cooldowns: {},
  });
  assert.deepEqual(sample, {
    phone: "registered",
    verified: true,
    recordFormat: 2,
  });
  let release, ready, mail;
  const wait = new Promise((resolve) => (release = resolve)),
    started = new Promise((resolve) => (ready = resolve));
  const h = makeHandler(env, localStore(), {
    whatsapp: async () => {
      ready();
      await wait;
      return "wamid.123";
    },
    email: (_t, otp) => (mail = otp),
  });
  const f = browser(h),
    g = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code, id },
  } = await f("create", { ...invitation, email: "test@gmail.com" });
  await g("open", { code });
  const slow = g("send", { code, channel: "whatsapp" }, 403);
  await started;
  const next = await g("send", { code, channel: "email" });
  release();
  await slow;
  assert.equal((await g("open", { code })).pending.cid, next.cid);
  await Promise.all([
    g("verify", { code, otp: mail, cid: next.cid }),
    g("verify", { code, otp: mail, cid: next.cid }, 409),
  ]);
  await f("reset", { id });
  assert.deepEqual(await g("verify", { code, otp: mail, cid: next.cid }), {
    locked: true,
  });
});
test("IP budgets span separate guests", async () => {
  const h = makeHandler(env, localStore(), { terminal: () => {} });
  const f = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  for (let i = 0; i <= 30; i++) {
    const {
      guest: { code },
    } = await f("create", {
      ...invitation,
      phone: "",
      email: "number" + i + "@gmail.com",
    });
    await browser(h)("send", { code, channel: "email" }, i === 30 ? 429 : 200);
  }
});

test("A forwarded link cannot change a destination or consume another browser's challenge", async () => {
  const sent = [],
    store = localStore(),
    h = makeHandler(env, store, {
      terminal: (t, otp) => sent.push({ t, otp }),
    }),
    f = browser(h),
    a = browser(h),
    b = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  await f("create", { ...invitation, phone: "" }, 400);
  const {
    guest: { code },
  } = await f("create", { ...invitation, email: "registered@example.org" });
  await a("open", { code });
  await b("open", { code });
  await b(
    "send",
    { code, channel: "email", destination: "wrong@example.org" },
    403,
  );
  const first = await a("send", { code, channel: "whatsapp" });
  await b("verify", { code, otp: sent[0].otp, cid: first.cid }, 403);
  const next = await b("send", { code, channel: "email" });
  assert.equal(sent[1].t.destination, "registered@example.org");
  await a("verify", { code, otp: sent[0].otp, cid: first.cid }, 403);
  assert.equal(
    (await b("verify", { code, otp: sent[1].otp, cid: next.cid })).guest.name,
    invitation.name,
  );
  assert.deepEqual(await a("open", { code }), { locked: true });
  await a("rsvp", { code, version: 1, adults: 1, kids: [], coming: true }, 403);
});
test("Email claim, switch, wrong code, resend and permanent retirement of a claimed link", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const codes = [],
    h = makeHandler(env, localStore(), {
      terminal: (target, otp) => codes.push({ ...target, otp }),
    });
  const f = browser(h),
    a = browser(h),
    newPhone = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code, id },
  } = await f("create", { ...invitation, email: "Guest@Example.com" });
  await a("open", { code });
  const first = await a("send", {
    code,
    channel: "whatsapp",
  });
  const next = await a("send", {
    code,
    channel: "email",
  });
  await a("verify", { code, cid: first.cid, otp: codes[0].otp }, 403);
  const resend = { code, channel: "email", resend: next.cid };
  await a("send", resend, 429);
  t.mock.timers.tick(60000);
  await a("send", resend);
  assert.equal(codes[2].destination, "guest@example.com");
  await a("verify", { code, cid: next.cid, otp: codes[1].otp }, 403);
  const confirmed = await a("verify", { code, otp: codes[2].otp });
  assert.ok(confirmed.guest.device);
  assert.equal(confirmed.guest.methods.email, "gu***@example.com");
  assert.equal((await f("family")).guests[0].verifiedVia, "email");
  const replacement = (await f("reset", { id })).guest.code;
  assert.notEqual(replacement, code);
  for (const client of [a, newPhone])
    assert.deepEqual(await client("open", { code }), { locked: true });
  t.mock.timers.tick(60000);
  await newPhone(
    "send",
    { code: replacement, channel: "email", destination: "new@example.com" },
    403,
  );
  await newPhone("send", { code: replacement, channel: "email" });
  assert.equal(codes[3].destination, "guest@example.com");
  assert.ok(
    (await newPhone("verify", { code: replacement, otp: codes[3].otp })).guest
      .device,
  );
});

test("A resend after expiry issues a fresh code to the requesting browser only", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const sent = [],
    h = makeHandler(env, localStore(), {
      terminal: (target, otp) => sent.push({ target, otp }),
    });
  const f = browser(h),
    a = browser(h),
    b = browser(h);
  await f("login", { role: "family", key: env.FAMILY_KEY });
  const {
    guest: { code },
  } = await f("create", {
    name: "Rose",
    allowA: 1,
    allowK: 0,
    email: "rose@example.org",
  });
  await a("open", { code });
  await b("open", { code });
  const { cid } = await a("send", {
    code,
    channel: "email",
  });
  t.mock.timers.tick(610000);
  const again = { code, channel: "email", resend: cid };
  await b("send", again, 403);
  const fresh = await a("send", again);
  assert.notEqual(cid, fresh.cid);
  assert.equal(sent[1].target.destination, "rose@example.org");
  await a("verify", { code, cid, otp: sent[0].otp }, 403);
  assert.ok(
    (await a("verify", { code, cid: fresh.cid, otp: sent[1].otp })).guest
      .device,
  );
});
test("First Google setup creates exactly one workbook and a linked nine-question form", () => {
  const props = new Map(),
    titles = [],
    headers = [];
  let created = 0,
    forms = 0,
    destination;
  const block = {
    getValues: () => [headers],
    setValues: (rows) => headers.push(...rows[0]),
    setBackground: () => block,
    setFontColor: () => block,
    setFontWeight: () => block,
  };
  const sheet = {
    getLastRow: () => (headers.length ? 1 : 0),
    getMaxColumns: () => 26,
    getRange: () => block,
    setName() {},
    setFrozenRows() {},
    setColumnWidths() {},
    setColumnWidth() {},
  };
  const book = {
    getId: () => "book",
    getUrl: () => "test",
    getSheets: () => [sheet],
    getSheetByName: () => sheet,
  };
  const form = {
    getId: () => "form",
    getEditUrl: () => "test",
    addTextItem: () => ({ setTitle: (t) => titles.push(t) }),
    getItems: () =>
      titles.map((title) => ({
        asTextItem: () => ({ getTitle: () => title }),
      })),
    setAllowResponseEdits: () => form,
    setPublishingSummary() {},
    getDestinationId: () => destination,
    setDestination: (kind, id) => {
      destination = id;
    },
  };
  const c = vm.createContext({
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k),
        setProperty: (k, v) => props.set(k, v),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: {
      create() {
        created++;
        return book;
      },
      openById: () => book,
      flush() {},
    },
    FormApp: {
      create() {
        forms++;
        return form;
      },
      openById: () => form,
      ItemType: { TEXT: "TEXT" },
      DestinationType: { SPREADSHEET: "sheet" },
    },
  });
  vm.runInContext(readFileSync("google/Code.gs", "utf8"), c);
  assert.throws(() => c.setup(), /BRIDGE_SECRET/);
  assert.equal(created, 0);
  props.set("BRIDGE_SECRET", "s".repeat(40));
  assert.throws(() => c.setup(), /SYNC_URL/);
  props.set("SYNC_URL","https://staging.example/api/sync");
  c.setup();
  c.setup();
  assert.deepEqual(
    [created, forms, destination, headers.length, titles.length],
    [1, 1, "book", 22, 9],
  );
  assert.equal(headers[8], "Phone");
  assert.equal(props.get("BOOK_ID"), "book");
  assert.equal(props.get("FORM_ID"), "form");
});
