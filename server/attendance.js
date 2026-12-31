import { issue } from "./state.js";
import { attendanceFile } from "./attendance-file.js";

const day = 86400000;

// Africa/Lagos observes WAT (UTC+1) throughout the event, without DST.
export function attendanceDay(date) {
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    issue("Choose a valid attendance date.");
  const start = Date.parse(date + "T00:00:00+01:00");
  return { start, end: start + day };
}

// Only the two successful admit messages written by state.transition carry
// cumulative counts. Match the entire suffix after the stored guest name.
function admissions(guest) {
  const seen = new Set();
  const rows = [];
  for (const event of guest.history ?? []) {
    if (event.x || event.kind || !Number.isSafeInteger(event.at)) continue;
    const name = event.n ?? guest.name;
    if (!event.t?.startsWith(name)) continue;
    const match =
      /^ family (arrived|updated at the gate) · (\d+) children, (\d+) adults$/.exec(
        event.t.slice(name.length),
      );
    if (!match || (event.record && seen.has(event.record))) continue;
    if (event.record) seen.add(event.record);
    rows.push({
      at: event.at,
      initial: match[1] === "arrived",
      children: Number(match[2]),
      adults: Number(match[3]),
      inK: event.inK,
    });
  }
  return rows.sort((a, b) => a.at - b.at);
}

export function attendanceReport(guests, { start, end }) {
  const families = [],
    history = [];
  const totals = { adults: 0, children: 0 };
  const seen = new Set();
  for (const guest of guests) {
    if (!guest.id || seen.has(guest.id)) continue;
    seen.add(guest.id);
    const rows = admissions(guest);
    const family = {
      no: guest.no == null ? "" : String(guest.no).padStart(2, "0"),
      name: guest.name ?? "",
    };
    const indices = new Map([[0, []]]);
    // Child indices only accumulate. A retained snapshot or the final guest
    // row identifies the exact children at that cumulative count.
    for (const row of [...rows, guest]) {
      if (!Array.isArray(row.inK)) continue;
      const kids = [...new Set(row.inK)];
      if (row === guest || kids.length === row.children)
        indices.set(kids.length, kids);
    }

    let adults = 0,
      children = 0,
      priorAdults = 0,
      priorChildren = 0;
    let first, last;
    for (const row of rows) {
      if (row.at >= end) break;
      const addedA = Math.max(0, row.adults - adults);
      const addedK = Math.max(0, row.children - children);
      if (!addedA && !addedK) continue;
      adults += addedA;
      children += addedK;
      if (row.at < start) {
        priorAdults = adults;
        priorChildren = children;
        continue;
      }
      first ??= row.at;
      last = row.at;
      history.push({
        ...family,
        at: row.at,
        adults: addedA,
        children: addedK,
        type: row.initial ? "Initial check-in" : "Subsequent arrival",
      });
    }

    // Older records may only preserve the guest's check-in, with no log
    // entries. Never manufacture a history row or a last admission time.
    if (
      !rows.length &&
      guest.at >= start &&
      guest.at < end &&
      Number.isSafeInteger(guest.at)
    ) {
      first = guest.at;
      adults = guest.inA ?? 0;
      children = new Set(guest.inK ?? []).size;
    }
    if (first == null || adults + children === priorAdults + priorChildren)
      continue;

    const before = indices.get(priorChildren),
      after = indices.get(children);
    const rsvp = guest.rsvp;
    const names =
      before && after
        ? after
            .filter((i) => !before.includes(i))
            .map((i) => rsvp?.kids?.[i]?.n)
            .filter(Boolean)
            .join(", ")
        : "";
    const partial =
      rsvp?.coming && (adults < rsvp.adults || children < rsvp.kids?.length);
    const admittedA = adults - priorAdults,
      admittedK = children - priorChildren;
    totals.adults += admittedA;
    totals.children += admittedK;
    families.push({
      ...family,
      phone: guest.phone ?? "",
      email: guest.email ?? "",
      reply:
        rsvp?.coming === true
          ? "Confirmed"
          : rsvp?.coming === false
            ? "Declined"
            : "",
      expectedA: rsvp?.adults ?? "",
      expectedK: rsvp?.kids?.length ?? "",
      adults: admittedA,
      children: admittedK,
      names,
      first,
      last,
      status: partial ? "Partially checked in" : "Checked in",
    });
  }
  families.sort((a, b) => a.first - b.first || a.no.localeCompare(b.no));
  history.sort((a, b) => a.at - b.at || a.no.localeCompare(b.no));
  return { families, history, totals };
}

export async function attendanceResponse(
  { date, format },
  db,
  getEvent,
  headers,
) {
  if (!["xlsx", "csv"].includes(format)) issue("Choose Excel or CSV.");
  const range = attendanceDay(date);
  const report = attendanceReport(
    await db({ action: "exportAttendance", ...range }),
    range,
  );
  if (!report.families.length)
    issue("No check-in records were found for the selected date.", 404);
  const invitation = format === "xlsx" ? (await getEvent()).invitation : null;
  const file = await attendanceFile(report, date, format, invitation);
  headers.set(
    "Content-Type",
    format === "csv"
      ? "text/csv; charset=utf-8"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  headers.set(
    "Content-Disposition",
    'attachment; filename="The-Fairy-Post-Attendance-' +
      date +
      "." +
      format +
      '"',
  );
  return new Response(file, { headers });
}
