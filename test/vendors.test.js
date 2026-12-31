import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  makeVendors,
  retryVendorEmails,
  vendorConfig,
} from "../server/vendors.js";
import { vendorIssues } from "../scripts/check-vendors.js";
import { makeHandler } from "../server/handler.js";
import { localStore, memoryVendors } from "../scripts/local.js";
const key = () => randomBytes(16).toString("hex");
const env = {
  SESSION_SECRET: key(),
  PLANNER_KEY: key(),
  GATE_PIN: String(randomInt(100000, 1000000)),
  FAMILY_KEY: key(),
  APP_BASE_URL: "https://test.example",
  VENDOR_RULES: "Test event rules",
  EXPECTED_VENDORS: "Studio|Kitchen",
};
const cfg = vendorConfig(env);
const bridgeSecret = key();
const start = Date.parse("2026-12-25T10:00:00+01:00");
const data = {
  name: "Kitchen",
  contact: "Sample Contact",
  phone: "08010000000",
  service: "Meals",
  email: "",
  tables: 2,
  staff: 3,
  arrival: "10:30",
  equipment: "None",
  backup: "No",
  vehicles: [{ plate: "ABC 222", colour: "Red" }],
  rules: true,
  consent: true,
  people: ["Lead", "Server", "Driver"].map((role, i) => ({
    first: "Test" + i,
    last: "Sample",
    role,
    phone: "0801000000" + i,
  })),
};
const token = (url) => url.split("#")[1];
function session(handler) {
  let cookie = "";
  return async (op, fields = {}, status = 200) => {
    const legacy = op === "staff";
    const r = await handler(
      new Request(
        "https://test.example/api/" + (legacy ? "fairy" : "vendors"),
        {
          method: "POST",
          headers: { cookie, "Content-Type": "application/json" },
          body: JSON.stringify(legacy ? fields : { op, ...fields }),
        },
      ),
    );
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    const result = await r.json();
    if (status) assert.equal(r.status, status, op + ": " + result.error);
    return status ? result : r.status;
  };
}
function setup(t) {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const vendors = makeVendors(env, memoryVendors());
  const guest = makeHandler(env, localStore());
  const client = () =>
    session((r) => (r.url.endsWith("fairy") ? guest(r) : vendors(r)));
  return {
    publicForm: client(),
    planner: client(),
    gate: client(),
    second: client(),
  };
}
test("Three people, private edit, revoke replacement and reapprove. Guest or unauthenticated requests cannot read vendor list", async (t) => {
  const { publicForm: a, planner: p, gate: g } = setup(t);
  await a("list", {}, 401);
  await a("save", { admin: true, data, request: key() }, 401);
  await a("read", { id: key() }, 404);
  await g("staff", { action: "login", role: "family", key: env.FAMILY_KEY });
  await g("list", {}, 401);
  await g("find", { query: "Test" }, 401);
  await p("login", { key: env.PLANNER_KEY });
  const request = key(),
    first = await a("save", { request, data });
  assert.equal(first.links.passes.length, 3);
  assert.equal(new Set(first.links.passes.map((x) => x.url)).size, 3);
  assert.deepEqual(await a("save", { request, data }), first);
  const edit = token(first.links.edit),
    pass = token(first.links.passes[0].url);
  await a("read", { token: pass }, 404);
  await a("pass", { token: edit }, 404);
  const before = await a("pass", { token: pass });
  assert.equal(before.approved, false);
  assert.ok(!("phone" in before));
  const { company: c } = await a("read", { token: edit });
  await p("approve", {
    id: c.id,
    version: c.version,
    allow: true,
    match: "Kitchen",
  });
  const form = {
    token: edit,
    data: { ...c, rules: true, consent: true },
    version: c.version,
    request: key(),
  };
  await a("save", form, 409);
  c.people[0].first = "Replaced";
  await a("save", { ...form, version: 2 });
  await a("pass", { token: pass }, 404);
  const list = await p("list");
  assert.equal(list.companies.length, 1);
  assert.equal(list.companies[0].approved, 0);
  assert.equal(list.companies[0].people[2].role, "Driver");
});
test("Deadline at noon Lagos, authorised late edits, gate hours, duplicate scans and explicit checkout", async (t) => {
  const { publicForm: a, planner: p, gate: g, second: h } = setup(t);
  const login = (gate) =>
    gate("staff", { action: "login", role: "gate", key: env.GATE_PIN });
  t.mock.timers.setTime(cfg.start - 1);
  await login(g);
  await g("find", { query: "Kitchen" }, 403);
  const noon = Date.parse("2026-12-28T12:00:00+01:00");
  t.mock.timers.setTime(noon - 1);
  const config = await a("config");
  assert.equal(config.cutoff, noon);
  assert.equal(config.closed, false);
  const r = await a("save", { request: key(), data });
  const edit = token(r.links.edit);
  await login(g);
  await g("find", { query: "Kitchen" }, 404); // Still awaiting planner approval.
  t.mock.timers.setTime(noon);
  assert.equal((await a("config")).closed, true);
  await a("save", { request: key(), data, token: edit, version: 1 }, 403);
  await a("save", { request: key(), data }, 403);
  assert.ok((await a("read", { token: edit })).closed);
  await p("login", { key: env.PLANNER_KEY });
  const { company: c } = await p("read", {
    admin: true,
    id: (await p("list")).companies[0].id,
  });
  c.reason = "Planner confirmed late addition";
  c.people.push({
    first: "Late",
    last: "Arrival",
    role: "Helper",
    phone: "08010000004",
  });
  const edited = await p("save", {
    admin: true,
    request: key(),
    data: { ...c, rules: true, consent: true },
    id: c.id,
    version: 1,
  });
  assert.equal(edited.links.passes.length, 4);
  const { qr } = await a("pass", { token: token(edited.links.passes[2].url) });
  await login(h);
  const v = await g("scan", { qr });
  assert.equal(v.role, "Driver");
  assert.equal(v.vehicles[0].plate, "ABC 222");
  assert.equal(
    (await g("scan", { qr: qr + "x" }, 404)).error,
    "Call the planner",
  );
  const body = { id: v.id, person: v.person, band: true };
  await g("in", { ...body, band: false }, 400);
  assert.deepEqual(
    (await Promise.all([g("in", body, 0), h("in", body, 0)])).sort(),
    [200, 409],
  );
  const inside = await g("scan", { qr });
  assert.ok(inside.inAt && !inside.outAt);
  t.mock.timers.tick(20000);
  assert.ok((await h("out", body)).outAt > inside.inAt);
  await g("out", body, 409);
  await g("in", body, 409);
  assert.deepEqual((await g("staff", { action: "gate" })).guests, []);
  t.mock.timers.setTime(cfg.purge);
  await a("pass", { token: token(r.links.passes[2].url) }, 410);
});
test("Form validation, email optional and 100 distinct submissions from separate connections", async (t) => {
  const { publicForm: a, planner: p } = setup(t);
  for (const wrong of [
    { arrival: "12:01" },
    { arrival: "09:59" },
    { rules: false },
    { consent: false },
    { vehicles: [{ plate: "", colour: "red" }] },
    { people: data.people.slice(0, 1) },
    { phone: "123" },
    { email: "other,contact@example.invalid" },
    { people: [data.people[0], ...data.people] },
  ]) {
    await a("save", { request: key(), data: { ...data, ...wrong } }, 400);
  }
  const db = memoryVendors(),
    app = makeVendors(env, db);
  const saved = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      session((r) => {
        r.headers.set("x-vercel-forwarded-for", "test-" + i);
        return app(r);
      })("save", { request: key(), data: { ...data, name: "Team " + i } }),
    ),
  );
  assert.equal(new Set(saved.map((r) => r.links.edit)).size, 100);
  assert.equal(db({ op: "list", ...cfg }).companies.length, 100);
});
test("Generated Google bridge writes both tabs together, enforces secret, keeps unrelated sheets intact and redacts after event", () => {
  const tabs = { Vendors: [], "Vendor people": [] };
  const book = {
    getId: () => "test",
    getSheetByName: (name) => {
      const a = tabs[name];
      if (!a?.length) return undefined;
      return sheet(a);
    },
    insertSheet: (name) => sheet(tabs[name]),
  };
  function sheet(a) {
    return {
      appendRow: (r) => a.push(r),
      setFrozenRows() {},
      hideColumns() {},
      getLastRow: () => a.length,
      getMaxRows: () => 1000,
      getRange: (i, j, n = 1, w = 1) => ({
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
        getValue: () => a[i - 1][j - 1],
        getValues: () =>
          a.slice(i - 1, i - 1 + n).map((r) => r.slice(j - 1, j - 1 + w)),
        clearContent() {
          for (const r of a.slice(i - 1, i - 1 + n))
            r.fill("", j - 1, j - 1 + w);
        },
      }),
    };
  }
  let now = start;
  const lock = {
    tryLock: () => true,
    waitLock() {},
    hasLock: () => false,
    releaseLock() {},
  };
  const context = vm.createContext({
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k === "BRIDGE_SECRET" ? bridgeSecret : "book"),
      }),
    },
    Utilities: { getUuid: key, formatDate: (d) => d.toISOString() },
    LockService: { getScriptLock: () => lock },
    ContentService: {
      createTextOutput: (v) => ({ setMimeType: () => v }),
      MimeType: { JSON: 1 },
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      newTrigger: () => ({
        timeBased() {
          return this;
        },
        everyHours() {
          return this;
        },
        create() {},
      }),
    },
    SpreadsheetApp: { openById: () => book, flush() {} },
    Sheets: {
      Spreadsheets: {
        Values: {
          batchUpdate: ({ data }) => {
            for (const { range, values } of data) {
              const [, tab, row] = range.match(/'(.+)'!A(\d+)/);
              tabs[tab][Number(row) - 1] = values[0];
            }
          },
        },
      },
    },
  });
  for (const f of ["Code", "Vendors"])
    vm.runInContext(readFileSync("google/" + f + ".gs", "utf8"), context);
  context.setupVendors();
  context.setupVendors();
  const call = (op, args = {}, secret = bridgeSecret) =>
    JSON.parse(
      context.doPost({
        postData: {
          contents: JSON.stringify({
            secret,
            cmd: {
              op,
              action: "vendor",
              ...args,
              cutoff: cfg.cutoff,
              purge: cfg.purge,
            },
          }),
        },
      }),
    );
  assert.equal(call("list", {}, key()).status, 403);
  tabs.History = [
    [],
    ["", "", '{"at":42}', '{"pendingOtp":{},"no":2}', "Sent", "guest"],
  ];
  assert.deepEqual(call("", { action: "export", offset: 0 }).data.rows, [
    { record: "guest", event: { at: 42 }, snapshot: { no: 2 } },
  ]);
  const id = key();
  const saved = call("save", { data, id, request: key() });
  assert.equal(saved.data.company.people.length, 3);
  assert.equal(tabs.Vendors.length, 2);
  assert.equal(tabs["Vendor people"].length, 4);
  call("approve", { id, allow: true, version: 1 });
  const person = saved.data.company.people[1].id;
  call("in", { id, person, band: true });
  assert.equal(call("in", { id, person, band: true }).status, 409);
  assert.equal(tabs.Vendors[1][16], 1);
  assert.ok(tabs["Vendor people"][2][7]);
  now += 60000;
  call("out", { id, person });
  assert.ok(tabs["Vendor people"][2][8]);
  context.purgeVendorData();
  assert.ok(tabs["Vendor people"][2][6]);
  now = cfg.purge + 1;
  context.purgeVendorData();
  assert.deepEqual([...tabs.Vendors[1].filter(Boolean)], ["Kitchen", 1]);
  assert.equal(tabs["Vendor people"][2].filter(Boolean).length, 0);
  assert.equal(tabs.History[1][5], "guest");
});

