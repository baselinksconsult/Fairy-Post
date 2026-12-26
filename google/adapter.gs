// The Fairy Post | Private Google Sheets and Forms connector
// Paste the entire file into Code.gs in ONE private Apps Script project.
// Set BRIDGE_SECRET and the environment's HTTPS SYNC_URL in Script properties.
// Run setup, syncNow and installSync for guest sync. Vendors also require Vendors.gs
// and a web app deployment. See the vendor setup instructions in README.md.
function syncUrl_(props) {
  const url = props.getProperty("SYNC_URL") || "";
  if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\/api\/sync$/i.test(url))
    throw Error("Set SYNC_URL to this environment's HTTPS /api/sync endpoint.");
  return url;
}
const questions = [
  "Record ID",
  "Type",
  "Family number",
  "Guest",
  "Attending",
  "Adults",
  "Children",
  "Food notes",
  "Wish",
];
const statusColumns = [
  "Guest ID",
  "Guest",
  "Phone",
  "Email",
  "Invitation",
  "Verification",
  "Method",
  "Verified at",
  "Last requested",
  "Delivery",
  "RSVP",
  "Check-in",
  "Adults",
  "Children",
  "Organiser notification",
  "Provider status",
];
function columnsFor(g) {
  if (!g) return statusColumns.map(() => "");
  const verified = !!(g.verified || g.device);
  return [
    g.id,
    g.name,
    g.phone,
    g.email,
    g.openedAt || verified ? "Opened" : "Created",
    verified ? "Verified" : "Unverified",
    g.verifiedVia || (verified ? "whatsapp" : ""),
    g.verifiedAt ? new Date(g.verifiedAt) : "",
    g.requestedAt ? new Date(g.requestedAt) : "",
    g.delivery,
    g.rsvp ? (g.rsvp.coming ? "Confirmed" : "Declined") : "Awaiting reply",
    g.status === 3 ? "Checked in" : "Awaiting arrival",
    g.rsvp ? String(g.rsvp.adults) : "",
    g.rsvp ? String(g.rsvp.kids.length) : "",
    g.notification,
    g.receipt,
  ].map((v) => (v instanceof Date ? v : safeText(v)));
}
const historyColumns = [
  "Time",
  "Activity",
  "Event data",
  "Guest snapshot",
  "Form delivery",
  "Record ID",
];

function config_() {
  const p = PropertiesService.getScriptProperties();
  const secret = p.getProperty("BRIDGE_SECRET") || "";
  if (secret.trim().length < 32 || secret !== secret.trim())
    throw Error(
      "Set BRIDGE_SECRET in Script properties. Copy the production value exactly without quotes or extra spaces.",
    );
  syncUrl_(p);
  return p;
}
function history_(book, initialize) {
  let sheet = book.getSheetByName("History");
  if (!sheet && initialize) sheet = book.insertSheet("History");
  if (!sheet) throw Error("Missing History tab. Check BOOK_ID and run setup.");
  const names = historyColumns.concat(statusColumns);
  const last = sheet.getLastRow();
  if (sheet.getMaxColumns() < names.length) {
    if (!initialize) throw Error("Missing History columns. Run setup.");
    sheet.insertColumnsAfter(
      sheet.getMaxColumns(),
      names.length - sheet.getMaxColumns(),
    );
  }
  const range = sheet.getRange(1, 1, 1, names.length);
  const existing = range.getValues()[0];
  // Older workbooks called the contact number WhatsApp. Preserve their header.
  if (existing[8] === "WhatsApp") names[8] = "WhatsApp";
  names.forEach((name, i) => {
    if (existing[i] === name) return;
    if (
      !initialize ||
      existing[i] ||
      (last > 1 && !sheet.getRange(2, i + 1, last - 1, 1).isBlank())
    )
      throw Error(
        "Unexpected History column " +
          (i + 1) +
          ". Check the original workbook and headers before continuing.",
      );
  });
  if (initialize) {
    if (names.some((label, i) => label !== existing[i]))
      range.setValues([names]);
    if (!last) {
      range
        .setBackground("#65376e")
        .setFontColor("#ffffff")
        .setFontWeight("bold");
      sheet.setFrozenRows(1);
      sheet.setColumnWidths(1, names.length, 155);
      sheet.setColumnWidth(2, 345);
      sheet.setColumnWidth(10, 230);
    }
  }
  return sheet;
}
function checkForm_(form, bookId) {
  const items = form.getItems(FormApp.ItemType.TEXT);
  if (
    items.length !== questions.length ||
    items.some((item, i) => item.asTextItem().getTitle() !== questions[i])
  )
    throw Error(
      "Check FORM_ID and the nine original short-answer questions in order.",
    );
  if (form.getDestinationId() !== bookId)
    throw Error(
      "The form is linked to another workbook. Check FORM_ID and BOOK_ID.",
    );
}
function setup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const p = config_();
    let bookId = p.getProperty("BOOK_ID"),
      formId = p.getProperty("FORM_ID");
    if (formId && !bookId)
      throw Error("Keep the original BOOK_ID together with FORM_ID.");
    let book;
    if (bookId) book = SpreadsheetApp.openById(bookId);
    else {
      book = SpreadsheetApp.create("The Fairy Post · Private guest list");
      bookId = book.getId();
      p.setProperty("BOOK_ID", bookId);
      book.getSheets()[0].setName("History");
    }
    history_(book, true);
    let form;
    if (formId) form = FormApp.openById(formId);
    else {
      form = FormApp.create("The Fairy Post · Replies and wishes");
      p.setProperty("FORM_ID", form.getId());
      questions.forEach((q) => form.addTextItem().setTitle(q));
      form.setDestination(FormApp.DestinationType.SPREADSHEET, bookId);
      form.setAllowResponseEdits(false).setPublishingSummary(false);
    }
    checkForm_(form, bookId);
    SpreadsheetApp.flush();
    console.log("Private workbook " + book.getUrl());
    console.log("Form editor " + form.getEditUrl());
    console.log("Setup complete. Run syncNow to test the site connection.");
  } finally {
    lock.releaseLock();
  }
}

