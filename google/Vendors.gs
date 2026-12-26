// Shared by the local simulator and Google Apps Script. Calls run under the store lock.
// The private workbook stores rotation IDs. Signing secrets and signed links stay off the sheet.
function vendorError(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
function vendorText(v, label, max = 90, optional = false) {
  const s =
    typeof v === "string" ? v.replace(/[\s\u0000-\u001f]+/g, " ").trim() : "";
  if ((!optional && !s) || s.length > max)
    vendorError("Check " + label + " (up to " + max + " characters).");
  return s;
}
function vendorPhone(v) {
  let s = vendorText(v, "phone number", 28).replace(/[()\s.-]/g, "");
  if (/^0\d{10}$/.test(s)) s = "+234" + s.slice(1);
  if (/^234\d{10}$/.test(s)) s = "+" + s;
  if (!/^\+[1-9]\d{7,14}$/.test(s))
    vendorError("Enter a Nigerian mobile number or include the country code.");
  return s;
}
function vendorNum(v, min) {
  if (!/^\d{1,3}$/.test(String(v)) || +v < min)
    vendorError("Check your tables and staffing numbers.");
  return +v;
}
function vendorNorm(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}
function vendorPerson(p, old, uid) {
  if (!p || !["Lead", "Server", "Helper", "Driver"].includes(p.role))
    vendorError("Select a role for every person.");
  const first = vendorText(p.first, "first name", 45),
    last = vendorText(p.last, "last name", 60),
    phone = vendorPhone(p.phone);
  const photo = p.photo === undefined ? old?.photo || "" : p.photo;
  if (
    typeof photo !== "string" ||
    photo.length > 24000 ||
    (photo &&
      !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo))
  )
    vendorError("Please replace the photo with a smaller JPEG.");
  const changed =
    old &&
    (old.first !== first ||
      old.last !== last ||
      old.phone !== phone ||
      old.role !== p.role ||
      old.photo !== photo);
  if (changed && old.inAt)
    vendorError("A checked-in person cannot be replaced.", 409);
  return {
    id: old && !changed ? old.id : uid(),
    first,
    last,
    role: p.role,
    phone,
    photo,
    inAt: old?.inAt || 0,
    outAt: old?.outAt || 0,
    reentries: old?.reentries || [],
  };
}
function vendorSave(data, old, uid, now, admin) {
  const b = data || {};
  if (!b.rules || b.rules !== true || b.consent !== true)
    vendorError("Read the event rules and confirm the privacy notice.");
  const name = vendorText(b.name, "company name");
  const service = vendorText(b.service, "service", 140);
  const contact = vendorText(b.contact, "contact name");
  const phone = vendorPhone(b.phone);
  const email = vendorText(b.email, "email", 180, true).toLowerCase();
  if (email && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email))
    vendorError("Check the contact email.");
  if (
    typeof b.arrival !== "string" ||
    !/^(1[01]:[0-5]\d|12:00)$/.test(b.arrival)
  )
    vendorError("Choose a time from 10 am to noon.");
  if (!["Yes", "No"].includes(b.backup))
    vendorError("Select whether you have backup power.");
  if (!Array.isArray(b.vehicles) || b.vehicles.length > 20)
    vendorError("Please check your vehicles.");
  const vehicles = b.vehicles.map((v) => ({
    plate: vendorText(v?.plate, "plate number", 22).toUpperCase(),
    colour: vendorText(v?.colour, "vehicle colour", 35),
  }));
  if (!Array.isArray(b.people) || !b.people.length || b.people.length > 50)
    vendorError("List between 1 and 50 people including drivers.");
  const previous = old?.people || [];
  const people = b.people.map((p) => {
    const prior = p?.id && previous.find((o) => o.id === p.id);
    if (p?.id && !prior)
      vendorError("Refresh this list before making changes.", 409);
    return vendorPerson(p, prior, uid);
  });
  if (
    new Set(people.map((p) => p.id)).size !== people.length ||
    new Set(
      people.map(
        (p) =>
          p.phone + " " + p.first.toLowerCase() + " " + p.last.toLowerCase(),
      ),
    ).size !== people.length
  )
    vendorError("A person is listed twice. Remove the duplicate.");
  if (previous.some((p) => p.inAt && !people.some((q) => q.id === p.id)))
    vendorError("Checked-in people must remain on the list.", 409);
  if (vehicles.length && !people.some((p) => p.role === "Driver"))
    vendorError(
      "Include the driver in the team and choose Driver as their role.",
    );
  const reason = admin ? vendorText(b.reason, "planner reason", 140) : "";
  return {
    id: old?.id || uid(),
    name,
    service,
    contact,
    phone,
    email,
    tables: vendorNum(b.tables, 0),
    staff: vendorNum(b.staff, 1),
    equipment: vendorText(b.equipment, "electrical equipment", 240),
    backup: b.backup,
    vehicles,
    arrival: b.arrival,
    accepted: now,
    people,
    reason,
    created: old?.created || now,
    updated: now,
    version: (old?.version || 0) + 1,
    approved: admin ? now : 0,
    match: admin ? old?.match || "" : "",
    delivery: "Private links ready",
  };
}
function vendorSummary(c) {
  const { editKey, request, fingerprint, mail, ...summary } = c;
  return {
    ...summary,
    revoked: editKey === null,
    people: c.people.map(({ photo, ...p }) => ({
      ...p,
      hasPhoto: !!photo || !!p.hasPhoto,
    })),
  };
}
// The job is committed in the same write as the roster. Keep the provider
// key stable across retries, including recovery after a lost acknowledgement.
function vendorQueue(c, now, uid, request) {
  c.mail = { id: uid(), request, created: now, attempts: 0, due: now };
}
function vendorClaim(c, now, uid) {
  const job = c.mail;
  if (job.attempts >= 5 || now - job.created >= 23 * 3600000) {
    job.done = true;
    c.delivery = "Email failed — check inbox before resending";
    return { id: c.id, delivery: c.delivery };
  }
  job.attempts++;
  job.lease = uid();
  job.due = now + 90000;
  c.delivery = "Email pending — attempt " + job.attempts;
  return { id: c.id, company: c, lease: job.lease };
}
function vendorTransition(list, cmd, now, uid, limit) {
  const { op, id, person, admin } = cmd;
  const reject = () => vendorError("Call the planner", 404);
  if (op === "limit") {
    limit(cmd.bucket, cmd.max, cmd.seconds);
    return {};
  }
  if (now >= cmd.purge) vendorError("This event has closed.", 410);
  const company = list.find((c) => c.id === id);
  const closed = now >= cmd.cutoff;
  if (op === "list") return { companies: list.map(vendorSummary), closed };
  if (op === "claimMail") {
    const pending = list
      .filter((c) => c.mail && !c.mail.done && c.mail.due <= now)
      .sort((a, b) => a.mail.due - b.mail.due);
    return pending.length ? vendorClaim(pending[0], now, uid) : {};
  }
  // Older registrations have no editKey and retain their original signed
  // link until the first rotation. Null explicitly disables access.
  if (!admin && (op === "read" || (op === "save" && cmd.update))) {
    if (!company || company.editKey === null || company.editKey !== cmd.editKey)
      reject();
  }
  if (op === "save") {
    if (!admin && closed)
      vendorError(
        "Registration has closed. Please call the planner for changes.",
        403,
      );
    const existing = cmd.update ? company : null;
    if (cmd.update && !existing) reject();
    if (company && cmd.request && company.request === cmd.request) {
      if (company.fingerprint !== cmd.fingerprint)
        vendorError("Submission changed. Reload before saving.", 409);
      return { company, replay: true };
    }
    if (!cmd.update && company)
      vendorError("This submission was already received.", 409);
    if (existing && existing.version !== cmd.version)
      vendorError(
        "The list has changed. Reopen your private link before saving.",
        409,
      );
    const c = vendorSave(cmd.data, existing, uid, now, admin);
    if (!existing) c.id = id;
    const changedContact =
      !!existing &&
      ["contact", "email", "phone"].some((k) => existing[k] !== c[k]);
    c.editKey = !existing || changedContact ? uid() : existing.editKey;
    c.approvalId = uid();
    c.request = cmd.request;
    c.fingerprint = cmd.fingerprint;
    if (
      list.some((x) => x.id !== id && vendorNorm(x.name) === vendorNorm(c.name))
    )
      vendorError(
        "That company is already registered. Use your private link or call the planner.",
        409,
      );
    if (existing) list[list.indexOf(existing)] = c;
    else list.push(c);
    const result = { company: c, changedContact };
    if (c.editKey === null) c.delivery = "Management link revoked";
    else if (cmd.emailEnabled && c.email) {
      vendorQueue(c, now, uid, cmd.request);
      result.lease = vendorClaim(c, now, uid).lease;
    }
    return result;
  }
  if (op === "find") {
    const q = vendorText(cmd.query, "search", 90).toLowerCase();
    const matches = [];
    for (const c of list.filter((c) => c.approved))
      for (const p of c.people)
        if (
          [
            p.first + " " + p.last,
            c.name,
            ...c.vehicles.map((v) => v.plate),
          ].some((x) => x.toLowerCase().includes(q))
        )
          matches.push({
            id: c.id,
            person: p.id,
            name: p.first + " " + p.last,
            company: c.name,
            role: p.role,
          });
    if (!matches.length) reject();
    return { matches: matches.slice(0, 25) };
  }
  if (!company) reject();
  if (op === "read") return { company, closed };
  if (op === "rotate" || op === "revoke") {
    if (!admin || company.version !== cmd.version)
      vendorError("Refresh the register before changing access.", 409);
    company.editKey = op === "rotate" ? uid() : null;
    delete company.request;
    delete company.fingerprint;
    delete company.mail;
    company.delivery =
      op === "rotate"
        ? "New private link ready — share again"
        : "Management link revoked";
    company.version++;
    return {};
  }
  if (op === "resend") {
    if (!admin || company.editKey === null || !company.email) reject();
    if (company.mail?.request === cmd.request)
      return { delivery: company.delivery };
    if (company.version !== cmd.version)
      vendorError("Refresh before emailing links.", 409);
    if (company.mail && !company.mail.done) {
      if (company.mail.lease && now < company.mail.due)
        vendorError("Email already in progress.", 409);
      company.mail.request = cmd.request;
    } else vendorQueue(company, now, uid, cmd.request);
    return vendorClaim(company, now, uid);
  }
  if (op === "delivery") {
    const job = company.mail;
    if (!job || !cmd.lease || job.lease !== cmd.lease) return { stale: true };
    delete job.lease;
    if (cmd.accepted) {
      job.done = true;
      company.delivery = "Email accepted";
    } else if (!cmd.retry || job.attempts >= 5) {
      job.done = true;
      company.delivery = "Email failed — check address and resend";
    } else {
      job.due = now + Math.max(60000 * 2 ** (job.attempts - 1), cmd.delay || 0);
      company.delivery =
        "Email pending — retry scheduled (" + job.attempts + "/5)";
    }
    return { delivery: company.delivery };
  }
  if (op === "approve") {
    if (cmd.version !== company.version)
      vendorError("Refresh the roster before approval.", 409);
    if (cmd.match && list.some((c) => c.id !== id && c.match === cmd.match))
      vendorError("That expected vendor is already assigned.", 409);
    if (!cmd.allow && company.people.some((p) => p.inAt && !p.outAt))
      vendorError("Check out personnel before suspending the company.", 409);
    company.approved = cmd.allow ? now : 0;
    company.approvalId = uid();
    company.match = cmd.allow ? cmd.match || "" : "";
    company.version++;
    return {};
  }
  const p = company.people.find((p) => p.id === person);
  if (!p) reject();
  const card = {
    id,
    person,
    name: p.first + " " + p.last,
    company: company.name,
    role: p.role,
    approved: !!company.approved,
    arrival: company.arrival,
  };
  if (op === "pass") return card;
  if (!company.approved) reject();
  // A late request from another phone must not act on a later visit.
  const visit = p.reentries?.length || 0;
  const last = p.reentries?.[visit - 1];
  const authorized = !!(
    p.outAt &&
    last &&
    !last.usedAt &&
    last.approvalId === company.approvalId
  );
  if (op === "reentry") {
    if (!admin || company.version !== cmd.version || !p.outAt || authorized)
      vendorError(
        "Refresh and check the departure before authorizing re-entry.",
        409,
      );
    const reason = vendorText(cmd.reason, "re-entry reason", 140);
    if (!p.reentries) p.reentries = [];
    p.reentries.push({
      reason,
      at: now,
      inAt: p.inAt,
      outAt: p.outAt,
      approvalId: company.approvalId,
    });
    company.version++;
    return {};
  }
  if (op === "in" || op === "out") {
    if ((cmd.visit ?? 0) !== visit)
      vendorError("This visit has changed. Scan the pass again.", 409);
    if (op === "in" && p.inAt && !authorized)
      vendorError(
        p.outAt
          ? "Already checked out. Call the planner."
          : "Already inside. No second entry recorded.",
        409,
      );
    if (op === "out" && (!p.inAt || p.outAt))
      vendorError("No open check-in. Call the planner.", 409);
    if (op === "in" && cmd.band !== true)
      vendorError("Confirm the wristband first.");
    if (op === "in") {
      if (authorized) last.usedAt = now;
      p.inAt = now;
      p.outAt = 0;
    } else p.outAt = now;
    company.version++;
  } else if (op !== "scan") reject();
  return {
    ...card,
    visit,
    photo: p.photo,
    ...(p.role === "Driver" ? { vehicles: company.vehicles } : {}),
    reentry: !!p.outAt && authorized,
    inAt: p.inAt,
    outAt: p.outAt,
  };
}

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