test("Separate staff credentials, published rules and active gate hours are required", async (t) => {
  const { publicForm, planner, gate } = setup(t);
  for (const PLANNER_KEY of ["", "short", env.FAMILY_KEY, env.SESSION_SECRET]) {
    const client = session(
      makeVendors({ ...env, PLANNER_KEY }, memoryVendors()),
    );
    await client("login", { key: PLANNER_KEY }, 503);
  }
  const blocked = session(
    makeVendors({ ...env, VENDOR_RULES: "  " }, memoryVendors()),
  );
  await blocked("save", { request: key(), data }, 503);
  const r = await publicForm("save", { request: key(), data });
  const { qr } = await publicForm("pass", {
    token: token(r.links.passes[2].url),
  });
  t.mock.timers.setTime(cfg.start);
  await planner("login", { key: env.PLANNER_KEY });
  await planner("find", { query: "Kitchen" }, 401);
  const login = () =>
    gate("staff", { action: "login", role: "gate", key: env.GATE_PIN });
  await login();
  await gate("list", {}, 401);
  await gate("find", { query: "Unknown" }, 404);
  await gate("scan", { qr }, 404);
  const [c] = (await planner("list")).companies;
  await planner("approve", { id: c.id, version: 1, allow: true });
  const driver = (await gate("find", { query: "ABC 222" })).matches[2];
  assert.equal((await gate("scan", driver)).role, "Driver");
  await gate("scan", { ...driver, qr: "" }, 404);
  await planner("approve", { id: c.id, version: 2, allow: false });
  await gate("scan", { qr }, 404);
  t.mock.timers.tick(8 * 3600000);
  await planner("list", {}, 401);
  await gate("find", { query: "Kitchen" }, 401);
  t.mock.timers.setTime(cfg.end);
  await login();
  await gate("find", { query: "Kitchen" }, 403);
});

