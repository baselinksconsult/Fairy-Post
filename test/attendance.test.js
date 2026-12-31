import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { attendanceDay, attendanceReport } from "../server/attendance.js";
import { makeHandler } from "../server/handler.js";
import { staffSession } from "../server/staff.js";
import { transition } from "../server/state.js";

const date = "2026-12-28",
  range = attendanceDay(date);
const { start, end } = range;
const env = {
  SESSION_SECRET: "test".repeat(10),
  FAMILY_KEY: "family-test-key",
  GATE_PIN: "123456",
  PLANNER_KEY: "planner-only",
  FAIRY_EVENT_JSON: JSON.stringify({
    invitation: { name: "Test", title: "Birthday", occasion: "December" },
    directions: "",
    messages: [],
  }),
};
const session = (role, expires = Date.now() + 60000) =>
  staffSession(env, role, expires);
const signed = "fp_family=" + session("family");

function request(handler, body = {}, cookie = signed, site = "same-origin") {
  return handler(
    new Request("https://example.test/api/fairy", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie,
        "sec-fetch-site": site,
      },
      body: JSON.stringify({
        action: "exportAttendance",
        date,
        format: "csv",
        ...body,
      }),
    }),
  );
}

function family(no = 1, name = "Test Guest") {
  return {
    id: "hidden-id-" + no,
    no,
    name,
    phone: "08001234567",
    email: "test@example.test",
    code: "hidden-code",
    device: "hidden-device",
    rsvp: {
      coming: true,
      adults: 3,
      kids: [{ n: "Ayo" }, { n: "Ada" }, { n: "Absent" }],
      notes: "hidden-note",
    },
    status: 2,
    version: 1,
    inA: 0,
    inK: [],
    at: null,
    history: [],
  };
}

function admit(g, at, adults, kids) {
  const { event } = transition(
    [g],
    [],
    { action: "admit", id: g.id, version: g.version, adults, kids },
    at,
  );
  event.record = g.id + "-" + g.version;
  g.history.push(event);
  return event;
}

function xlsx(bytes) {
  const files = unzipSync(new Uint8Array(bytes));
  return Object.fromEntries(
    Object.entries(files).map(([path, data]) => [path, strFromU8(data)]),
  );
}

