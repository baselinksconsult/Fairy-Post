// Add the advanced Google Sheets service (identifier Sheets) before setupVendors.
// Call vendorPost(body.cmd) only after validating BRIDGE_SECRET in doPost, before any other lock.
const vendorCompanyHeaders = [
  "Company ID",
  "Company",
  "Providing",
  "Contact",
  "WhatsApp",
  "Email",
  "Tables",
  "Staff",
  "Equipment",
  "Backup",
  "Vehicles",
  "Arrival WAT",
  "Rules and consent WAT",
  "Approval",
  "Delivery",
  "Planner note",
  "Checked in",
  "Company data",
];
const vendorPeopleHeaders = [
  "Person ID",
  "Company ID",
  "Company",
  "First",
  "Last",
  "Role",
  "Phone",
  "In WAT",
  "Out WAT",
  "Person data",
  "Private photo",
];
function vendorDate(t) {
  return t
    ? Utilities.formatDate(new Date(t), "Africa/Lagos", "yyyy-MM-dd HH:mm:ss")
    : "";
}
function vendorBook() {
  const bookId = PropertiesService.getScriptProperties().getProperty("BOOK_ID");
  if (!bookId) vendorError("Run setup first.", 503);
  return SpreadsheetApp.openById(bookId);
}
function setupVendors() {
  const book = vendorBook();
  for (const [name, labels] of [
    ["Vendors", vendorCompanyHeaders],
    ["Vendor people", vendorPeopleHeaders],
  ]) {
    const s = book.getSheetByName(name) || book.insertSheet(name);
    if (!s.getLastRow()) {
      s.appendRow(labels);
      s.setFrozenRows(1);
      s.getRange(1, 1, 1, labels.length)
        .setBackground("#63316f")
        .setFontColor("#ffffff");
      s.hideColumns(name === "Vendors" ? 18 : 10, name === "Vendors" ? 1 : 2);
    }
    vendorCheckHeaders(s, labels);
  }
  if (
    !ScriptApp.getProjectTriggers().some(
      (t) => t.getHandlerFunction() === "purgeVendorData",
    )
  )
    ScriptApp.newTrigger("purgeVendorData").timeBased().everyHours(1).create();
}
function vendorCheckHeaders(s, labels) {
  if (
    !s ||
    JSON.stringify(s.getRange(1, 1, 1, labels.length).getValues()[0]) !==
      JSON.stringify(labels)
  )
    vendorError("Run setupVendors or check vendor sheet columns.", 503);
}
function vendorReply(value) {
  return ContentService.createTextOutput(JSON.stringify({...value, vendorProtocol: 2})).setMimeType(
    ContentService.MimeType.JSON,
  );
}
function vendorPost(cmd) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000))
    return vendorReply({
      status: 503,
      busy: true,
      error: "Roster busy. Please retry.",
    });
  try {
    const now = Date.now();
    if (now >= Date.parse("2027-01-03T23:00:00+01:00"))
      vendorError("This event has closed.", 410);
    const limit = (key, max, seconds) => {
      const cache = CacheService.getScriptCache(),
        k = "vendor-" + key,
        n = Number(cache.get(k) || 0);
      if (n >= max) vendorError("Too many attempts. Please try later.", 429);
      cache.put(k, String(n + 1), seconds);
    };
    if (cmd.op === "limit")
      return vendorReply({ data: vendorTransition([], cmd, now, null, limit) });
    const book = vendorBook();
    const vendors = book.getSheetByName("Vendors"),
      staff = book.getSheetByName("Vendor people");
    vendorCheckHeaders(vendors, vendorCompanyHeaders);
    vendorCheckHeaders(staff, vendorPeopleHeaders);
    const rows = (s, col, count) =>
      s.getLastRow() < 2
        ? []
        : s.getRange(2, col, s.getLastRow() - 1, count).getValues();
    const indexes = new Map(),
      locations = new Map(),
      vacant = [];
    const companies = [];
    rows(vendors, 18, 1).forEach(([json], i) => {
      if (!json) return;
      const c = JSON.parse(json);
      c.people = [];
      indexes.set(c.id, i + 2);
      companies.push(c);
    });
    const byId = new Map(companies.map((c) => [c.id, c]));
    rows(staff, 10, 1).forEach(([json], i) => {
      if (!json) {
        vacant.push(i + 2);
        return;
      }
      const p = JSON.parse(json);
      const c = byId.get(p.companyId);
      if (!c) vendorError("Check the vendor list.", 503);
      locations.set(p.id, i + 2);
      if (
        cmd.id === c.id &&
        (["save", "read"].includes(cmd.op) ||
          (cmd.person === p.id && ["scan", "in", "out", "reentry"].includes(cmd.op))) &&
        p.hasPhoto
      )
        p.photo = staff.getRange(i + 2, 11).getValue();
      c.people.push(p);
    });
    const previous = byId.get(cmd.id);
    const before = previous ? previous.people.map((p) => p.id) : [];
    const value = vendorTransition(
      companies,
      cmd,
      now,
      () => Utilities.getUuid().replace(/-/g, ""),
      limit,
    );
    const target = cmd.op === "claimMail" ? value.id : cmd.id;
    if (target && !value.replay && !value.stale &&
        ["approve", "save", "in", "out", "delivery", "claimMail", "resend", "rotate", "revoke", "reentry"].includes(cmd.op)) {
      const c = companies.find((v) => v.id === target);
      const { people, ...meta } = c;
      const data = [];
      const n = indexes.get(c.id) || vendors.getLastRow() + 1;
      if (n > vendors.getMaxRows())
        vendors.insertRowsAfter(vendors.getMaxRows(), 100);
      data.push({
        range: "'Vendors'!A" + n + ":R" + n,
        values: [
          [
            c.id,
            c.name,
            c.service,
            c.contact,
            c.phone,
            c.email,
            c.tables,
            c.staff,
            c.equipment,
            c.backup,
            c.vehicles.map((v) => v.plate + " " + v.colour).join(", "),
            c.arrival,
            vendorDate(c.accepted),
            c.approved ? "Approved" : "Review",
            c.delivery,
            c.reason,
            people.filter((p) => p.inAt).length,
            JSON.stringify(meta),
          ],
        ],
      });
      if (["save", "in", "out", "reentry"].includes(cmd.op)) {
        for (const pid of before)
          if (!people.some((p) => p.id === pid)) {
            const i = locations.get(pid);
            vacant.push(i);
          }
        let next = staff.getLastRow() + 1;
        const used = new Set();
        for (const p of people) {
          if (cmd.op !== "save" && p.id !== cmd.person) continue;
          const i = locations.get(p.id) || vacant.shift() || next++;
          if (i > staff.getMaxRows())
            staff.insertRowsAfter(staff.getMaxRows(), 100);
          used.add(i);
          const { photo, ...rest } = p;
          data.push({
            range: "'Vendor people'!A" + i + ":K" + i,
            values: [
              [
                p.id,
                c.id,
                c.name,
                p.first,
                p.last,
                p.role,
                p.phone,
                vendorDate(p.inAt),
                vendorDate(p.outAt),
                JSON.stringify({ ...rest, companyId: c.id, hasPhoto: !!photo }),
                photo || "",
              ],
            ],
          });
        }
        for (const pid of before)
          if (
            !people.some((p) => p.id === pid) &&
            !used.has(locations.get(pid))
          ) {
            const i = locations.get(pid);
            data.push({
              range: "'Vendor people'!A" + i + ":K" + i,
              values: [Array(11).fill("")],
            });
          }
      }
      SpreadsheetApp.flush();
      Sheets.Spreadsheets.Values.batchUpdate(
        { valueInputOption: "RAW", data },
        book.getId(),
      );
    }
    return vendorReply({ data: value });
  } catch (e) {
    return vendorReply({
      status: e.status || 503,
      error: e.status
        ? e.message
        : "Vendor storage failed. Check the Sheets service and tabs.",
    });
  } finally {
    lock.releaseLock();
  }
}
function purgeVendorData() {
  if (Date.now() < Date.parse("2027-01-03T23:00:00+01:00")) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const book = vendorBook(),
      companies = book.getSheetByName("Vendors"),
      people = book.getSheetByName("Vendor people");
    vendorCheckHeaders(companies, vendorCompanyHeaders);
    vendorCheckHeaders(people, vendorPeopleHeaders);
    if (people.getLastRow() > 1)
      people.getRange(2, 1, people.getLastRow() - 1, 11).clearContent();
    const n = companies.getLastRow() - 1;
    if (n > 0)
      for (const [col, width] of [
        [1, 1],
        [3, 14],
        [18, 1],
      ])
        companies.getRange(2, col, n, width).clearContent();
    SpreadsheetApp.flush();
    for (const t of ScriptApp.getProjectTriggers())
      if (t.getHandlerFunction() === "purgeVendorData")
        ScriptApp.deleteTrigger(t);
  } finally {
    lock.releaseLock();
  }
}