test("Only the optional contact receives private links and a failed email leaves them usable", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const options = {
    ...env,
    RESEND_API_KEY: "mock",
    EMAIL_FROM_ADDRESS: "sender@example.invalid",
  };
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id: "mock" }),
  );
  const vendor = session(makeVendors(options, memoryVendors()));
  const email = "contact@example.invalid";
  const r = await vendor("save", { request: key(), data: { ...data, email } });
  assert.equal(r.delivery, "Email accepted");
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, "https://api.resend.com/emails");
  const msg = JSON.parse(init.body);
  assert.deepEqual(msg.to, [email]);
  for (const link of [r.links.edit, ...r.links.passes.map((p) => p.url)]) {
    assert.ok(msg.text.includes(link));
    assert.ok(new URL(link).hash && !new URL(link).search);
  }
  assert.ok(!msg.text.includes(data.phone));
  mock.mock.mockImplementation(async () => Response.json({}, { status: 429 }));
  const retry = await vendor("save", {
    request: key(),
    data: { ...data, email, name: "Studio" },
  });
  assert.match(retry.delivery, /pending/);
  assert.equal(
    (await vendor("read", { token: token(retry.links.edit) })).company.name,
    "Studio",
  );
  const dev = session(makeVendors(options, memoryVendors(), true));
  await dev("save", { request: key(), data: { ...data, email } });
  assert.equal(mock.mock.callCount(), 2);
});