test("Only a current family session may export, with valid same-origin parameters", async () => {
  let reads = 0;
  const handler = makeHandler(env, () => {
    reads++;
    return [];
  });
  for (const cookie of [
    "",
    "fp_browser=guest",
    "fp_family=" + session("family", Date.now() - 1),
    "fp_gate=" + session("gate"),
    "fp_family=" + session("planner"),
    "fp_family=" + session("gate"),
  ]) {
    const response = await request(handler, { role: "family" }, cookie);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  assert.equal((await request(handler, {}, signed, "cross-site")).status, 403);
  for (const body of [
    { date: "2026-02-29" },
    { date: "bad" },
    { date: null },
    { format: "pdf" },
    { date: "2026-12-28\r\nx" },
  ])
    assert.equal((await request(handler, body)).status, 400);
  assert.equal(reads, 0);
});

test("WAT boundaries, prior cumulative counts, snapshots, duplicates and subsequent arrivals", () => {
  assert.equal(start, Date.parse("2026-12-27T23:00:00Z"));
  assert.equal(end, Date.parse("2026-12-28T23:00:00Z"));
  const g = family();
  const before = admit(g, start - 1, 1, [1]);
  const first = admit(g, start, 1, [1, 0]);
  g.history.push(
    { ...first },
    { ...first, record: "duplicate", at: start + 123 },
  );
  g.history.push({ ...first, t: "Repeat pass refused for Test Guest", x: 1 });
  admit(g, end - 1, 2, [1, 0]);
  admit(g, end, 3, [1, 0]);
  const report = attendanceReport([g, structuredClone(g), family(2)], range);
  assert.deepEqual(report.totals, { adults: 1, children: 1 });
  assert.equal(report.families.length, 1);
  assert.deepEqual(
    report.history.map((e) => [e.at, e.adults, e.children, e.type]),
    [
      [start, 0, 1, "Subsequent arrival"],
      [end - 1, 1, 0, "Subsequent arrival"],
    ],
  );
  assert.equal(report.families[0].names, "");
  assert.equal(report.families[0].status, "Partially checked in");
  before.inK = [1];
  assert.equal(attendanceReport([g], range).families[0].names, "Ayo");
  assert.deepEqual(attendanceReport([g], attendanceDay("2026-12-29")).totals, {
    adults: 1,
    children: 0,
  });
});

test("Empty day, scan without admission, rejected scan and RSVP alone never trigger a download", async () => {
  const g = family(),
    later = family(2);
  g.history.push(
    { at: start, n: g.name, t: "Live pass scanned for " + g.name },
    {
      at: start,
      n: g.name,
      t: g.name + " family arrived · 1 children, 1 adults",
      x: 1,
    },
  );
  admit(later, end, 2, []);
  for (const format of ["xlsx", "csv"]) {
    const response = await request(
      makeHandler(env, () => [g, later]),
      { format },
    );
    assert.equal(response.status, 404);
    assert.equal(response.headers.has("content-disposition"), false);
    assert.equal(
      (await response.json()).error,
      "No check-in records were found for the selected date.",
    );
  }
});

test("Stored check-in without RSVP remains countable without invented fields or history", () => {
  const g = {
    ...family(),
    rsvp: null,
    at: start,
    status: 3,
    inA: 1,
    inK: [0, 0],
  };
  const report = attendanceReport([g], range);
  assert.deepEqual(report.totals, { adults: 1, children: 1 });
  assert.equal(report.history.length, 0);
  const [row] = report.families;
  assert.deepEqual(
    [row.reply, row.expectedA, row.expectedK, row.names, row.last],
    ["", "", "", "", undefined],
  );
});

test("Excel workbook has branded filtered sheets, frozen headers, true totals, text IDs and no formulas", async () => {
  const g = family(2, "=1+2");
  admit(g, start, 1, [1]);
  admit(g, start + 1000, 2, [1, 0]);
  const handler = makeHandler(env, (cmd) => {
    assert.deepEqual(cmd, { action: "exportAttendance", start, end });
    return [g, family(3)];
  });
  const response = await request(handler, { format: "xlsx" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /spreadsheetml.sheet/);
  assert.match(
    response.headers.get("content-disposition"),
    /The-Fairy-Post-Attendance-2026-12-28\.xlsx/,
  );
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const files = xlsx(await response.arrayBuffer());
  const shared = files["xl/sharedStrings.xml"];
  const [summary, guests, history] = [1, 2, 3].map(
    (i) => files["xl/worksheets/sheet" + i + ".xml"],
  );
  assert.match(
    files["xl/workbook.xml"],
    /Attendance Summary.*Checked-in Guests.*Attendance History/s,
  );
  assert.match(files["xl/styles.xml"], /6C2F78/i);
  for (const sheet of [summary, guests, history]) {
    assert.match(sheet, /state="frozen"/);
    assert.doesNotMatch(sheet, /<f[ >]/);
  }
  for (const [row, value] of [
    [5, 1],
    [6, 2],
    [7, 2],
    [8, 4],
  ])
    assert.match(
      summary,
      new RegExp('<c r="B' + row + '"[^>]*><v>' + value + "</v>"),
    );
  assert.match(guests, /<autoFilter ref="A1:P2"/);
  assert.match(history, /<autoFilter ref="A1:H3"/);
  for (const col of ["B", "C", "D"])
    assert.match(guests, new RegExp('<c r="' + col + '2"[^>]*t="s"'));
  for (const text of [
    "02",
    "08001234567",
    "=1+2",
    "Ada, Ayo",
    "Test · Birthday",
    "Initial check-in",
    "Subsequent arrival",
  ])
    assert.ok(shared.includes(">" + text + "<"), text);
  assert.doesNotMatch(shared, /hidden-|Absent/);
});

test("UTF-8 CSV escapes quotes, newlines and formula prefixes, preserves WAT and padded numbers", async () => {
  const g = family(4, ' \t=SUM(1,2) "Ọlá"\nTest');
  g.phone = "+2348001234567";
  g.email = "@invalid";
  g.rsvp.kids[1].n = "-formula";
  admit(g, start, 1, [1]);
  admit(g, end - 1, 2, [1]);
  const response = await request(makeHandler(env, () => [g]));
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type"),
    /text\/csv; charset=utf-8/,
  );
  assert.match(response.headers.get("content-disposition"), /2026-12-28\.csv/);
  const csv = Buffer.from(await response.arrayBuffer()).toString();
  assert.ok(csv.startsWith('\uFEFF"Serial Number"'));
  assert.ok(
    csv.includes(
      '"\u002704","\u0027 \t=SUM(1,2) ""Ọlá""\nTest","\u0027+2348001234567","\u0027@invalid"',
    ),
  );
  assert.ok(
    csv.includes(
      '"2","1","3","\u0027-formula","2026-12-28","00:00:00","23:59:59"',
    ),
  );
  assert.ok(csv.endsWith("\r\n"));
  assert.doesNotMatch(csv, /hidden-|Absent/);
});

for (const size of [100, 500, 1000]) {
  test(
    "Complete CSV and XLSX for " +
      size +
      " checked-in families with matching names",
    async () => {
      const guests = Array.from({ length: size }, (_, i) => {
        const g = family(i + 1);
        admit(g, start + i, 2, [0, 1]);
        return g;
      });
      const handler = makeHandler(env, () => guests);
      const csv = await (await request(handler)).text();
      assert.equal(csv.trimEnd().split("\r\n").length, size + 1);
      const files = xlsx(
        await (await request(handler, { format: "xlsx" })).arrayBuffer(),
      );
      for (const sheet of [2, 3])
        assert.equal(
          files["xl/worksheets/sheet" + sheet + ".xml"].match(/<row /g).length,
          size + 1,
        );
      assert.match(
        files["xl/worksheets/sheet1.xml"],
        new RegExp('<c r="B8"[^>]*><v>' + size * 4 + "</v>"),
      );
    },
  );
}
