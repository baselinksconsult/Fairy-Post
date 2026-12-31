const $ = (s) => document.querySelector(s);
const main = $("#main"),
  path = location.pathname.replace(/\/$/, ""),
  isPlanner = path === "/planner";
let token = ["/vendors/manage", "/vendors/pass"].includes(path)
  ? location.hash.slice(1)
  : "";
addEventListener("hashchange", () => location.reload());
addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const stamp = (t) =>
  t
    ? new Date(t).toLocaleString("en-GB", {
        timeZone: "Africa/Lagos",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }) + " WAT"
    : "—";
const crest = '<img class="crest" alt="" src="/a/crest.webp">';
const btn = (text, fn, css = "ghost", id = "") =>
  `<button type="button" class="${css}" data-do="${fn}" data-id="${id}">${text}</button>`;
const tools = {};
let cfg, timer, poll;
function notify(message) {
  clearTimeout(timer);
  $("#toast").textContent = message;
  timer = setTimeout(() => ($("#toast").textContent = ""), 4600);
}
async function api(op, params = {}) {
  const r = await fetch("/api/vendors", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op, ...params }),
    signal: AbortSignal.timeout(55000),
  });
  const result = await r.json();
  if (!r.ok)
    throw Object.assign(new Error(result.error || "Please try again."), {
      status: r.status,
    });
  return result;
}
function failure(e) {
  const msg = e.status
    ? e.message
    : "Could not complete that action. Check your connection and try again.";
  if (isPlanner && e.status === 401 && !$("#login")) return login();
  if ($("#error")) $("#error").textContent = msg;
  notify(msg);
}
async function run(el, fn) {
  if (el?.disabled) return;
  if (el) el.disabled = true;
  if ($("#error")) $("#error").textContent = "";
  try {
    await fn();
  } catch (e) {
    failure(e);
  } finally {
    if (el) el.disabled = false;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-do]");
  if (b) run(b, () => tools[b.dataset.do](b.dataset.id, b));
});
function download(name, rows) {
  const csv = rows
    .map((row) =>
      row
        .map((a) => {
          let s = String(a ?? "");
          if (/^\s*[=+@-]/.test(s)) s = "'" + s;
          return '"' + s.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const columns = ["First name", "Last name", "Role", "Phone"];
const roles = ["Lead", "Server", "Helper", "Driver"];
function parseImport(raw) {
  const lines = raw
    .trim()
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((s) => s.trim());
  if (!lines.length || lines.length > 51) throw err("Paste up to 50 rows.");
  const people = [];
  for (const [i, line] of lines.entries()) {
    const cells = line
      .split(/[,\t;]/)
      .map((x) => x.trim().replace(/^"|"$/g, "").replace(/^'/, "").trim());
    if (!i && /^(name|full name|first name)$/i.test(cells[0])) continue;
    if (cells.length === 3) {
      const name = cells.shift().split(/\s+/);
      cells.unshift(name.shift(), name.join(" "));
    }
    const [first, last, label, phone] = cells;
    const role = roles.find((r) => r.toLowerCase() === label?.toLowerCase());
    if (
      cells.length !== 4 ||
      !first ||
      !last ||
      !role ||
      !/^(\+?\d[\d ().-]{6,26})$/.test(phone || "")
    )
      throw err(
        "Check row " + (i + 1) + ". Use first name, last name, role and phone.",
      );
    people.push({ first, last, role, phone });
  }
  if (!people.length) throw err("Add your people below the headings.");
  return people;
}
function err(message) {
  return Object.assign(new Error(message), { status: 400 });
}
function field(
  label,
  key,
  val = "",
  atts = "",
  type = "text",
  required = true,
) {
  return `<label>${label}<input type="${type}" name="${key}" value="${esc(val)}" ${atts} ${required ? "required" : ""}></label>`;
}
function select(label, k, opts, v) {
  return `<label>${label}<select name="${k}" required><option value="">Choose…</option>${opts.map((t) => `<option ${t === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
}
function read(el) {
  return Object.fromEntries(
    [...el.querySelectorAll("[name]")].map((f) => [
      f.name,
      f.type === "checkbox" ? f.checked : f.value.trim(),
    ]),
  );
}
function person(p = {}) {
  const el = document.createElement("div");
  el.className = "group person";
  el.dataset.person = p.id || "";
  el.innerHTML = `<div class="between"><h3>Team member</h3>${btn("Remove", "remove", "text tiny")}</div>
 <div class="grid">${field("First name", "first", p.first, 'maxlength="45" autocomplete="off"')}${field("Last name", "last", p.last, 'maxlength="60" autocomplete="off"')}
 ${select("Role", "role", roles, p.role)}${field("Phone number", "phone", p.phone, 'placeholder="0801 234 5678" maxlength="28"', "tel")}</div>
 <div class="tools gap"><img alt="Portrait" class="photo" ${p.photo ? 'src="' + esc(p.photo) + '"' : "hidden"}><label class="button ghost tiny">Take photo<input type="file" accept="image/*" capture="user" hidden></label><label class="button ghost tiny">Upload photo<input type="file" accept="image/*" hidden></label>${btn("Clear", "clear", "text tiny")}<span class="small">Optional</span></div>`;
  $("#people").append(el);
  for (const input of el.querySelectorAll("[type=file]"))
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const photo = el.querySelector("img");
      try {
        if (file.size > 12 * 1024 * 1024)
          throw err("Choose a photo under 12 MB.");
        el.dataset.busy = "1";
        const bitmap = await createImageBitmap(file);
        const s = Math.min(bitmap.width, bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 154;
        canvas
          .getContext("2d")
          .drawImage(
            bitmap,
            (bitmap.width - s) / 2,
            (bitmap.height - s) / 2,
            s,
            s,
            0,
            0,
            154,
            154,
          );
        bitmap.close();
        let url = canvas.toDataURL("image/jpeg", 0.7);
        if (url.length > 24000) url = canvas.toDataURL("image/jpeg", 0.4);
        if (url.length > 24000) throw err("Please use a smaller image.");
        photo.src = url;
        photo.hidden = false;
      } catch (e) {
        failure(
          e.status
            ? e
            : err("Could not read the photo. Please use JPEG or PNG."),
        );
      } finally {
        input.value = "";
        delete el.dataset.busy;
      }
    };
  numberTeam();
}
function numberTeam() {
  document
    .querySelectorAll(".person")
    .forEach(
      (e, i) => (e.querySelector("h3").textContent = "Person " + (i + 1)),
    );
}
function vehicle(v = {}) {
  $("#cars").insertAdjacentHTML(
    "beforeend",
    `<div class="group car"><div class="grid">${field("Plate number", "plate", v.plate, 'maxlength="22"')}${field("Colour", "colour", v.colour, 'maxlength="35"')}</div>${btn("Remove vehicle", "remove", "text tiny")}</div>`,
  );
}
function closedPage() {
  main.innerHTML = `<div class="paper center">${crest}<h1>Registration is closed</h1><p>Contact the planner for a late addition or change. Your existing pass links stay available.</p></div>`;
}
function register(c = {}, admin = false) {
  clearTimeout(poll);
  if (!admin && cfg.closed) return closedPage();
  const req = crypto.randomUUID().replaceAll("-", "");
  const heading = c.id
    ? "Update your team"
    : admin
      ? "Add a vendor"
      : "Vendor registration";
  document.title = heading + " · The Fairy Post";
  main.innerHTML = `<div class="layout"><aside class="intro">${crest}
 <div class="eyebrow">The Fairy Post · 28 December 2026</div>
 <h1>${c.id ? "Update your <em>team</em>" : admin ? "Add a <em>vendor</em>" : "Vendor <em>registration</em>"}</h1>
 <p>${admin ? "Planner access · Confirm the details with the vendor before adding names." : "Tell us what you’re bringing and who’s coming. Each person, including your driver, gets a separate gate pass."}</p>
 <div class="rule">✦</div><div class="deadline">Registration closes<br> <b>${esc(stamp(cfg.cutoff))}</b></div>
 ${admin ? btn("Return to planner", "back", "text gap") : ""}</aside>
 <form id="register" class="paper" novalidate>
 <nav class="steps" aria-label="Registration steps">${["Company", "Team", "Review"].map((s, i) => btn(`<b>${i + 1}</b> ${s}`, "go", "", i)).join("")}</nav>
 <section class="step" id="company"><h2>Company details</h2><p class="subtitle">Enter these details once for your whole team.</p>
 <div class="grid">${field("Company name", "name", c.name, 'placeholder="Business or trading name" maxlength="90" autocomplete="organization"')}
 ${field("What are you providing?", "service", c.service, 'placeholder="e.g. Catering, décor, games" maxlength="140"')}
 ${field("Contact person", "contact", c.contact, 'placeholder="Full name" maxlength="90" autocomplete="name"')}
 ${field("WhatsApp number", "phone", c.phone, 'placeholder="0801 234 5678" maxlength="28" autocomplete="tel"', "tel")}
 <div class="full">${field("Email <span>· Optional, for a copy of your links</span>", "email", c.email, 'placeholder="you@company.com" maxlength="180" autocomplete="email"', "email", false)}</div>
 </div>
 <h3 class="gap">Setup &amp; equipment</h3>
 <div class="grid gap">
 ${field("Tables needed", "tables", c.tables, 'min="0" max="999" placeholder="0"', "number")}
 ${field("Servers or staff", "staff", c.staff, 'min="1" max="999" placeholder="Include your drivers"', "number")}
 <div class="full">${field("What will you plug in?", "equipment", c.equipment, 'maxlength="240" placeholder="List equipment or enter None"')}</div>
 ${select("Bringing backup power?", "backup", ["Yes", "No"], c.backup)}
 ${field("Arrival · 10 am – noon WAT", "arrival", c.arrival, 'min="10:00" max="12:00"', "time")}
 </div>
 <label class="check"><input id="driving" type="checkbox" ${c.vehicles?.length ? "checked" : ""}>We’re bringing a vehicle</label>
 <div id="vehicles" hidden><div id="cars"></div>${btn("+ Add vehicle", "car")}</div></section>
 <section class="step" hidden><h2>Your team</h2><p class="subtitle">List everyone who will attend, including drivers and yourself if attending.</p>
 <details><summary>Paste names or import a spreadsheet</summary>
 <p class="small gap">Use one row per person. Roles are Lead, Server, Helper or Driver. Export Excel as CSV, or paste the cells here.</p>
 <div class="tools gap">${btn("CSV template", "template", "text tiny")}<label class="button ghost tiny">Upload CSV<input type="file" id="csv" accept=".csv,text/csv" hidden></label></div>
 <textarea id="paste" rows="4" aria-label="Paste people" placeholder="First name, Last name, Role, Phone"></textarea>${btn("Add rows for review", "import", "ghost tiny")}</details>
 <div id="people"></div>${btn("+ Add another person", "person")}</section>
 <section class="step" hidden><h2>Check the details</h2><div id="summary"></div>
 <h3>Event rules</h3><p class="hint rules">${esc(cfg.rules || "The planner has not published the rules yet.")}</p>
 <p class="small">We collect company, crew, contact and vehicle details and optional photos for this event. The planner, estate security on the day and the Baselinks tech lead can access the roster. Within seven days we remove personal details and retain only company names and check-in counts.</p>
 <label class="check"><input type="checkbox" name="rules" required>I’ve read the event rules.</label>
 <label class="check"><input type="checkbox" name="consent" required>Everyone listed knows their details go to the planner and estate security for this event only.</label>
 ${admin ? field("Planner’s reason for this change", "reason", "", "maxlength=140") : ""}
 </section>
 <div id="error" role="alert" class="error"></div>
 <div class="actions">${btn("← Back", "prev", "text")}<button type="submit" class="primary">Continue</button></div>
 </form></div>`;
  const form = $("#register"),
    steps = [...form.querySelectorAll(".step")],
    nav = [...form.querySelectorAll("nav button")];
  let current = 0;
  (c.people?.length ? c.people : [{}]).forEach(person);
  (c.vehicles || []).forEach(vehicle);
  $("#driving").onchange = () => {
    const yes = $("#driving").checked;
    $("#vehicles").hidden = !yes;
    if (yes && !$(".car")) vehicle();
    for (const field of $("#cars").querySelectorAll("input"))
      field.disabled = !yes;
  };
  $("#driving").onchange();
  tools.car = () => {
    if ($("#cars").children.length >= 20)
      throw err("Up to 20 vehicles per company.");
    vehicle();
  };
  tools.clear = (_, b) => {
    const img = b.parentElement.querySelector("img");
    img.removeAttribute("src");
    img.hidden = true;
  };
  tools.person = () => {
    if (form.querySelectorAll(".person").length >= 50)
      throw err("Up to 50 people per company.");
    person();
    $("#people").lastElementChild.querySelector("input").focus();
  };
  tools.remove = (_, b) => {
    const el = b.closest(".group");
    el.remove();
    numberTeam();
    if (!$(".car")) {
      $("#driving").checked = false;
      $("#vehicles").hidden = true;
    }
  };
  tools.template = () => download("Vendor-team.csv", [columns]);
  $("#csv").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    e.target.value = "";
    $("#paste").value = "";
    if (f.size > 64000) return notify("Use a CSV under 64 KB.");
    $("#paste").value = await f.text();
  };
  tools.import = () => {
    const rows = parseImport($("#paste").value);
    const identity = (p) =>
      [p.first, p.last, p.phone.replace(/\D/g, "").replace(/^0/, "234")]
        .join(" ")
        .toLowerCase();
    const seen = new Set(
      [...form.querySelectorAll(".person")].map((el) => identity(read(el))),
    );
    for (const [i, p] of rows.entries()) {
      const key = identity(p);
      if (seen.has(key))
        throw err(
          "Imported person " +
            (i + 1) +
            " is already listed. Remove the duplicate.",
        );
      seen.add(key);
    }
    const blank = [...form.querySelectorAll(".person")].filter(
      (e) =>
        !e.dataset.person &&
        !Object.values(read(e)).some(Boolean) &&
        e.querySelector("img").hidden,
    );
    if (
      rows.length + form.querySelectorAll(".person").length - blank.length >
      50
    )
      throw err("Up to 50 people per company.");
    blank.forEach((e) => e.remove());
    rows.forEach(person);
    $("#paste").value = "";
    $("details").open = false;
    notify("Review the imported names below.");
  };
  const values = () => ({
    ...read($("#company")),
    vehicles: $("#driving").checked
      ? [...form.querySelectorAll(".car")].map(read)
      : [],
    people: [...form.querySelectorAll(".person")].map((el) => ({
      ...read(el),
      id: el.dataset.person,
      photo: el.querySelector("img").getAttribute("src") || "",
    })),
    ...read(steps[2]),
  });
  function move(i, scroll = true) {
    const d = values();
    if (i > current) {
      for (let j = 0; j < i; j++) {
        const invalid = steps[j].querySelector(":invalid");
        if (invalid) {
          move(j, false);
          invalid.reportValidity();
          return;
        }
      }
      if (i === 2) {
        if (!d.people.length) throw err("Please add at least one person.");
        if (d.vehicles.length && !d.people.some((p) => p.role === "Driver"))
          throw err("List the driver and choose Driver as their role.");
        $("#summary").innerHTML =
          `<div class="group"><h3>${esc(d.name)}</h3><p>${esc(d.service)} · ${esc(d.arrival)} WAT</p><p class="small">${esc([d.contact, d.phone, d.email].filter(Boolean).join(" · "))}</p>
 <p class="gap">${esc(d.tables)} tables · ${esc(d.equipment)} · Backup power: ${esc(d.backup)}</p><p>${esc(plates(d))}</p>
 ${+d.staff !== d.people.length ? '<p class="hint warn">Your staff count differs from the number of names. Only listed people get passes.</p>' : ""}
 ${d.people.map((p) => `<div class="personline"><div>${esc(p.first + " " + p.last)} · ${esc(p.role)}</div>${esc(p.phone)}</div>`).join("")}</div>`;
      }
    }
    current = i;
    steps.forEach((s, j) => {
      s.hidden = j !== i;
      nav[j].className = j === i ? "on" : j < i ? "done" : "";
      nav[j].setAttribute("aria-current", i === j ? "step" : "false");
    });
    $("[data-do=prev]").hidden = i === 0;
    form.querySelector("[type=submit]").textContent = [
      "Continue to team →",
      "Review details →",
      admin ? "Save and approve" : c.id ? "Save changes" : "Register team",
    ][i];
    if (scroll) form.scrollIntoView({ block: "start" });
  }
  tools.go = (i) => move(+i);
  tools.prev = () => move(current - 1);
  form.onsubmit = (e) => {
    e.preventDefault();
    run(form.querySelector("[type=submit]"), async () => {
      if (current < 2) return move(current + 1);
      if (!form.reportValidity()) return;
      if ($("[data-busy]")) throw err("Wait for the photo to finish.");
      const out = await api("save", {
        admin,
        id: c.id,
        version: c.version,
        token,
        request: req,
        data: values(),
      });
      if (admin) return planner();
      if (out.changedContact) {
        token = "";
        share = [];
        history.replaceState(null, "", "/vendors/manage");
        main.innerHTML =
          '<div class="paper center">' +
          crest +
          "<h1>Contact updated</h1><p>The old management link has expired. The new contact should check their email or ask the planner for private links.</p></div>";
        return;
      }
      token = out.links.edit.split("#")[1];
      history.replaceState(null, "", "/vendors/manage#" + token);
      receipt(out);
    });
  };
  move(0, false);
  scrollTo(0, 0);
}

function plates(c) {
  return (
    c.vehicles.map((v) => v.plate + " · " + v.colour).join(", ") || "No vehicle"
  );
}
function status(p) {
  return p.outAt ? "Checked out" : p.inAt ? "On site" : "Expected";
}
let share = [];
function receipt(out, admin = false) {
  const { links, delivery, approved, name } = out;
  share = [links.edit, ...links.passes.map((p) => p.url)];
  main.innerHTML = `<div class="paper center">${crest}<br><span class="badge ${approved ? "ok" : ""}">${approved ? "Approved" : "Awaiting planner approval"}</span>
 <h1>${esc(name)}</h1><p>${links.passes.length} individual passes · ${esc(delivery)}</p>
 <div class="hint">Save your private management link. Only the company contact should have this link. Share each pass with its owner individually.</div>
 <div class="tools">${btn("Copy private edit link", "copy", "ghost", 0)}${btn("Edit team", "edit", "")}</div>
 ${links.passes
   .map(
     (
       p,
       i,
     ) => `<div class="personline"><div><b>${esc(p.name)}</b><br>${esc(p.role)}</div><a href="${esc(p.url)}" target="_blank" rel="noopener">Pass ↗</a>
 ${btn("Copy", "copy", "tiny ghost", i + 1)}${navigator.share ? btn("Share", "share", "tiny", i + 1) : ""}</div>`,
   )
   .join("")}
 <div id="error" class="error"></div>
 ${admin ? btn("Back to planner", "back", "text gap") : ""}</div>`;
  if (!links.edit) {
    $("[data-do=copy]").remove();
    $(".hint").textContent =
      "Management access revoked. You can still share individual passes.";
  }
  tools.copy = async (i) => {
    try {
      await navigator.clipboard.writeText(share[i]);
      notify("Private link copied.");
    } catch {
      prompt("Copy this private link", share[i]);
    }
  };
  tools.share = async (i) => {
    try {
      await navigator.share({
        title: "The Fairy Post",
        text: "Your personal vendor pass. Keep this link private.",
        url: share[i],
      });
    } catch (e) {
      if (e.name !== "AbortError") notify("Use Copy to share privately.");
    }
  };
  tools.edit = () =>
    admin ? openVendor(out.id) : editPage(links.edit.split("#")[1], true);
  scrollTo(0, 0);
}
async function editPage(key, edit = false) {
  const { company: c, links, closed } = await api("read", { token: key });
  if (edit && !closed) return register(c);
  receipt({ ...c, links });
  if (closed) {
    $("[data-do=edit]").remove();
    $("[data-do=copy]").remove();
    $(".hint").textContent =
      "Edits are closed. Please call the planner for changes. Share each pass only with its owner.";
  }
}
function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      if (q.isDark(i, j)) d += "M" + j + " " + i + "h1v1h-1z";
  return `<svg role="img" aria-label="Vendor gate code" viewBox="-4 -4 ${n + 8} ${n + 8}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#fff"/><path fill="#201029" d="${d}"/></svg>`;
}
async function pass() {
  const p = await api("pass", { token });
  document.title = "Vendor pass · The Fairy Post";
  main.innerHTML = `<div class="paper pass center"><span class="badge">Vendor</span><h1>${esc(p.name)}</h1><h3>${esc(p.company)}</h3><p class="gap">${esc(p.role)} · ${p.arrival} WAT</p>${qr(p.qr)}<p class="hint ${p.approved ? "ok" : ""}">${p.approved ? "Approved · Show this code at the gate." : "Waiting for planner approval. Refresh before arrival."}</p>
 <p>${p.role === "Driver" ? esc(p.driverInstructions) + " " : ""}Wear your wristband and scan again when leaving.</p>${btn("Refresh pass", "refresh", "text gap")}</div>`;
  tools.refresh = pass;
}
function login() {
  clearTimeout(poll);
  main.innerHTML = `<form id="login" class="center paper">${crest}<h1>Planner access</h1><p class="subtitle">Vendor register · 28 December 2026</p>${field("Planner key", "key", "", 'autocomplete=current-password minlength="8" pattern=".*\\S.*"', "password")}<button>Open register</button><div class="error" id="error"></div></form>`;
  $("#login").onsubmit = (e) => {
    e.preventDefault();
    const button = $("#login button");
    run(button, async () => {
      button.textContent = "Signing in…";
      try {
        await api("login", { key: $("#login input").value });
      } finally {
        button.textContent = "Open register";
      }
      await openRegister();
    });
  };
}
async function openRegister() {
  main.innerHTML = '<div class="loading" role="status">Opening the vendor register…</div>';
  try {
    await planner();
  } catch (e) {
    if (e.status === 401) {
      login();
      $("#error").textContent =
        "Your planner session is unavailable. Allow site cookies and sign in again.";
      return;
    }
    const message = e.status ? e.message : "Check your connection and try again.";
    main.innerHTML = `<section class="paper center">${crest}<h1>Vendor register</h1>
      <p class="gap" role="alert">${esc(message)}</p>
      <div class="tools">${btn("Retry register", "retryRegister", "")}${btn("Sign out", "signout")}</div></section>`;
  }
}
tools.retryRegister = openRegister;
const normal = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
let roster,
  filter = "",
  search = "";
function reentryControl(c, p) {
  const last = p.reentries?.at(-1);
  const pending = last && !last.usedAt && last.approvalId === c.approvalId;
  const history = last
    ? "<small>Re-entry authorized " +
      stamp(last.at) +
      " · " +
      esc(last.reason) +
      (last.usedAt
        ? " · Used " + stamp(last.usedAt)
        : pending
          ? " · Pending"
          : " · Cancelled") +
      "</small>"
    : "";
  return (
    history +
    (c.approved && p.outAt && !pending
      ? btn("Authorize re-entry", "reentry", "tiny ghost", c.id + "." + p.id)
      : "")
  );
}
function plannerRows() {
  const { companies, expected } = roster;
  const expectedNames = new Map(expected.map((name) => [normal(name), name]));
  const matched = (c) => c.match || expectedNames.get(normal(c.name));
  const registered = new Set(companies.map(matched));
  const missing = expected.filter((name) => !registered.has(name));
  const warnings = new Map();
  for (const c of companies) {
    const issues = [];
    if (expected.length && !matched(c))
      issues.push(
        "No exact match on the expected list. Check the spelling or confirm an additional vendor.",
      );
    if (
      matched(c) &&
      companies.some((other) => other !== c && matched(other) === matched(c))
    )
      issues.push("Another registration matches this expected company.");
    if (c.people.length !== c.staff)
      issues.push(
        "Declared staff " + c.staff + " · Listed people " + c.people.length,
      );
    if (issues.length) warnings.set(c.id, issues);
  }
  const ps = companies.flatMap((c) => c.people);
  const metrics = [
    [companies.length, "Registered"],
    [missing.length, "Missing"],
    [companies.filter((c) => !c.approved).length, "To review"],
    [warnings.size, "Flagged"],
    [ps.length, "Personnel"],
    [ps.filter((p) => p.inAt && !p.outAt).length, "On site"],
  ];
  $("#stats").innerHTML = metrics
    .map(
      ([n, label]) =>
        `<div><b>${n}</b><span class="small">${label}</span></div>`,
    )
    .join("");
  $("#expected").innerHTML =
    `<div class="small">${expected.length ? esc(expected.length + " expected companies · Missing: " + (missing.join(", ") || "None")) : "Expected companies have not been configured."}</div><div class="gap">${companies.reduce((t, c) => t + c.tables, 0)} tables · ${companies.reduce((t, c) => t + c.vehicles.length, 0)} vehicles · ${ps.filter((p) => p.role === "Driver").length} drivers · ${ps.filter((p) => p.outAt).length} checked out</div>`;
  const shown = companies.filter(
    (c) =>
      [
        c.name,
        c.contact,
        c.service,
        plates(c),
        ...c.people.map((p) => p.first + " " + p.last),
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (!filter ||
        (filter === "review"
          ? !c.approved
          : filter === "inside"
            ? c.people.some((p) => p.inAt && !p.outAt)
            : !!c.approved)),
  );
  $("#rows").innerHTML =
    shown
      .map((c) => {
        const match = matched(c);
        return `<details data-co="${c.id}"><summary><span>${esc(c.name)} · ${c.people.length}</span><span class="small">${esc(c.service)} · ${c.arrival}</span><span class="badge ${c.approved ? "ok" : ""}">${c.approved ? "Approved" : "Review"}</span></summary>
 <div class="gap">${esc(c.contact)} · ${esc(c.phone)} · ${esc(c.email || "No email")}</div><p class="small ${/failed|pending/i.test(c.delivery) ? "warn" : ""}">${esc(c.delivery)} · Updated ${stamp(c.updated)}</p>
 <p class="gap">${c.tables} tables · ${esc(c.equipment)} · Backup power: ${c.backup}<br>${esc(plates(c))}</p>
 ${c.reason ? `<p class="small">Planner note · ${esc(c.reason)}</p>` : ""}
 ${(warnings.get(c.id) || []).map((message) => `<p class="hint warn">${esc(message)}</p>`).join("")}
 ${c.people.map((p) => `<div class="personline"><div><b>${esc(p.first + " " + p.last)}</b> · ${esc(p.role)}<br>${esc(p.phone)}</div><span>${status(p)}</span><small>In ${stamp(p.inAt)}<br>Out ${stamp(p.outAt)}</small>${reentryControl(c, p)}</div>`).join("")}
 ${!c.approved ? `<label class="gap">Match to expected company<select><option value="">Additional vendor — confirm with planner</option>${expected.map((n) => `<option ${n === match ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>` : ""}
 <div class="tools">${btn(c.approved ? "Suspend" : "Approve", "approval", "tiny", c.id)}${btn("Edit / late name", "open", "tiny ghost", c.id)}${btn("Private links", "links", "tiny ghost", c.id)}${c.revoked ? "" : btn("Revoke link", "revoke", "tiny ghost", c.id)}${btn("Regenerate link", "rotate", "tiny ghost", c.id)}${c.email && !c.revoked ? btn("Email links", "resend", "tiny ghost", c.id) : ""}</div></details>`;
      })
      .join("") || '<p class="hint">No matching registrations.</p>';
}
async function openVendor(id) {
  clearTimeout(poll);
  const { company } = await api("read", { admin: true, id });
  register(company, true);
}
async function planner() {
  clearTimeout(poll);
  document.title = "Planner · The Fairy Post";
  const next = await api("list");
  if (!isPlanner) return;
  roster = next;
  main.innerHTML = `<section id="planner"><div class="between"><div><div class="eyebrow">Planner · ${roster.closed ? "Registration closed" : "Registration open"}</div><h1>Vendor register</h1></div>
 <div class="tools">${btn("+ Add vendor", "add", "")}${btn("Sign out", "signout", "ghost")}</div></div>
 <div class="stats" id="stats"></div><div id="expected"></div>
 <div class="panel"><div class="tools"><input id="search" placeholder="Company, name, service or plate" aria-label="Search register" value="${esc(search)}"><select id="filter" aria-label="Status"><option value="">All vendors</option><option value="review">To review</option><option value="approved">Approved</option><option value="inside">On site</option></select>${btn("Refresh", "back", "tiny ghost")}</div>
 <div id="error" class="error"></div><div id="rows"></div><div class="tools">${btn("Download CSV", "download", "ghost")}${btn("Print gate list", "print", "ghost")}</div><p class="small gap">Use approved devices only. Export includes the entire register. Printouts include approval status. Last refreshed ${stamp(Date.now())}.</p></div></section>`;
  $("#search").oninput = (e) => {
    search = e.target.value;
    plannerRows();
  };
  $("#filter").value = filter;
  $("#filter").onchange = (e) => {
    filter = e.target.value;
    plannerRows();
  };
  plannerRows();
  poll = setTimeout(function tick() {
    if (!$("#planner")) return;
    if (
      document.hidden ||
      $("details[open]") ||
      $("#planner").contains(document.activeElement)
    )
      poll = setTimeout(tick, 10000);
    else planner().catch(failure);
  }, 30000);
}
tools.back = planner;
tools.signout = async () => {
  await api("logout");
  location.reload();
};
tools.open = openVendor;
tools.links = async (id) => {
  const a = await api("read", { admin: true, id });
  receipt({ ...a.company, links: a.links }, true);
};
const versionOf = (id) => roster.companies.find((c) => c.id === id).version;
for (const op of ["revoke", "rotate"]) {
  tools[op] = async (id) => {
    if (
      !confirm(
        op === "revoke"
          ? "Disable the private management link immediately?"
          : "Invalidate the previous management link and create a new one?",
      )
    )
      return;
    await api(op, { id, version: versionOf(id) });
    await planner();
    if (op === "rotate") await tools.links(id);
    else notify("Management link revoked.");
  };
}
tools.reentry = async (key) => {
  const [id, person] = key.split(".");
  const reason = prompt("Reason for one re-entry after checkout");
  if (reason === null) return;
  if (!reason.trim() || reason.trim().length > 140)
    throw err("Enter a reason of up to 140 characters.");
  await api("reentry", { id, person, reason, version: versionOf(id) });
  await planner();
  notify("One re-entry authorized. Security must scan again.");
};
tools.resend = async (id, b) => {
  b.dataset.request ||= crypto.randomUUID().replaceAll("-", "");
  const a = await api("resend", {
    admin: true,
    id,
    version: versionOf(id),
    request: b.dataset.request,
  });
  notify(a.delivery);
  await planner();
};
tools.add = () => register({}, true);
tools.approval = async (id, b) => {
  const c = roster.companies.find((c) => c.id === id);
  const match = b.closest("details").querySelector("select")?.value || "";
  if (
    !c.approved &&
    !match &&
    !confirm("Approve this unlisted company after confirming with the planner?")
  )
    return;
  await api("approve", { id, version: c.version, allow: !c.approved, match });
  await planner();
};
tools.download = async () => {
  const { companies } = await api("list");
  download("Fairy-Post-vendors.csv", [
    [
      "Company",
      "Service",
      "Company contact",
      "WhatsApp",
      "Email",
      "Tables",
      "Staff",
      "Equipment",
      "Backup",
      "Vehicles",
      "Arrival WAT",
      "Approval",
      ...columns,
      "Status",
      "In WAT",
      "Out WAT",
    ],
    ...companies.flatMap((c) =>
      c.people.map((p) => [
        c.name,
        c.service,
        c.contact,
        c.phone,
        c.email,
        c.tables,
        c.staff,
        c.equipment,
        c.backup,
        plates(c),
        c.arrival,
        c.approved ? "Approved" : "Hold",
        p.first,
        p.last,
        p.role,
        p.phone,
        status(p),
        stamp(p.inAt),
        stamp(p.outAt),
      ]),
    ),
  ]);
};
tools.print = async () => {
  const { companies } = await api("list");
  $("#print")?.remove();
  const print = document.createElement("section");
  print.id = "print";
  const rows = companies.flatMap((c) =>
    c.people.map((p) => [
      c.name,
      p.first + " " + p.last,
      p.role,
      p.role === "Driver" ? plates(c) : "",
      c.approved ? "Yes" : "HOLD",
      p.inAt ? stamp(p.inAt) : "",
      p.outAt ? stamp(p.outAt) : "",
    ]),
  );
  print.innerHTML = `<h3>Vendor gate list · 28 Dec 2026</h3><p>Printed ${stamp(Date.now())} · HOLD or missing → Call the planner. Issue wristbands. Record all times.</p><table class="${rows.length > 65 ? "compact" : ""}"><thead><tr>${["Company", "Name", "Role", "Vehicle", "Approved", "In", "Out"].map((t) => "<th>" + t + "</th>").join("")}</tr></thead><tbody>${rows.map((r) => "<tr>" + r.map((v) => "<td>" + esc(v) + "</td>").join("") + "</tr>").join("")}</tbody></table>`;
  document.body.append(print);
  window.print();
  print.remove();
};
async function start() {
  cfg = await api("config", isPlanner ? { plannerSession: true } : {});
  if (cfg.local) $("#occasion").textContent = "Local test only";
  if (isPlanner) {
    document.title = "Planner · The Fairy Post";
    if (cfg.plannerSignedIn === false) return login();
    return openRegister();
  }
  if (path === "/vendors/pass") return pass();
  if (path === "/vendors/manage") return editPage(token);
  register();
}
start().catch((e) => {
  if (isPlanner && e.status === 401) return login();
  main.innerHTML = `<section class="paper center">${crest}<h2>${esc(e.status ? e.message : "Please check your connection")}</h2><p class="gap">Please reopen the original link or contact the planner.</p></section>`;
});