test("Vendor email retries respect provider delay, preserve the original payload and stop after revocation", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const settings = {
    ...env,
    RESEND_API_KEY: "mock",
    EMAIL_FROM_ADDRESS: "sender@example.invalid",
  };
  const store = memoryVendors();
  const handler = makeVendors(settings, store);
  const a = session(handler),
    p = session(handler);
  const sent = [];
  const send = t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push([init.headers["Idempotency-Key"], init.body]);
    return Response.json(
      {},
      { status: 429, headers: { "Retry-After": "120" } },
    );
  });
  const save = {
    request: key(),
    data: { ...data, email: "contact@example.invalid" },
  };
  const first = await a("save", save);
  assert.match(first.delivery, /pending/);
  assert.deepEqual(await a("save", save), first);
  await a("save", { ...save, data: { ...save.data, tables: 10 } }, 409);
  const retry = () => retryVendorEmails(settings, store);
  t.mock.timers.tick(119999);
  await retry();
  assert.equal(sent.length, 1);
  t.mock.timers.tick(1);
  send.mock.mockImplementationOnce(async (url, init) => {
    sent.push([init.headers["Idempotency-Key"], init.body]);
    return Response.json({ id: "mock" });
  });
  await Promise.all([retry(), retry()]);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  await p("login", { key: env.PLANNER_KEY });
  const [c] = (await p("list")).companies;
  assert.equal(c.delivery, "Email accepted");
  const action = { id: c.id, version: c.version, request: key() };
  await a("resend", action, 401);
  const result = await p("resend", action);
  assert.match(result.delivery, /pending/);
  assert.deepEqual(await p("resend", action), result);
  assert.notEqual(sent[2][0], sent[0][0]);
  await p("revoke", action);
  t.mock.timers.tick(120000);
  await retry();
  assert.equal(sent.length, 3);
});