function syncNow() {
  const p = config_();
  const bookId = p.getProperty("BOOK_ID"),
    formId = p.getProperty("FORM_ID");
  if (!bookId || !formId) throw Error("Run setup first.");
  checkForm_(FormApp.openById(formId), bookId);
  const result = syncHistory();
  if (!result) return;
  const pending = retryPending();
  console.log(
    "Site connected. Records received " +
      result.received +
      ", new History rows " +
      result.added +
      ", pending form entries " +
      pending +
      ".",
  );
  if (pending)
    console.warn(
      "Run retryPending again or check the linked form and its permissions.",
    );
  if (result.received === 100)
    console.log(
      "A full batch arrived. The next run will check for more records.",
    );
}
function installSync() {
  const p = config_();
  if (!p.getProperty("BOOK_ID") || !p.getProperty("FORM_ID"))
    throw Error("Run setup and syncNow first.");
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const mine = syncTriggers_();
    if (mine.length === 1 && mine[0].getHandlerFunction() === "syncNow") {
      console.log(
        "A syncNow schedule already exists. Check Triggers to confirm its interval.",
      );
      return;
    }
    if (mine.length)
      throw Error(
        "Earlier sync triggers exist. Keep the existing pair or run stopSync before installing this schedule.",
      );
    ScriptApp.newTrigger("syncNow").timeBased().everyMinutes(5).create();
    console.log("Automatic sync installed. One owner, every five minutes.");
  } finally {
    lock.releaseLock();
  }
}
function syncTriggers_() {
  return ScriptApp.getProjectTriggers().filter(
    (t) =>
      t.getEventType() === ScriptApp.EventType.CLOCK &&
      ["syncHistory", "retryPending", "syncNow"].includes(
        t.getHandlerFunction(),
      ),
  );
}
function stopSync() {
  syncTriggers_().forEach((t) => ScriptApp.deleteTrigger(t));
  console.log(
    "This account’s Fairy Post sync schedules are stopped. Your records are unchanged.",
  );
}
function safeText(input) {
  const text = String(input || "");
  return /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
}
function submitRecord(form, record, event, guest) {
  const r = guest && guest.rsvp;
  const fields = [
    record,
    event.kind,
    event.no,
    event.n,
    r ? (r.coming ? "Yes" : "No") : "",
    r ? String(r.adults) : "",
    r ? r.kids.map((k) => k.n).join(", ") : "",
    r ? r.notes : "",
    event.value,
  ];
  const response = form.createResponse();
  const items = form.getItems(FormApp.ItemType.TEXT);
  if (items.length !== questions.length)
    throw new Error("Unexpected form fields");
  fields.forEach((value, i) => {
    const item = items[i].asTextItem();
    if (item.getTitle() !== questions[i])
      throw new Error("Unexpected field order");
    if (value !== "" && value != null)
      response.withItemResponse(item.createResponse(safeText(value)));
  });
  response.submit();
}
function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
// Vendor operations and read-only export of earlier History rows share this authenticated entry point.
function doPost(e) {
  try {
    const p = PropertiesService.getScriptProperties();
    const body = JSON.parse(e.postData.contents);
    if (
      typeof body.secret !== "string" ||
      body.secret.length < 32 ||
      body.secret !== p.getProperty("BRIDGE_SECRET")
    )
      return reply({ status: 403, error: "Invalid connection." });
    const cmd = body.cmd;
    if (cmd?.action === "vendor") return vendorPost(cmd);
    if (
      cmd.action !== "export" ||
      !Number.isInteger(cmd.offset) ||
      cmd.offset < 0
    )
      return reply({ status: 400, error: "Invalid export." });
    const sheet = SpreadsheetApp.openById(
      p.getProperty("BOOK_ID"),
    ).getSheetByName("History");
    const count = Math.max(
      0,
      Math.min(100, sheet.getLastRow() - 1 - cmd.offset),
    );
    const rows = count
      ? sheet
          .getRange(2 + cmd.offset, 3, count, 4)
          .getValues()
          .map(([event, guest, status, record]) => {
            const snapshot = guest ? JSON.parse(guest) : null;
            if (snapshot) {
              delete snapshot.challenge;
              delete snapshot.challenges;
              delete snapshot.pendingOtp;
            }
            return { record, event: JSON.parse(event), snapshot };
          })
      : [];
    return reply({ data: { rows } });
  } catch {
    return reply({ status: 503, error: "Could not export the guest list." });
  }
}
function syncRequest(props, body) {
  const r = UrlFetchApp.fetch(syncUrl_(props), {
    method: "post",
    headers: { Authorization: "Bearer " + props.getProperty("BRIDGE_SECRET") },
    contentType: "application/json",
    payload: JSON.stringify(body),
    followRedirects: false,
    muteHttpExceptions: true,
  });
  const status = r.getResponseCode();
  if (status === 403)
    throw Error(
      "HTTP 403. Check that BRIDGE_SECRET matches Vercel Production and the current deployment.",
    );
  if (status !== 200)
    throw Error(
      "Sync failed with HTTP " +
        status +
        ". Check SYNC_URL and the live deployment.",
    );
  const data = JSON.parse(r.getContentText());
  if (body.ack ? data.ok !== true : !Array.isArray(data.rows))
    throw Error("Unexpected reply from the sync endpoint.");
  return data;
}
// The server clears a guest snapshot after acknowledgement. Flush the sheet first.
function syncHistory() {
  const props = config_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    console.log("Another sync is running. Try again shortly.");
    return;
  }
  const fresh = [];
  let rows;
  try {
    const sheet = history_(
      SpreadsheetApp.openById(props.getProperty("BOOK_ID")),
      false,
    );
    rows = syncRequest(props, {}).rows;
    if (!rows.length) return { received: 0, added: 0 };
    const last = sheet.getLastRow();
    const ids = new Set(
      last > 1
        ? sheet
            .getRange(2, 6, last - 1, 1)
            .getValues()
            .flat()
        : [],
    );
    const values = [];
    for (const { record, event, snapshot } of rows) {
      if (!record || !event)
        throw Error("Missing record ID or event. Batch not acknowledged.");
      if (ids.has(record)) continue;
      ids.add(record);
      const send = event.kind === "RSVP" || event.kind === "Wish";
      values.push([
        new Date(event.at),
        safeText(event.t),
        JSON.stringify(event),
        snapshot ? JSON.stringify(snapshot) : "",
        send ? "Pending" : "",
        record,
        ...columnsFor(snapshot),
      ]);
      fresh.push(event);
    }
    if (values.length) {
      const extra = last + values.length - sheet.getMaxRows();
      if (extra > 0)
        sheet.insertRowsAfter(sheet.getMaxRows(), Math.max(500, extra));
      sheet
        .getRange(last + 1, 1, values.length, 6 + statusColumns.length)
        .setValues(values);
    }
    SpreadsheetApp.flush();
    syncRequest(props, { ack: rows.map((r) => r.record) });
  } finally {
    lock.releaseLock();
  }
  const team = props.getProperty("TEAM_EMAIL");
  if (team)
    for (const event of fresh)
      if (event.kind === "Note")
        MailApp.sendEmail(team, "The Fairy Post · Family note", event.value);
  return { received: rows.length, added: fresh.length };
}
function retryPending() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const p = config_(),
      bookId = p.getProperty("BOOK_ID");
    const sheet = history_(SpreadsheetApp.openById(bookId), false);
    const last = sheet.getLastRow();
    if (last <= 1) return 0;
    const pending = sheet
      .getRange(2, 5, last - 1, 1)
      .getValues()
      .map(([status], i) => (status === "Pending" ? i + 2 : 0))
      .filter(Boolean);
    if (!pending.length) return 0;
    const form = FormApp.openById(p.getProperty("FORM_ID"));
    checkForm_(form, bookId);
    const sent = new Set(
      form.getResponses().map((r) => r.getItemResponses()[0]?.getResponse()),
    );
    let remaining = pending.length;
    for (const i of pending.slice(0, 40)) {
      try {
        const [event, guest, , record] = sheet
          .getRange(i, 3, 1, 4)
          .getValues()[0];
        if (!record) throw Error("Missing record ID");
        if (!sent.has(record)) {
          submitRecord(
            form,
            record,
            JSON.parse(event),
            guest ? JSON.parse(guest) : null,
          );
          sent.add(record);
        }
        sheet.getRange(i, 5).setValue("Sent");
        remaining--;
      } catch {
        console.warn("Form record remains pending at History row " + i);
      }
    }
    SpreadsheetApp.flush();
    return remaining;
  } finally {
    lock.releaseLock();
  }
}