test("Lost delivery acknowledgements use a single expiring lease and ignore stale results", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const settings = {
    ...env,
    RESEND_API_KEY: "mock",
    EMAIL_FROM_ADDRESS: "sender@example.invalid",
  };
  const store = memoryVendors();
  let lost;
  const handler = makeVendors(settings, (cmd) => {
    if (cmd.op === "delivery") {
      lost = cmd;
      throw Error("Simulated storage outage");
    }
    return store(cmd);
  });
  const send = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id: "mock" }),
  );
  const result = await session(handler)("save", {
    request: key(),
    data: { ...data, email: "team@example.invalid" },
  });
  assert.match(result.delivery, /pending/);
  t.mock.timers.tick(89999);
  await retryVendorEmails(settings, store);
  assert.equal(send.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await retryVendorEmails(settings, store);
  assert.equal(send.mock.callCount(), 2);
  const [original, retry] = send.mock.calls.map((call) => call.arguments[1]);
  assert.equal(
    original.headers["Idempotency-Key"],
    retry.headers["Idempotency-Key"],
  );
  assert.equal(original.body, retry.body);
  assert.ok(store({ ...lost, accepted: false }).stale);
  assert.equal(
    store({ ...cfg, op: "list" }).companies[0].delivery,
    "Email accepted",
  );
});

test("Contact changes, revocation and regeneration retire old management links without replacing workers", async (t) => {
  const { publicForm: a, planner: p } = setup(t);
  const save = { request: key(), data };
  const { links } = await a("save", save);
  const original = token(links.edit);
  const { company: c } = await a("read", { token: original });
  const changed = await a("save", {
    token: original,
    version: c.version,
    request: key(),
    data: { ...c, rules: true, consent: true, contact: "New Contact" },
  });
  assert.ok(changed.changedContact && !changed.links);
  await a("read", { token: original }, 404);
  await a("save", save, 409);
  const id = c.id;
  await a("rotate", { id, version: 2 }, 401);
  await a("revoke", { id, version: 2 }, 401);
  await p("login", { key: env.PLANNER_KEY });
  const read = () => p("read", { id, admin: true });
  const current = await read();
  for (const field of ["request", "editKey", "fingerprint", "mail"])
    assert.ok(!(field in current.company));
  assert.notEqual(current.links.edit, links.edit);
  await p("revoke", { id, version: 1 }, 409);
  await p("revoke", { id, version: 2 });
  await a("read", { token: token(current.links.edit) }, 404);
  assert.equal((await read()).links.edit, null);
  await p("rotate", { id, version: 3 });
  const generated = (await read()).links;
  assert.deepEqual(generated.passes, links.passes);
  assert.equal(
    (await a("read", { token: token(generated.edit) })).company.contact,
    "New Contact",
  );
  await p("rotate", { id, version: 4 });
  await a("read", { token: token(generated.edit) }, 404);
});

test("One planner authorization permits one re-entry and a delayed checkout cannot end the new visit", async (t) => {
  const { publicForm: a, planner: p, gate: g, second: h } = setup(t);
  const { links } = await a("save", { request: key(), data });
  const { qr } = await a("pass", { token: token(links.passes[0].url) });
  t.mock.timers.setTime(cfg.start);
  await p("login", { key: env.PLANNER_KEY });
  const company = async () => (await p("list")).companies[0];
  const { id } = await company();
  await p("approve", { id, version: 1, allow: true });
  for (const gate of [g, h])
    await gate("staff", { action: "login", role: "gate", key: env.GATE_PIN });
  const { person, visit } = await g("scan", { qr });
  const first = { id, person, visit, band: true };
  await g("in", first);
  await p("approve", { id, version: 3, allow: false }, 409);
  const out = await g("out", first);
  const grant = { id, person, reason: "Return with equipment", version: 4 };
  await g("reentry", grant, 401);
  await p("reentry", { ...grant, reason: " " }, 400);
  await p("reentry", grant);
  await p("reentry", grant, 409);
  const scan = await g("scan", { qr });
  assert.ok(scan.reentry);
  await h("in", first, 409);
  const second = { ...first, visit: scan.visit };
  await g("in", { ...second, band: false }, 400);
  t.mock.timers.tick(1000);
  assert.deepEqual(
    (await Promise.all([g("in", second, 0), h("in", second, 0)])).sort(),
    [200, 409],
  );
  await h("out", first, 409);
  const [event] = (await company()).people[0].reentries;
  assert.equal(event.outAt, out.outAt);
  assert.equal(event.reason, grant.reason);
  assert.ok(event.usedAt > event.outAt);
  assert.ok(
    !(
      "reentries" in
      (await a("read", { token: token(links.edit) })).company.people[0]
    ),
  );
  await g("out", second);
  await g("in", second, 409);
  await p("reentry", { ...grant, version: 7 });
  await p("approve", { id, version: 8, allow: false });
  await p("approve", { id, version: 9, allow: true });
  const refreshed = await g("scan", { qr });
  assert.equal(refreshed.reentry, false);
  await g("in", { ...second, visit: refreshed.visit }, 409);
});

function vendorSettings() {
  return {
    ...env,
    BRIDGE_SECRET: key(),
    OTP_HASH_SECRET: key(),
    DATABASE_URL: "postgresql://example.invalid/test",
    RESEND_API_KEY: key(),
    EMAIL_FROM_ADDRESS: "test@example.invalid",
    GOOGLE_SCRIPT_URL: "https://script.google.com/macros/s/mock/exec",
  };
}

test("Production vendor requests use the existing authenticated Google bridge and never fall back to local storage", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const settings = vendorSettings();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { secret, cmd } = JSON.parse(init.body);
    assert.equal(url, settings.GOOGLE_SCRIPT_URL);
    assert.equal(init.method, "POST");
    assert.equal(secret, settings.BRIDGE_SECRET);
    assert.equal(cmd.action, "vendor");
    assert.ok(!init.body.includes(settings.PLANNER_KEY));
    calls.push(cmd.op);
    return Response.json({
      vendorProtocol: 2,
      data: cmd.op === "list" ? { companies: [], closed: false } : {},
    });
  });
  const planner = session(makeVendors(settings));
  assert.equal((await planner("config")).local, false);
  await planner("login", { key: settings.PLANNER_KEY });
  assert.deepEqual((await planner("list")).companies, []);
  for (const field of ["GOOGLE_SCRIPT_URL", "BRIDGE_SECRET"]) {
    const missing = session(makeVendors({ ...settings, [field]: "" }));
    await missing("login", { key: settings.PLANNER_KEY }, 503);
    await missing("save", { data, request: key() }, 503);
  }
  assert.deepEqual(calls, ["limit", "list"]);
});

test("Planner session check needs no Sheets access and never grants access on its own", async (t) => {
  const { planner } = setup(t);
  const check = () => planner("config", { plannerSession: true });
  assert.ok(!("plannerSignedIn" in (await planner("config"))));
  assert.equal((await check()).plannerSignedIn, false);
  await planner("list", { plannerSignedIn: true }, 401);
  await planner("login", { key: env.PLANNER_KEY });
  assert.equal((await check()).plannerSignedIn, true);
  t.mock.timers.tick(8 * 3600000);
  assert.equal((await check()).plannerSignedIn, false);
  await planner("list", {}, 401);
});

test("Planner retries lock contention, keeps its session on a busy list and respects throttling", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: cfg.end + 1000 });
  const settings = vendorSettings();
  const calls = [];
  let locked = 2;
  let throttled = false;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { cmd } = JSON.parse(init.body);
    calls.push(cmd.op);
    if (throttled) return Response.json({ status: 429, error: "Too many attempts." });
    if (locked-- > 0)
      return Response.json({ status: 503, busy: true, error: "Roster busy. Please retry." });
    return Response.json({
      vendorProtocol: 2,
      data: cmd.op === "list" ? { companies: [], closed: true } : {},
    });
  });
  const planner = session(makeVendors(settings));
  assert.equal((await planner("config", { plannerSession: true })).plannerSignedIn, false);
  assert.deepEqual(calls, []);
  await planner("login", { key: settings.PLANNER_KEY });
  assert.deepEqual(calls, ["limit", "limit", "limit"]);
  locked = 3;
  await planner("list", {}, 503);
  assert.equal((await planner("config", { plannerSession: true })).plannerSignedIn, true);
  assert.equal((await planner("list")).closed, true);
  assert.deepEqual(calls.slice(3), ["list", "list", "list", "list"]);
  throttled = true;
  await planner("login", { key: settings.PLANNER_KEY }, 429);
  assert.equal(calls.length, 8);
});

test("Planner login and preflight accept distinct keys starting at eight characters", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const settings = vendorSettings();
  for (const PLANNER_KEY of [
    "Abcdefgh",
    "01234567",
    "!@#$%^&*",
    "aB3!xY#9",
    "Blue Sky",
    "🌿🌿🌿🌿🌿🌿🌿🌿",
    settings.PLANNER_KEY,
  ]) {
    const config = { ...settings, PLANNER_KEY };
    assert.deepEqual(vendorIssues(config), []);
    const planner = session(makeVendors(config, memoryVendors()));
    await planner("login", { key: PLANNER_KEY + "x" }, 401);
    await planner("login", { key: PLANNER_KEY });
    assert.deepEqual((await planner("list")).companies, []);
  }
});

test("Planner login and preflight reject blank, short and shared credentials", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const settings = vendorSettings();
  for (const PLANNER_KEY of [
    undefined,
    "",
    "        ",
    "  \t      \n",
    "abcdef7",
    "🌿🌿🌿🌿",
    12345678,
    settings.FAMILY_KEY,
    settings.GATE_PIN,
    settings.SESSION_SECRET,
    settings.OTP_HASH_SECRET,
    settings.BRIDGE_SECRET,
    settings.RESEND_API_KEY,
  ]) {
    const config = { ...settings, PLANNER_KEY };
    assert.ok(
      vendorIssues(config).some((issue) => issue.startsWith("PLANNER_KEY")),
    );
    const planner = session(makeVendors(config, memoryVendors()));
    await planner("login", { key: PLANNER_KEY }, 503);
    await planner("list", {}, 401);
  }
});

test("Eight-character planner keys retain the ten-attempt limit and role separation", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const config = { ...env, PLANNER_KEY: "Key!1234" };
  const app = makeVendors(config, memoryVendors());
  const planner = session(app);
  for (const key of [
    "",
    "        ",
    config.FAMILY_KEY,
    config.GATE_PIN,
    ...Array(6).fill("Wrong!99"),
  ])
    await planner("login", { key }, 401);
  await session(app)("login", { key: config.PLANNER_KEY }, 429);
  t.mock.timers.tick(300001);
  await planner("login", { key: config.PLANNER_KEY });
  await planner("list");
  await planner("find", { query: "Kitchen" }, 401);
});

test("Offline vendor checks cover separate credentials, Google URL fallback, timezone and event order without printing values", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("Unexpected network request"),
  );
  const settings = vendorSettings();
  assert.deepEqual(vendorIssues(settings), []);
  assert.deepEqual(
    vendorIssues({
      ...settings,
      GOOGLE_SCRIPT_URL: "",
      VENDOR_SCRIPT_URL: settings.GOOGLE_SCRIPT_URL,
    }),
    [],
  );
  for (const [field, value] of Object.entries({
    PLANNER_KEY: env.FAMILY_KEY,
    VENDOR_RULES: " ",
    VENDOR_SCRIPT_URL: "https://example.invalid",
    VENDOR_CUTOFF: "2026-12-25T18:00",
    VENDOR_GATE_START: "2026-11-31T10:00:00Z",
    VENDOR_GATE_END: "2027-01-05T00:00:00Z",
  })) {
    const issues = vendorIssues({ ...settings, [field]: value });
    assert.ok(
      issues.some((issue) => issue.startsWith(field)),
      field,
    );
    assert.ok(!issues.join("").includes(env.FAMILY_KEY));
  }
  assert.match(
    vendorIssues({
      ...settings,
      VENDOR_CUTOFF: new Date(cfg.end).toISOString(),
    }).join(""),
    /VENDOR_CUTOFF must precede VENDOR_GATE_END/,
  );
  t.mock.timers.setTime(cfg.end);
  assert.match(vendorIssues(settings).join(""), /VENDOR_GATE_END/);
});
