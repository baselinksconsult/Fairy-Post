"use strict";
// Temporary UI rollout. Server-side channel permissions apply independently.
const EMAIL_ONLY = true;
/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const hm = (d) => {
  d = new Date(d);
  return (
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
};
function qrSVG(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#4d1f57"/></svg>`;
}

const G = { step: "letter", tab: "over", gateOK: false, famOK: false };
let S = { guests: [], log: [], notes: [], wishes: [] },
  gateState = { guests: [], counts: {} },
  letter = {},
  currentCode = "",
  epoch = 0,
  poll,
  passGeneration = 0;
const cur = () => letter.guest;
const path = location.pathname.replace(/\/$/, "");
const active = () =>
  path === "/gate" ? "gate" : path === "/family" ? "family" : "letter";
const root = $("#screen");
const panel = document.createElement("div");
panel.className = { gate: "gate", family: "fam", letter: "stage" }[active()];
root.append(panel);
const box = panel,
  gb = panel,
  fb = panel;
const loadLibrary = (src) =>
  new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
function waiting(title, retry = false) {
  panel.innerHTML =
    '<div class="card pending" role="status"><img src="/a/m.svg" alt=""><h2>' +
    esc(title) +
    "</h2>" +
    (retry ? '<button class="btn ghost" id="retry">Try again</button>' : "") +
    "</div>";
  if (retry) $("#retry").onclick = () => location.reload();
}
let messageTimer;
function notice(message) {
  clearTimeout(messageTimer);
  $("#toastTxt").textContent = message;

  $("#toast").classList.add("on");
  messageTimer = setTimeout(() => $("#toast").classList.remove("on"), 5000);
}
async function api(action, body = {}) {
  const response = await fetch("/api/fairy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
    signal: AbortSignal.timeout(45000),
  });
  if (action === "exportAttendance" && response.ok) return response.blob();
  const data = await response.json();
  if (EMAIL_ONLY && action === "open") {
    // Ignore older challenges from other channels, including after refresh.
    if (data.pending && data.pending.channel !== "email") delete data.pending;
    if (data.guest && !data.guest.device && !data.guest.emailAssigned)
      data.guest.methods = {};
  }
  if (!response.ok)
    throw Object.assign(new Error(displayError(data.error)), {
      status: response.status,
    });
  return data;
}
function displayError(message) {
  if (!EMAIL_ONLY) return message;
  switch (message) {
    case "A guest already has this number or email address.":
    case "That contact or invitation already exists.":
      return "This email is already in use. Choose a different email or contact the family.";
    case "Please choose an available verification method or contact the family.":
      return "Email verification is unavailable. Please contact the family.";
    case "Please verify your WhatsApp number or email address first.":
      return "Please verify your email address first.";
    case "Add a WhatsApp number or an email address.":
      return "Please enter your email address.";
    default:
      return message;
  }
}
function report(error) {
  if (error.status === 401) {
    if (active() === "family") {
      G.famOK = false;
      family();
    }
    if (active() === "gate") {
      stopCamera();
      G.gateOK = false;
      gate();
    }
  }
  if (
    active() === "letter" &&
    error.status === 403 &&
    error.message === "This letter is sealed."
  )
    return showLetter({ locked: true });
  notice(
    error.status ? error.message : "Connection unavailable. Please try again.",
  );
}
async function run(el, task) {
  if (!el || el.disabled) return;
  el.disabled = true;
  el.setAttribute("aria-busy", "true");
  const label = el.textContent;
  if (el.matches(".btn")) el.textContent = "One moment…";
  try {
    await task();
  } catch (err) {
    report(err);
  } finally {
    el.disabled = false;
    el.removeAttribute("aria-busy");
    if (el.matches(".btn")) el.textContent = label;
  }
}
function shake(el) {
  if (!el) return;
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
}
function signIn(e, role, key) {
  e.preventDefault();
  const form = e.currentTarget;
  run(form.querySelector("button"), async () => {
    try {
      await api("login", { role, key });
      if (active() === role) await route();
    } catch (err) {
      shake(form);
      throw err;
    }
  });
}
async function loadStaff(role, force = false) {
  const start = epoch;
  const response = await api(role);
  if (start !== epoch || active() !== role) return;
  if (role === "family") {
    G.famOK = true;
    if (!force && JSON.stringify(response) === JSON.stringify(S)) return;
    // Keep the latest data even while a form or the mobile menu is open.
    S = response;
    const note = $("#tt");
    if (!force && note && (note.value || note === document.activeElement)) {
      paintFamilyTotals();
      return;
    }
    if (
      !force &&
      (["new", "msgs"].includes(G.tab) ||
        (G.tab === "groups" &&
          ($("#group-form")?.contains(document.activeElement) ||
            $("#group-form")?.dataset.edited)))
    )
      return;
    family();
  } else {
    G.gateOK = true;
    if (!force && JSON.stringify(response) === JSON.stringify(gateState))
      return;
    gateState = response;
    if (!force && $(".counts")) updateArrivals();
    else gate();
  }
}
function logout(role) {
  const parent = role === "family" ? fb : gb;
  const button = document.createElement("button");
  button.className = "back";
  button.textContent = "Sign out";
  button.onclick = () =>
    run(button, async () => {
      stopCamera();
      await api("logout", { role });
      location.reload();
    });
  parent.append(button);
}
function showLetter(data) {
  if (data.personalCode && data.guest?.device) {
    currentCode = data.personalCode;
    history.replaceState(null, "", "/invite/" + currentCode);
  }
  if (data.registrationClosed) {
    clearInterval(resendTimer);
    clearTimeout(deliveryTimer);
    box.innerHTML =
      '<div class="card locked"><p class="kicker">THE FAIRY POST</p><h2>Registration is closed</h2><p class="mut">This link is no longer accepting guests. Please contact the family.</p><a class="guest-return" href="/guest">Already verified? View my RSVP</a></div>';
    return;
  }
  if (data.pending && !data.guest?.device) G.step = "otp";
  if (data.guest?.device && !data.guest.rsvp) G.step = "rsvp";
  updateCooldowns(data.pending?.cooldowns || data.cooldowns);
  letter = data.locked ? { locked: true, guest: {} } : data;
  guest();
}
let passTimer, deliveryTimer, resendTimer;
function stopPass() {
  clearTimeout(passTimer);
  passGeneration++;
}
function guest() {
  clearInterval(resendTimer);
  clearTimeout(deliveryTimer);
  stopPass();
  const g = cur();
  if (letter.locked) {
    box.innerHTML = `<div class="card locked" style="margin-top:30px"><div class="lock"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--bad)"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></div><p class="kicker">THE FAIRY POST</p><h2>This letter is sealed</h2><p class="mut">This invitation is private and can only be opened by its guest.</p><p class="mut small">If this is your letter, please contact the family.</p><a class="guest-return" href="/guest">Guest sign in</a></div>`;
    return;
  }
  const s = G.step;
  if (g.status >= 2 && s !== "wish" && s !== "rsvp") return pass();
  if (s === "letter") {
    box.innerHTML = `<p class="kicker" style="margin-top:22px">THE FAIRY POST</p><h2>A fairy left you a letter</h2><p class="mut">${g.shared ? "A special invitation awaits" : "For " + esc(g.name)}</p><div class="env" id="env"><div class="back"></div><div class="paper"><img src="/a/m.svg" alt=""></div><div class="front"></div><div class="flap"></div><button class="seal" id="seal" aria-label="Tap the seal to open">M</button></div><p class="mut small">Tap the seal to open</p>`;
    $("#seal").onclick = (e) => {
      const start = epoch;
      e.currentTarget.disabled = true;
      $("#env").classList.add("open");
      setTimeout(() => {
        if (start !== epoch) return;
        G.step = "inv";
        guest();
      }, 1500);
    };
    return;
  }
  if (s === "inv") {
    box.innerHTML = `<div class="inv"><p class="kicker" style="margin-top:18px">YOU'RE INVITED TO</p><img src="/a/m.svg" alt="The Winged M">${partyHeading(letter.invitation)}<p class="mut">Come as you are. Wings are waiting at the gate. The address is shared once you RSVP.</p><button class="btn" id="acc">Accept the fairy's invitation</button></div>`;
    $("#acc").onclick = (e) => {
      if (g.device) {
        G.step = "rsvp";
        guest();
      } else {
        G.step = "methods";
        guest();
      }
    };
    return;
  }
  if (s === "methods") return chooseMethod(g);
  if (s === "otp") return enterCode(g);
  if (s === "rsvp") return rsvp(g);
  if (s === "wish") return wish(g);
}

const titles = { whatsapp: "WhatsApp", email: "Email" };
const icons = {
  email:
    '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m3 7 9 6 9-6"/>',
  whatsapp:
    '<path d="M4 17a9.5 9.5 0 1 1 4 3l-5 1.5z"/><path d="M8 7c-2 1 0 5 2 7s6 4 7 2l.5-1.5-3-1.5-1.2 1c-1.5-.6-2.7-1.8-3.3-3.3l1-1.2-1.5-3z"/>',
};
let selected = "",
  cooldowns = {},
  verifying = false,
  sending = false;
function updateCooldowns(values = {}) {
  cooldowns = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, Date.now() + 1000 * v]),
  );
}
const waitForCode = (k) =>
  Math.max(0, Math.ceil(((cooldowns[k] || 0) - Date.now()) / 1000));
function chooseMethod(g, preferred = "") {
  clearInterval(resendTimer);
  clearTimeout(deliveryTimer);
  G.step = "methods";
  const methods = EMAIL_ONLY
    ? g.canEnterEmail || (g.emailAssigned && g.methods.email)
      ? ["email"]
      : []
    : Object.keys(g.methods);
  if (!methods.length) {
    box.innerHTML = EMAIL_ONLY
      ? '<div class="card panel verification"><p class="kicker">THE FAIRY POST</p><h2>Verification unavailable</h2><p class="mut">Email verification is unavailable. Please contact the family.</p></div>'
      : '<div class="card panel verification"><h2>Verification unavailable</h2><p class="mut">Please contact the family to check the registered contact for this invitation.</p></div>';
    return;
  }
  selected = methods.length === 1 ? methods[0] : preferred;
  box.innerHTML = `<form class="card panel verification" id="choice">
 <p class="kicker">THE FAIRY POST</p>
 ${
   EMAIL_ONLY
     ? g.shared
       ? `<h2>Tell us your name</h2>
 <p class="mut">We’ll send a four-digit code to your email to open your personal invitation.</p>
 <div class="signup-fields"><label for="guest-name">Full name</label><input id="guest-name" type="text" maxlength="80" autocomplete="name" required>
 <label for="guest-email">Email address</label><input id="guest-email" type="email" maxlength="254" autocomplete="email" autocapitalize="none" spellcheck="false" required>
 <label for="guest-phone">Phone number</label><input id="guest-phone" type="tel" maxlength="40" autocomplete="tel" placeholder="0803 000 0000" required></div>`
       : g.emailAssigned
         ? `<h2>Verify your email address</h2>
 <p class="mut">We’ll send a four-digit code to <strong style="overflow-wrap:anywhere">${esc(g.methods.email)}</strong> to open your invitation.</p>
 <p class="small mut">If this isn’t your email, please contact the family.</p>`
         : `<h2>Verify your email address</h2>
 <p class="mut">Enter your email and we’ll send you a four-digit code to open your invitation.</p>
 <label for="guest-email" style="text-align:left">Your email address</label>
 <input id="guest-email" name="email" type="email" maxlength="254" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" required>`
     : ` <h2>How should we send your code?</h2>
 <p class="mut">Choose where you'd like to receive your four-digit verification code.</p>
 ${methods.map((key) => `<label class="method"><input type="radio" name="method" value="${key}" required ${selected === key ? "checked" : ""}><svg aria-hidden="true" viewBox="0 0 24 24">${icons[key]}</svg><span><b>${titles[key]}</b><span>Send a code to</span><strong>${esc(g.methods[key])}</strong></span></label>`).join("")}`
 }
 <button id="sendCode" class="btn">Send verification code</button>
 <p class="mut small">After verification, this invitation will open only in this browser.</p>
 ${letter.pending ? '<button type="button" class="back" id="backToCode">Back to my code</button>' : ""}</form>`;
  const btn = $("#sendCode");
  if ($("#backToCode"))
    $("#backToCode").onclick = () => {
      G.step = "otp";
      guest();
    };
  function paint() {
    const seconds = waitForCode(selected);
    btn.disabled = !selected || seconds > 0 || sending;
    btn.textContent = sending
      ? "Sending…"
      : seconds
        ? "Send again in " + seconds + "s"
        : "Send verification code";
  }
  if (!EMAIL_ONLY)
    $("#choice").onchange = (e) => {
      if (e.target.name !== "method") return;
      selected = e.target.value;

      paint();
    };
  $("#choice").onsubmit = (e) => {
    e.preventDefault();
    if (selected && !btn.disabled)
      sendOtp(selected, undefined, $("#guest-email")?.value.trim());
  };

  paint();
  resendTimer = setInterval(paint, 500);
}
async function sendOtp(channel, resend, email) {
  if (sending || verifying || waitForCode(channel)) return;
  sending = true;
  const form = box.querySelector("form");
  if (form) form.inert = true;
  try {
    const data = await api("send", {
      code: currentCode,
      channel: EMAIL_ONLY ? "email" : channel,
      ...(cur().shared &&
        !resend && {
          name: $("#guest-name").value.trim(),
          phone: $("#guest-phone").value.trim(),
        }),
      email,
      resend,
    });
    if (data.locked) return showLetter(data);
    letter.pending = data;
    updateCooldowns(data.cooldowns);
    G.step = "otp";
    guest();
  } catch (err) {
    report(err);
    if ([403, 409, 429].includes(err.status)) await recover();
  } finally {
    sending = false;
    if (form) form.inert = false;
  }
}
let refreshing = false;
async function recover() {
  if (refreshing || verifying || (G.step !== "otp" && G.step !== "methods"))
    return;
  refreshing = true;
  const before = letter.pending;
  try {
    const data = await api("open", { code: currentCode });
    if (
      before !== letter.pending ||
      (G.step === "methods" && before) ||
      verifying ||
      !["otp", "methods"].includes(G.step)
    )
      return;
    if (data.locked || data.guest?.device) return showLetter(data);
    if (
      data.pending?.cid === before?.cid &&
      data.pending?.state === before?.state &&
      JSON.stringify(data.guest.methods) ===
        JSON.stringify(letter.guest.methods)
    ) {
      if (["pending", "sent"].includes(before?.state) && G.step === "otp")
        deliveryTimer = setTimeout(
          recover,
          before.state === "sent" ? 6000 : 1100,
        );
      return;
    }
    if (!data.pending) G.step = "methods";
    showLetter(data);
  } catch {
    if (["pending", "sent"].includes(before?.state)) {
      if (before.state === "pending" && $("#delivery"))
        $("#delivery").textContent = "Reconnecting…";
      deliveryTimer = setTimeout(recover, 2500);
    }
  } finally {
    refreshing = false;
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && G.step === "otp") recover();
});
function enterCode(g) {
  const { state, channel } = letter.pending;
  const other =
    !EMAIL_ONLY && Object.keys(g.methods).find((k) => k !== channel);
  const sent = state === "sent";
  const label =
    channel === "email"
      ? esc(letter.pending.address)
      : "your WhatsApp number ending in " +
        esc(letter.pending.address.slice(-4));
  const status = {
    pending: EMAIL_ONLY
      ? "Sending your code to " + label + "…"
      : "Sending your code…",
    failed: other
      ? "We couldn't deliver your code. Please try again or choose another method."
      : "We couldn't deliver your code. Please try again.",
    blocked: "Too many attempts. Please request a new code.",
    expired: "Your code has expired. Request a new one to continue.",
    sent: "We've sent a four-digit verification code to " + label + ".",
  };
  box.innerHTML = `<form class="card panel verification" id="verification"><p class="kicker">ONLY FOR ${esc(g.name.toUpperCase())}</p><h2>${EMAIL_ONLY ? "Enter your code" : "Is this you?"}</h2>
 <p id="delivery" class="mut" role="status">${status[state]}</p>
 ${EMAIL_ONLY && sent ? '<p class="small mut">Check your inbox or spam folder.</p>' : ""}
 ${sent ? `<div class="otp" id="otp"><div class="cells" aria-hidden="true"><span></span><span></span><span></span><span></span></div><input aria-label="Four-digit verification code" id="digits" name="verification" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" enterkeyhint="done"></div><div id="feedback" role="status" class="small"></div><p class="small mut">Didn’t receive the code?</p>` : ""}
 ${g.emailAssigned ? "" : `<button class="back" type="button" id="correct">${g.shared ? "Change my details" : EMAIL_ONLY ? "Change email address" : "Back to verification methods"}</button>`}
 <button class="back" type="button" id="again">Resend code</button>
 ${other ? `<button class="btn ghost" id="switch" type="button">Send via ${other === "email" ? "email" : "WhatsApp"} instead</button>` : ""}
 <p class="mut small">Your invitation is personal and protected.</p></form>`;
  const retry = $("#again"),
    swap = $("#switch");
  function tickButtons() {
    for (const [button, key, title] of [
      [retry, channel, "Resend code"],
      [
        swap,
        other,
        "Send via " + (other === "email" ? "email" : "WhatsApp") + " instead",
      ],
    ]) {
      if (!button) continue;
      const seconds = waitForCode(key);
      button.disabled = !!seconds || sending || verifying;
      button.textContent = title + (seconds ? " (" + seconds + "s)" : "");
    }
  }
  if ($("#correct"))
    $("#correct").onclick = () => {
      if (!verifying && !sending) {
        chooseMethod(g, channel);
        ($("#guest-name") || $("#guest-email"))?.focus();
      }
    };
  retry.onclick = () => sendOtp(channel, letter.pending.cid);
  if (swap) swap.onclick = () => sendOtp(other);
  resendTimer = setInterval(tickButtons, 350);
  tickButtons();
  if (state === "pending" || sent)
    deliveryTimer = setTimeout(recover, sent ? 6000 : 550);
  const field = $("#digits");
  $("#verification").onsubmit = (e) => {
    e.preventDefault();
    if (field) check();
  };
  if (!field) return;
  const cells = [...box.querySelectorAll(".cells span")];
  function paint() {
    const value = field.value;
    cells.forEach((cell, i) => {
      cell.textContent = value[i] || "";
      cell.classList.toggle("current", i === Math.min(value.length, 3));
    });
  }
  async function check() {
    if (verifying || sending || !field.isConnected) return;
    field.value = field.value.replace(/\D/g, "").slice(0, 4);
    paint();
    if (field.value.length !== 4) return;
    verifying = true;
    field.readOnly = true;
    tickButtons();
    $("#feedback").textContent = "Checking your code…";
    try {
      const data = await api("verify", {
        code: currentCode,
        cid: letter.pending.cid,
        otp: field.value,
      });
      if (data.locked) return showLetter(data);
      if (data.invalid) {
        if (!data.remaining) {
          letter.pending.state = "blocked";
          guest();
          return;
        }
        shake($("#otp"));
        $("#feedback").textContent =
          "That code doesn't seem quite right. Please try again.";
        return;
      }
      dust(innerWidth / 2, innerHeight / 2, 40, 1.6);
      G.step = data.guest.rsvp ? "pass" : "rsvp";
      showLetter(data);
      notice("Verified. Your invitation is unlocked.");
    } catch (err) {
      report(err);
      if (field.isConnected)
        $("#feedback").textContent =
          err.status === 409 ? err.message : "Please try again.";
      if ([403, 409, 429].includes(err.status) || !err.status)
        setTimeout(recover, 100);
    } finally {
      verifying = false;
      field.value = "";
      field.readOnly = false;
      paint();
      if (field.isConnected) {
        tickButtons();
        field.focus();
      }
    }
  }
  field.oninput = check;
  field.onpaste = (e) => {
    const value = e.clipboardData.getData("text").replace(/\s/g, "");
    if (/^\d{4}$/.test(value)) {
      e.preventDefault();
      field.value = value;
      check();
    }
  };
  paint();
  field.focus();
}
function reply(coming, adults, kids, notes) {
  const start = epoch;
  const form = $("#rf");
  if (form.inert) return;
  form.inert = true;
  run(form.querySelector("button.btn:last-child"), async () => {
    try {
      const data = await api("rsvp", {
        code: currentCode,
        coming,
        adults,
        kids,
        notes,
        version: cur().version,
      });
      if (start !== epoch) return;
      if (!data.guest) return showLetter(data);
      letter = data;
      G.step = "pass";
      if (coming) dust(innerWidth / 2, innerHeight / 3, 60, 2);
      guest();
      window.scrollTo(0, 0);
    } finally {
      form.inert = false;
    }
  });
}
function rsvp(g) {
  const r = structuredClone(g.rsvp) || {
    coming: true,
    adults: Math.min(1, g.allowA),
    kids: [],
    notes: "",
  };
  let kids = r.kids.map((k) => k.n);
  const draw = () => {
    box.innerHTML = `<p class="kicker" style="margin-top:20px">RSVP</p><h2>Who's flying in?</h2><p class="mut">Your letter is for up to ${g.allowA} grown-up${g.allowA > 1 ? "s" : ""}${g.allowK ? ` and ${g.allowK} little fair${g.allowK > 1 ? "ies" : "y"}` : ""}.</p>
 <form class="card panel" id="rf"><div class="row"><span>Grown-ups</span><div class="stepper"><button type="button" data-a="-1" aria-label="Fewer grown-ups">−</button><output id="ad">${r.adults}</output><button type="button" data-a="1" aria-label="More grown-ups">+</button></div></div>
 ${g.allowK ? `<label>Little fairies (first names)</label><div id="kl">${kids.map((k, i) => `<div class="kid"><input value="${esc(k)}" maxlength="48" data-k="${i}" placeholder="Child's first name"><button type="button" data-rm="${i}" aria-label="Remove">×</button></div>`).join("")}</div>${kids.length < g.allowK ? `<button type="button" class="btn ghost" id="addk" style="margin-top:10px;width:100%">Add a little fairy</button>` : ""}` : ""}
 <label for="nt">Allergies or food notes</label><input id="nt" maxlength="320" value="${esc(r.notes)}" placeholder="e.g. no nuts">
 <p id="rerr" class="small" role="alert" style="color:var(--bad);margin:12px 0 0"></p><div class="row" style="margin-top:20px"><button type="button" class="back" id="no">We can't come</button><button class="btn">Send my RSVP</button></div></form>`;
    box.querySelectorAll("[data-a]").forEach(
      (b) =>
        (b.onclick = () => {
          r.adults = Math.max(0, Math.min(g.allowA, r.adults + +b.dataset.a));
          $("#ad").value = r.adults;
        }),
    );
    box
      .querySelectorAll("[data-k]")
      .forEach((i) => (i.oninput = () => (kids[+i.dataset.k] = i.value)));
    box.querySelectorAll("[data-rm]").forEach(
      (b) =>
        (b.onclick = () => {
          kids.splice(+b.dataset.rm, 1);
          r.notes = $("#nt").value;
          draw();
        }),
    );
    const ak = $("#addk");
    if (ak)
      ak.onclick = () => {
        kids.push("");
        r.notes = $("#nt").value;
        draw();
        box.querySelector(`[data-k="${kids.length - 1}"]`).focus();
      };
    $("#no").onclick = () => reply(false, 0, [], "");
    $("#rf").onsubmit = (e) => {
      e.preventDefault();
      const ks = kids.map((k) => k.trim()).filter(Boolean);
      if (!r.adults && !ks.length) {
        $("#rerr").textContent =
          'Add at least one grown-up or little fairy, or tap "We can\'t come".';
        const f = $("#rf");
        f.classList.remove("shake");
        void f.offsetWidth;
        f.classList.add("shake");
        return;
      }
      reply(true, r.adults, ks, $("#nt").value.trim());
    };
  };
  draw();
}
function partyHeading(invitation, compact = false) {
  const { name, title, occasion } = invitation;
  if (!occasion && compact) return "";
  const heading = occasion ? name + "’s" : name;
  return `<div class="party-heading${compact ? " compact" : ""}">
    <h2><span class="name">${esc(heading)}</span> ${esc(title)}</h2>
    ${occasion ? `<p class="party-date">${esc(occasion)}</p>` : ""}
  </div>`;
}
function venueCard({ venue, map, directions }) {
  const address = venue || (!directions && !map
    ? "Please contact the family for directions to the venue."
    : "");
  return `<section class="card venue" aria-labelledby="venue-title">
    <h3 class="kicker" id="venue-title">THE VENUE</h3>
    ${address ? `<p class="venue-address">${esc(address)}</p>` : ""}
    ${directions ? `<p class="mut small">${esc(directions)}</p>` : ""}
    ${map ? `<a class="btn ghost" href="${esc(map)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>Open in Google Maps</a>` : ""}
  </section>`;
}
async function pass() {
  const g = cur();
  stopPass();
  if (g.rsvp && !g.rsvp.coming) {
    box.innerHTML = `<div class="card panel" style="text-align:center;margin-top:30px"><h2 style="font-size:38px">You let the family know</h2>${partyHeading(letter.invitation, true)}<p class="mut">Your reply: can't come.</p><div class="row" style="justify-content:center"><button class="btn ghost" id="ch">Change my reply</button><button class="btn" id="tw">Make a wish</button></div></div>`;
    $("#ch").onclick = () => {
      G.step = "rsvp";
      rsvp(g);
    };
    $("#tw").onclick = () => {
      G.step = "wish";
      guest();
    };
    return;
  }
  box.innerHTML = `<p class="kicker" style="margin-top:20px">YOUR FAIRY PASS</p><h2>You're on the list</h2>
 ${partyHeading(letter.invitation, true)}
 ${venueCard(letter)}
 <div class="card pass"><div class="row"><div style="text-align:left"><span class="mut small">Family number</span><div class="famno">${String(g.no).padStart(2, "0")}</div></div><div style="text-align:right"><b>${esc(g.name)}</b><div class="mut small">${g.rsvp.adults} grown-up${g.rsvp.adults === 1 ? "" : "s"}</div></div></div>
 <div class="qr" id="qr"></div><div class="timer"><i id="tb" style="width:100%"></i></div><p class="mut small" style="margin:8px 0 0">Live pass · changes every 20 seconds · works once at the gate</p>
 ${g.rsvp.kids.length ? `<div class="chips" style="margin-top:14px">${g.rsvp.kids.map((k) => `<span class="chip">${esc(k.n)} · ${esc(k.f)}</span>`).join("")}</div><p class="mut small">Every little fairy has a fairy name. Show this pass at the Wings Wall to collect a pair of wings.</p>` : ""}
 ${g.status === 3 ? `<p class="chip" style="display:inline-block;background:var(--okbg);color:var(--ok)">Checked in at ${hm(g.at)}</p>` : ""}</div>
 <div class="row" style="justify-content:center;margin-top:16px"><button class="btn ghost" id="ch">Change my RSVP</button><button class="btn" id="tw">Make a wish</button></div>`;
  $("#ch").onclick = () => {
    G.step = "rsvp";
    rsvp(g);
  };
  $("#tw").onclick = () => {
    G.step = "wish";
    guest();
  };

  if (g.status === 3) $("#ch").disabled = true;
  if (
    g.status === 3 &&
    g.inK.length === g.rsvp.kids.length &&
    g.inA === g.rsvp.adults
  ) {
    $(".timer").remove();
    $("#qr").nextElementSibling.textContent = "Everyone is checked in.";
    $("#qr").remove();
    return;
  }
  const generation = passGeneration;
  let ends = 0;
  const current = () => generation === passGeneration && $("#qr");
  async function paint() {
    if (!current()) return;
    if (document.hidden) {
      passTimer = setTimeout(paint, 1000);
      return;
    }
    try {
      if (
        Number(letter.ticket?.split(".")[2]) < Date.now() + 10000 ||
        !letter.ticket
      ) {
        const data = await api("open", { code: currentCode });
        if (!current()) return;
        if (!data.ticket || data.guest.version !== g.version)
          return showLetter(data);
        letter = data;
      }
      const res = await api("pass", {
        code: currentCode,
        ticket: letter.ticket,
      });
      if (!current()) return;
      if (res.locked) return showLetter(res);
      $("#qr").innerHTML = qrSVG(res.qr);
      ends = Date.now() + res.remaining;
      update();
    } catch (err) {
      if (!current()) return;
      if (err.status === 401) letter.ticket = "";
      $("#qr").textContent = "Reconnecting…";
      passTimer = setTimeout(paint, 3000);
    }
  }
  function update() {
    if (!current()) return;
    const left = ends - Date.now();
    if (left <= 0) {
      $("#qr").textContent = "Renewing…";
      paint();
      return;
    }
    $("#tb").style.width = left / 200 + "%";
    passTimer = setTimeout(update, Math.min(1000, left + 5));
  }
  paint();
}
function wish(g) {
  box.innerHTML = `<p class="kicker" style="margin-top:20px">THE WISHING WELL</p><h2>Make a wish for ${esc(letter.invitation.name)}</h2><p class="mut">On her birthday the wishes rise out of the Wishing Well, and the family keeps every one.</p><div class="well" id="well"><div class="water"></div><div class="orb"></div></div><form class="card panel" id="wf"><label for="wt">Your wish</label><textarea id="wt" rows="3" maxlength="280" required placeholder="Happy birthday, little fairy…"></textarea><div class="row" style="margin-top:14px"><button type="button" class="back" id="bk">Back</button><button class="btn">Drop it in the well</button></div></form>`;
  $("#bk").onclick = () => {
    G.step = "pass";
    guest();
  };
  $("#wf").onsubmit = (e) => {
    e.preventDefault();
    const t = $("#wt").value.trim();
    if (!t) return;
    const start = epoch;
    run($("#wf .btn"), async () => {
      if ((await api("wish", { code: currentCode, text: t })).locked)
        return showLetter({ locked: true });
      if (epoch !== start || !$("#well")) return;
      $("#wf").inert = true;
      $("#well").classList.add("drop");
      setTimeout(() => {
        if (epoch !== start || !$("#well")) return;
        const r = $("#well").getBoundingClientRect();
        dust(r.left + r.width / 2, r.bottom - 30, 50, 1.4);
        $("#wf").inert = false;
        $("#wf").innerHTML =
          `<h3 style="font-size:28px;text-align:center">Your wish is in the well</h3><p class="mut" style="text-align:center">The family will read it on her birthday.</p><div style="text-align:center"><button class="btn" id="bp">${g.rsvp.coming ? "Back to my pass" : "Back to my reply"}</button></div>`;
        $("#bp").onclick = () => {
          G.step = "pass";
          guest();
        };
      }, 1300);
    });
  };
}

/* ---------- gate ---------- */
let cameraOpen = false,
  cameraStream,
  frameTimer,
  cameraId = 0;
function stopCamera() {
  cameraId++;
  cameraOpen = false;
  clearTimeout(frameTimer);
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  if ($("#camera")) {
    $("#camera video").srcObject = null;
    $("#camera").hidden = true;
    $("#cam").disabled = false;
  }
}
async function startCamera() {
  if (cameraOpen || looking) return;
  if (!navigator.mediaDevices?.getUserMedia)
    return notice(
      "Camera access needs a secure connection. Find the guest below.",
    );
  cameraOpen = true;
  const id = ++cameraId;
  $("#cam").disabled = true;
  $("#camera").hidden = false;
  $("#res").textContent = "";
  const video = $("#camera video");
  function failed() {
    if (id !== cameraId) return;
    stopCamera();
    notice(
      "We couldn’t open the camera. Allow camera access or find the guest by name.",
    );
  }
  try {
    if (typeof jsQR === "undefined") await loadLibrary("/a/jsqr.js");
    if (cameraId !== id) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
      audio: false,
    });
    if (id !== cameraId) return stream.getTracks().forEach((t) => t.stop());
    cameraStream = stream;
    video.srcObject = stream;
    stream.getVideoTracks()[0].onended = failed;
    await video.play();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    async function read() {
      if (id !== cameraId) return;
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          const scale = Math.min(
            1,
            960 / Math.max(video.videoWidth, video.videoHeight),
          );
          const w = (canvas.width = Math.round(video.videoWidth * scale));
          const h = (canvas.height = Math.round(video.videoHeight * scale));
          ctx.drawImage(video, 0, 0, w, h);
          const qr = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, {
            inversionAttempts: "dontInvert",
          });
          if (qr) {
            stopCamera();
            $("#res").textContent = "Checking this pass…";
            if (qr.data.startsWith("VD1."))
              await vendorLookup("scan", { qr: qr.data });
            else await lookup("scan", { text: qr.data });
            return;
          }
        }
        frameTimer = setTimeout(read, 145);
      } catch {
        failed();
      }
    }
    read();
  } catch {
    failed();
  }
}
let looking = false;
const vendorLookup = (op, params) => lookup(op, params, true);
async function lookup(action, params, vendor = false) {
  if (looking) return;
  looking = true;
  const cam = $("#cam"),
    find = $("#sf button"),
    findVendor = $("#vfind button"),
    host = $("#res");
  cam.disabled = find.disabled = findVendor.disabled = true;
  host.textContent = vendor
    ? "Checking the vendor register…"
    : "Checking the guest list…";
  try {
    if (vendor) {
      const { vendorGate } = await import("/vendor/gate.js");
      return await vendorGate(action, params, {
        host, esc, vendorLookup, report,
      });
    }
    show(await api(action, params));
  } catch (error) {
    host.textContent = vendor
      ? "Check the printed roster and call the planner."
      : "";
    report(error);
  } finally {
    looking = false;
    cam.disabled = find.disabled = findVendor.disabled = false;
  }
}
addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
});
function updateArrivals() {
  const c = gateState.counts;
  $(".counts").innerHTML =
    `<div class="card count"><b>${c.kidsIn}<small class="mut" style="font-size:16px"> / ${c.kids}</small></b><span>Little fairies in</span></div><div class="card count"><b>${c.adIn}<small class="mut" style="font-size:16px"> / ${c.ad}</small></b><span>Grown-ups in</span></div><div class="card count"><b>${c.famIn}<small class="mut" style="font-size:16px"> / ${c.fam}</small></b><span>Families</span></div>`;
  $(".list").innerHTML = `${
    gateState.guests
      .filter((g) => g.status === 3)
      .sort((a, b) => b.at - a.at)
      .map(
        (g) =>
          `<div class="li"><span><b>${String(g.no).padStart(2, "0")}</b> · ${esc(g.name)}</span><span class="mut small">${g.inK.length} fair${g.inK.length === 1 ? "y" : "ies"}, ${g.inA} grown-up${g.inA === 1 ? "" : "s"} · ${hm(g.at)}</span></div>`,
      )
      .join("") || '<p class="mut">No one yet.</p>'
  }`;
}
function gate() {
  if (!G.gateOK) {
    gb.innerHTML = `<form class="card pin" id="pf"><img src="/a/m.svg" alt=""><p class="kicker">USHERS</p><h2 style="font-size:38px;margin:8px 0">The gate</h2><p class="mut">Enter the gate PIN.</p><input id="pn" type="password" required inputmode="numeric" maxlength="6" minlength="6" pattern="[0-9]{6}" style="text-align:center;font-size:26px;letter-spacing:.3em" aria-label="Gate PIN"><button class="btn" style="width:100%;margin-top:12px">Open the gate</button></form>`;
    $("#pf").onsubmit = (e) => signIn(e, "gate", $("#pn").value);
    return;
  }
  gb.innerHTML = `<div class="row"><h2 style="font-size:40px">The gate</h2><span class="mut small">Guest and vendor check-in</span></div>
 <div class="counts"></div>
 <div class="scan"><button class="btn" id="cam">Scan guest or vendor pass</button><form id="sf" style="display:flex;gap:8px"><input id="sq" required maxlength="90" placeholder="Family no. or name" aria-label="Find a guest"><button class="btn ghost" style="flex:none">Find</button></form></div>
 <form id="vfind" style="display:flex;gap:8px;margin-top:10px"><input id="vq" required maxlength="90" autocomplete="off" placeholder="Name, company or plate" aria-label="Find a vendor"><button class="btn ghost" style="flex:none">Find vendor</button></form>
 <div class="card" id="camera" hidden><video autoplay muted playsinline></video><p class="mut small">Hold the pass inside the frame.</p><button class="btn ghost" id="closeCam">Stop scanning</button></div>
 <div id="res" aria-live="polite"></div>
 <div class="card box" style="margin-top:16px"><h3>Arrived</h3><div class="list"></div></div>`;
  updateArrivals();
  $("#cam").onclick = startCamera;
  $("#closeCam").onclick = stopCamera;
  $("#vfind").onsubmit = (e) => {
    e.preventDefault();
    stopCamera();
    const query = $("#vq").value.trim();
    if (query) vendorLookup("find", { query });
  };
  $("#sf").onsubmit = (e) => {
    e.preventDefault();
    stopCamera();
    const query = $("#sq").value.trim();
    if (query) lookup("find", { query });
  };
  logout("gate");
}
function show(r) {
  if (active() !== "gate" || !G.gateOK) return;
  const g = r.g;
  let h = "";
  if (r.kind === "matches") {
    $("#res").innerHTML =
      `<div class="card box"><h3>Choose a family</h3>${r.matches.map((m) => `<div class="li"><span>${esc(m.name)}</span><button type="button" class="btn ghost" data-no="${m.no}">Family ${m.no}</button></div>`).join("")}</div>`;
    $("#res")
      .querySelectorAll("[data-no]")
      .forEach(
        (b) => (b.onclick = () => lookup("find", { query: b.dataset.no })),
      );
    return;
  }
  if (r.kind === "bad") {
    h = `<div class="card res bad"><h3>Stop</h3><p>${esc(r.why.replace("on their phone", "in their browser"))}</p>${g ? `<p class="mut small">Pass belongs to ${esc(g.name)}, family ${String(g.no).padStart(2, "0")}.</p>` : ""}</div>`;
  } else {
    const R = g.rsvp;
    const again = r.kind === "warn";
    h = `<div class="card res ${again ? "warn" : "ok"}"><div class="row"><h3>${again ? "Already inside" : "Welcome, little fairies"}</h3><span class="famno">${String(g.no).padStart(2, "0")}</span></div><p style="margin:4px 0 0"><b>${esc(g.name)}</b>${again ? ` · arrived ${hm(g.at)}` : ""}</p>${again ? '<p class="small">This pass has been used. Tick anyone arriving late below.</p>' : '<p class="small">Write the family number on every wristband.</p>'}
  <div class="tick"><span style="flex:1">Grown-ups</span><div class="stepper"><button type="button" data-ga="-1" aria-label="Fewer">−</button><output id="ga">${again ? g.inA : R.adults}</output><button type="button" data-ga="1" aria-label="More">+</button></div></div>
  ${R.kids.map((k, i) => `<label class="tick" style="margin:0;color:var(--ink);font-weight:500"><input type="checkbox" data-kid="${i}" ${again ? (g.inK.includes(i) ? "checked disabled" : "") : "checked"}> ${esc(k.n)} <span class="mut small">· ${esc(k.f)}</span></label>`).join("")}
  ${R.notes ? `<span class="food">Food note: ${esc(R.notes)}</span>` : ""}
  <button class="btn" id="letin" style="width:100%;margin-top:16px">${again ? "Update" : "Let them in"}</button></div>`;
  }
  $("#res").innerHTML = h;
  const li = $("#letin");
  if (!li) return;
  if (g.inA === g.rsvp.adults && g.inK.length === g.rsvp.kids.length) {
    li.replaceWith("Everyone has already checked in.");
    return;
  }
  let ga = +$("#ga").value;
  $("#res")
    .querySelectorAll("[data-ga]")
    .forEach(
      (b) =>
        (b.onclick = () => {
          ga = Math.max(g.inA, Math.min(g.rsvp.adults, ga + +b.dataset.ga));
          $("#ga").value = ga;
        }),
    );
  li.onclick = () => {
    const ks = [...$("#res").querySelectorAll("[data-kid]")]
      .filter((x) => x.checked)
      .map((x) => +x.dataset.kid);
    run(li, async () => {
      await api("admit", {
        id: g.id,
        version: g.version,
        adults: ga,
        kids: ks,
      });
      const rect = li.getBoundingClientRect();
      dust(rect.left + rect.width / 2, rect.top, 50, 1.6);

      $("#res").textContent = "Arrival recorded.";
      $("#sq").value = "";
      await loadStaff("gate", true);
    });
  };
}
/* ---------- family room ---------- */
const invitationURL = (g) => location.origin + "/invite/" + g.code;
function invitationText(g) {
  const url = invitationURL(g);
  const letter = S.invitationLetter;
  if (letter)
    return letter.includes("{link}")
      ? letter.replaceAll("{link}", url)
      : letter + "\n\n" + url;
  const hello = g.name ? "Hello " + g.name.split(" ")[0] : "Hello little fairy";
  return (
    hello +
    ", a little fairy has a letter for you. You're invited to " +
    S.invitation.name +
    "’s " +
    S.invitation.title +
    ". Open your personal invitation and keep this link private. " +
    url
  );
}
function attendees(adults, children) {
  return (
    adults +
    " grown-up" +
    (adults === 1 ? "" : "s") +
    " · " +
    children +
    (children === 1 ? " child" : " children")
  );
}
function logText(text) {
  if (!EMAIL_ONLY) return text;
  return text
    .replace(/ verified via WhatsApp$/i, " verified")
    .replace(/^Phone lock reset for /, "Browser access reset for ")
    .replace(
      "opened on another phone and stayed sealed",
      "opened in another browser and stayed sealed",
    );
}
function guestRow(g) {
  const r = g.rsvp;
  const delivery =
    EMAIL_ONLY && g.channel !== "email"
      ? ""
      : {
          pending: "Code requested",
          sent:
            g.receipt === "delivered"
              ? "Code delivered"
              : g.receipt === "read"
                ? "Code read"
                : g.receipt === "delayed"
                  ? "Delivery delayed"
                  : "Code accepted by provider",
          failed: "Delivery failed",
        }[g.delivery] || "";
  const badge =
    g.status === 3
      ? "Checked in"
      : r
        ? r.coming
          ? "RSVP confirmed"
          : "Declined"
        : g.device
          ? "Verified"
          : delivery ||
            (g.openedAt ? "Invitation opened" : "Invitation created");
  const details = r?.coming
    ? `<div class="small mut">${attendees(r.adults, r.kids.length)}</div>
   ${r.kids.map((k, i) => `<span class="chip">${esc(k.n)}${g.inK.includes(i) ? " ✓" : ""}</span>`).join(" ")}
   ${r.notes ? `<div><span class="food">${esc(r.notes)}</span></div>` : ""}
   ${g.status === 3 ? `<div class="small">Arrived · ${attendees(g.inA, g.inK.length)} at ${hm(g.at)}</div>` : ""}`
    : "";
  return `<div class="li"><div><b>${String(g.no).padStart(2, "0")}</b> · ${esc(g.name)} <span class="mut small">${(g.emailAssigned || (g.device && g.verifiedVia === "email")) && g.methods.email ? esc(g.methods.email) + " · " : ""} up to ${g.allowA}+${g.allowK}</span>
 <div class="small mut">${g.openedAt || g.device ? "Invitation opened" : "Invitation created"} · ${g.device ? (EMAIL_ONLY && g.verifiedVia !== "email" ? "Verified" : "Verified via " + titles[g.verifiedVia]) + (g.verifiedAt ? " · " + new Date(g.verifiedAt).toLocaleString() : "") : "Unverified"} · ${g.rsvp ? (g.rsvp.coming ? "RSVP confirmed" : "Declined") : "Awaiting RSVP"}</div>
 ${delivery ? `<div class="small ${g.delivery === "failed" ? "flag" : "mut"}">${delivery} · ${titles[g.channel]} · ${new Date(g.requestedAt).toLocaleString()}</div>` : ""}
 ${(!EMAIL_ONLY || g.channel === "email") && g.failedAt && g.delivery !== "failed" ? `<div class="small mut">Last delivery failure · ${new Date(g.failedAt).toLocaleString()}</div>` : ""}${details}</div>
   <div class="row"><span class="st s${r && !r.coming ? "x" : g.status}">${badge}</span>
   ${g.device ? `<button class="btn ghost" data-unlock="${g.id}">Reset access</button>` : ""}
   <button class="btn ghost" data-link="${g.id}">Copy link</button>
   <button class="btn ghost" data-copy="${g.id}">Copy letter</button></div></div>`;
}
const mobileFamily = matchMedia("(max-width: 768px)");
function setFamilyMenu(open) {
  $("#family-menu").setAttribute("aria-expanded", String(open));
  $("#family-sections").inert = mobileFamily.matches && !open;
}
if (active() === "family") {
  function closeFamilyMenu(event) {
    const menu = $('#family-menu[aria-expanded="true"]');
    if (!menu) return;
    if (event.type === "keydown") {
      if (event.key !== "Escape") return;
      menu.focus();
    } else if (
      event.target instanceof Element &&
      event.target.closest(".family-nav")
    ) {
      return;
    }
    setFamilyMenu(false);
  }
  document.addEventListener("click", closeFamilyMenu);
  document.addEventListener("focusin", closeFamilyMenu);
  document.addEventListener("keydown", closeFamilyMenu);
  mobileFamily.addEventListener("change", () => {
    if ($("#family-menu")) setFamilyMenu(false);
  });
}
function sharedLinks() {
  const groups = [...(S.groups || [])].reverse();
  return `<div class="grid2 shared-links">
 <form class="card box" id="group-form">
 <h3>Create a shared link</h3>
 <p class="mut small">Share one link with your guests. Each person enters their name, email and phone number, then verifies by email to RSVP.</p>
 <label for="group-size">How many registrations?</label>
 <input id="group-size" type="number" min="1" max="500" required value="50" inputmode="numeric">
 <div class="row group-party"><label>Adults per RSVP<input id="group-adults" required type="number" min="1" max="6" value="2" inputmode="numeric"></label><label>Children per RSVP<input id="group-kids" required type="number" min="0" max="6" value="2" inputmode="numeric"></label></div>
 <p class="mut small">Each verified registration uses one spot, regardless of party size. Anyone with a forwarded link can register while spots remain.</p>
 <button class="btn">Create shared link</button></form>
 <div class="card box" id="shared-list"><h3>Your shared links</h3>
 ${
   groups
     .map(
       (g, i) => `<section class="shared-item">
 <div class="row"><b>Link ${groups.length - i}</b><span class="chip">${g.closed ? "Closed" : g.used >= g.capacity ? "Full" : "Open"}</span></div>
 <p class="small">${g.used} of ${g.capacity} registered · Up to ${g.allowA} adults and ${g.allowK} children per RSVP</p>
 <div class="bar"><i style="width:${(100 * g.used) / g.capacity}%"></i></div>
 ${
   !g.closed && g.used < g.capacity
     ? `<input readonly aria-label="Shared link ${groups.length - i}" value="${esc(invitationURL(g))}">
 <details><summary>Preview letter</summary><div class="msg">${esc(invitationText(g))}</div></details>
 <div class="row"><button class="btn" data-share-letter="${g.code}">Copy letter</button><button class="btn ghost" data-share="${g.code}">Copy link</button><button class="back" data-close-group="${g.code}">Close link</button></div>`
     : ""
 }</section>`,
     )
     .join("") ||
   '<p class="mut small">Your links and registration counts will appear here.</p>'
 }
 </div></div>`;
}
function wireSharedLinks(copy) {
  const form = $("#group-form");
  if (!form) return;
  form.oninput = () => (form.dataset.edited = "true");
  form.onsubmit = (e) => {
    e.preventDefault();
    run(form.querySelector("button"), async () => {
      const { group } = await api("createGroup", {
        capacity: +$("#group-size").value,
        allowA: +$("#group-adults").value,
        allowK: +$("#group-kids").value,
      });
      S.groups = [...(S.groups || []), group];
      if (G.tab !== "groups") return;
      family();
      $("#shared-list input")?.select();
      $("#shared-list")?.scrollIntoView({ block: "nearest" });
      notice("Shared link created. Copy the letter to share it with your guests.");
    });
  };
  fb.querySelectorAll("[data-share-letter]").forEach(
    (b) =>
      (b.onclick = () => copy(invitationText({ code: b.dataset.shareLetter }), b)),
  );
  fb.querySelectorAll("[data-share]").forEach(
    (b) =>
      (b.onclick = () => copy(invitationURL({ code: b.dataset.share }), b)),
  );
  fb.querySelectorAll("[data-close-group]").forEach(
    (b) =>
      (b.onclick = () => {
        if (
          !confirm(
            "Close this link permanently? Guests who have already verified can still RSVP and use their passes.",
          )
        )
          return;
        run(b, async () => {
          await api("closeGroup", { code: b.dataset.closeGroup });
          await loadStaff("family", true);
        });
      }),
  );
}
function paintFamilyTotals() {
  const {
    registered, opened, replied, confirmed, declined, adults, children, checkedIn,
  } = S.totals;
  $(".kpis").innerHTML = `<div class="card kpi"><b>${replied}<small class="mut" style="font-size:16px"> / ${registered}</small></b><span>Replied</span><div class="bar"><i style="width:${registered ? (replied / registered) * 100 : 0}%"></i></div></div><div class="card kpi"><b>${children}</b><span>Little fairies coming</span></div><div class="card kpi"><b>${adults}</b><span>Grown-ups coming</span></div><div class="card kpi"><b>${checkedIn}<small class="mut" style="font-size:16px"> / ${confirmed}</small></b><span>Families arrived</span><div class="bar"><i style="width:${confirmed ? (checkedIn / confirmed) * 100 : 0}%"></i></div></div>`;
  $(".kpis + p").textContent = registered
    ? `${opened} opened · ${confirmed} accepted · ${declined} declined · ${registered - replied} awaiting a reply`
    : "Your guest list is empty. Choose Shared links for a group or New letter for one guest.";
}
function showAttendanceExport() {
  if (!G.famOK || active() !== "family" || $("#attendance-export")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "attendance-export";
  dialog.className = "card box copy-dialog";
  dialog.setAttribute("aria-labelledby", "export-title");
  dialog.innerHTML = `<form>
    <h3 id="export-title">Export Attendance</h3>
    <label for="attendance-date">Attendance date (WAT)</label>
    <input type="date" id="attendance-date" value="2026-12-28" required>
    <button class="btn" value="xlsx">Download Excel (.xlsx)</button>
    <button class="btn ghost" value="csv">Download CSV (.csv)</button>
    <button class="back" type="button">Cancel</button>
  </form>`;
  const form = dialog.querySelector("form");
  const input = form.querySelector("input");
  form.querySelector(".back").onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.oncancel = (e) => {
    if (input.disabled) e.preventDefault();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (input.disabled || !e.submitter) return;
    const date = input.value,
      format = e.submitter.value;
    run(e.submitter, async () => {
      for (const control of form.elements) control.disabled = true;
      try {
        const blob = await api("exportAttendance", { date, format });
        if (!G.famOK || !dialog.open) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "The-Fairy-Post-Attendance-" + date + "." + format;
        dialog.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        notice("Attendance download started.");
      } finally {
        dialog.close();
      }
    });
  };
  document.body.append(dialog);
  dialog.showModal();
}
function family() {
  if (!G.famOK) {
    $("#attendance-export")?.close();
    fb.innerHTML = `<form class="card pin" id="ff"><img src="/a/m.svg" alt=""><p class="kicker">THE FAIRY POST</p><h2 style="font-size:38px;margin:8px 0">The Family Room</h2><p class="mut">Enter the family key.</p><input id="fk" required type="password" autocapitalize="none" style="text-align:center;font-size:24px;letter-spacing:.2em" aria-label="Family key"><button class="btn" style="width:100%;margin-top:12px">Come in</button></form>`;
    $("#ff").onsubmit = (e) => signIn(e, "family", $("#fk").value.trim());
    return;
  }
  const blocked = S.log.filter((l) => l.x).length;
  const tabs = [
    ["over", "Summary"],
    ["guests", "Guests"],
    ["groups", "Shared links"],
    ["new", "New letter"],
    ["wishes", `Wishes (${S.wishes.length})`],
    ["msgs", "Messages"],
    ["guard", "Privacy log"],
  ];
  let body = "";
  if (G.tab === "over")
    body = `<div class="kpis"></div>
 <p class="mut small"></p>
 <div class="grid2"><div class="card box"><h3>Food notes</h3>${
   S.guests
     .filter((g) => g.rsvp && g.rsvp.notes)
     .map(
       (g) =>
         `<div class="li"><span>${esc(g.name)}</span><span class="food" style="margin:0">${esc(g.rsvp.notes)}</span></div>`,
     )
     .join("") || '<p class="mut">None yet.</p>'
 }<h3 style="margin-top:18px">Kept private</h3><p class="mut" style="margin:0">${blocked} unsuccessful verification or access attempt${blocked === 1 ? "" : "s"} ${blocked === 1 ? "was" : "were"} stopped.</p></div>
 <div class="card box"><h3>Tell the team</h3><p class="mut small" style="margin-top:0">Anything you want changed, added or done. Your note is saved in the family’s private workbook.</p><form id="tf"><textarea id="tt" maxlength="1000" rows="3" required placeholder="e.g. Add my brother's family, 2 adults, 3 children"></textarea><button class="btn" style="width:100%;margin-top:10px">Send to the team</button></form>${S.notes.map((n) => `<div class="li"><span class="small">${esc(n.t)}</span><span class="mut small">${hm(n.at)} · received</span></div>`).join("")}</div></div>`;
  if (G.tab === "guests")
    body = `<div class="card box"><div class="row"><h3>Guest list</h3>
      <button class="btn ghost" type="button" id="export-attendance" aria-haspopup="dialog">Export Attendance</button>
    </div>${S.guests.map(guestRow).join("") || '<p class="mut">No letters yet.</p>'}</div>`;
  if (G.tab === "groups") body = sharedLinks();
  if (G.tab === "new")
    body = `<form class="card box" id="nf" style="max-width:560px"><h3>Send a new letter</h3><p class="mut small" style="margin-top:0">Share the invitation link privately with your guest.</p>
<label for="nn">Guest's full name</label><input id="nn" maxlength="80" required>
<label class="email-toggle"><span>I have the guest’s email</span><input type="checkbox" role="switch" id="has-email" aria-controls="family-email-field" aria-describedby="email-hint" checked></label>
<p class="mut small" id="email-hint" aria-live="polite"></p>
<div class="email-field" id="family-email-field"><div><label for="family-email">Guest’s email address</label>
<input id="family-email" type="email" maxlength="254" placeholder="guest@example.com" autocomplete="off" autocapitalize="none" spellcheck="false" required></div></div>
<div class="row" style="margin-top:16px"><span>Grown-ups allowed</span><div class="stepper"><button type="button" data-na="-1" aria-label="Fewer">−</button><output id="na">2</output><button type="button" data-na="1" aria-label="More">+</button></div></div><div class="row" style="margin-top:10px"><span>Little fairies allowed</span><div class="stepper"><button type="button" data-nk="-1" aria-label="Fewer">−</button><output id="nk">2</output><button type="button" data-nk="1" aria-label="More">+</button></div></div><button class="btn" style="width:100%;margin-top:18px">Create the letter</button><div id="nout"></div></form>`;
  if (G.tab === "wishes")
    body = `<div class="card box"><h3>The Wishing Well</h3>${S.wishes.map((w) => `<div class="wish"><p>“${esc(w.w)}”</p><span class="mut small">${esc(w.n)}</span></div>`).join("") || '<p class="mut">No wishes yet.</p>'}</div>`;
  if (G.tab === "msgs")
    body = `<div class="card box"><h3>Messages</h3><p class="mut small" style="margin-top:0">Copy a message to share with your guests.</p>${S.messages
      .map(
        (m, i) =>
          `<div style="margin-top:14px"><div class="row"><b>${esc(m[0])}</b><button class="btn ghost" data-m="${i}" style="padding:8px 14px;min-height:40px;font-size:12px">Copy</button></div><div class="msg">${esc(m[1])}</div></div>`,
      )
      .join("")}</div>`;
  if (G.tab === "guard")
    body = `<div class="card box"><h3>Privacy log</h3><p class="mut small" style="margin-top:0">Every letter opened, every reply, every arrival and every attempt that was stopped.</p>${S.log.map((l) => `<div class="log"><time>${hm(l.at)}</time><span class="${l.x ? "flag" : ""}">${esc(logText(l.t))}</span></div>`).join("")}</div>`;
  // Keep the navigation mounted so choosing a section can animate the menu closed.
  if (!$("#family-content")) {
    fb.innerHTML = `<nav class="family-nav" aria-label="Family Room">
      <h2>The Family Room</h2>
      <span class="mut small"></span>
      <button type="button" id="family-menu" aria-label="Family menu" aria-expanded="false" aria-controls="family-sections">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M3 12h18"/><path d="M3 12h18"/><path d="M3 12h18"/>
        </svg>
      </button>
      <div id="family-sections"><div class="menu-clip"><div class="tabs">
        ${tabs.map(([key]) => `<button type="button" data-tab="${key}"></button>`).join("")}
      </div></div></div>
    </nav><div id="family-content"></div>`;
    const menu = $("#family-menu");
    setFamilyMenu(false);
    menu.onclick = () =>
      setFamilyMenu(menu.getAttribute("aria-expanded") !== "true");
    fb.querySelectorAll("[data-tab]").forEach((button) => {
      button.onclick = () => {
        if (mobileFamily.matches) menu.focus({ preventScroll: true });
        setFamilyMenu(false);
        G.tab = button.dataset.tab;
        family();
      };
    });
    logout("family");
  }
  $(".family-nav .mut").textContent =
    S.invitation.name + " · " + S.invitation.occasion;
  for (const [key, label] of tabs) {
    const button = $(`[data-tab="${key}"]`);
    button.textContent = label;
    button.classList.toggle("on", G.tab === key);
    if (G.tab === key) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  $("#family-content").innerHTML = body;
  if (G.tab === "guests") $("#export-attendance").onclick = showAttendanceExport;
  if (G.tab === "over") paintFamilyTotals();
  const copy = async (t, b) => {
    const label = b.textContent;
    try {
      await navigator.clipboard.writeText(t);
      b.textContent = "Copied";
    } catch (e) {
      // A single-line prompt loses the paragraphs when copying manually.
      const dialog = document.createElement("dialog");
      dialog.className = "card box copy-dialog";
      dialog.innerHTML = '<label for="copy-message">Select and copy your message</label><textarea readonly id="copy-message" rows="9"></textarea><form method="dialog"><button class="btn">Done</button></form>';
      const field = dialog.querySelector("textarea");
      field.value = t;
      dialog.onclose = () => dialog.remove();
      document.body.append(dialog);
      dialog.showModal();
      field.select();
    }
    setTimeout(() => (b.textContent = label), 1800);
  };
  wireSharedLinks(copy);
  fb.querySelectorAll("[data-m]").forEach(
    (b) => (b.onclick = () => copy(S.messages[+b.dataset.m][1], b)),
  );
  fb.querySelectorAll("[data-link]").forEach(
    (b) =>
      (b.onclick = () =>
        copy(invitationURL(S.guests.find((g) => g.id === b.dataset.link)), b)),
  );
  fb.querySelectorAll("[data-copy]").forEach(
    (b) =>
      (b.onclick = () => {
        const g = S.guests.find((x) => x.id === b.dataset.copy);
        copy(invitationText(g), b);
      }),
  );

  fb.querySelectorAll("[data-unlock]").forEach(
    (b) =>
      (b.onclick = () =>
        run(b, async () => {
          if (
            !confirm(
              "Cancel the current invitation link and pass? Send the guest the replacement link to verify again.",
            )
          )
            return;
          await api("reset", { id: b.dataset.unlock });
          notice("Old link cancelled. Copy and send the new link.");
          await loadStaff("family", true);
        })),
  );
  const tf = $("#tf");
  if (tf)
    tf.onsubmit = (e) => {
      e.preventDefault();
      run(tf.querySelector("button"), async () => {
        const receipt = await api("note", { text: $("#tt").value.trim() });
        if (receipt.delivered === false)
          notice("Saved in the workbook. Email delivery failed.");
        await loadStaff("family", true);
      });
    };
  const nf = $("#nf");
  if (nf) {
    const hasEmail = $("#has-email"),
      email = $("#family-email");
    function updateEmailField() {
      const enabled = hasEmail.checked;
      email.disabled = !enabled;
      email.required = enabled;
      if (!enabled) email.value = "";
      $("#family-email-field").hidden = !enabled;
      $("#email-hint").textContent = enabled
        ? "Only this address will receive the verification code."
        : "Your guest enters their own email. The first person to verify claims the invitation.";
    }
    hasEmail.onchange = updateEmailField;
    updateEmailField();
    let a = 2,
      k = 2;
    nf.querySelectorAll("[data-na]").forEach(
      (b) =>
        (b.onclick = () => {
          a = Math.max(1, Math.min(6, a + +b.dataset.na));
          $("#na").value = a;
        }),
    );
    nf.querySelectorAll("[data-nk]").forEach(
      (b) =>
        (b.onclick = () => {
          k = Math.max(0, Math.min(6, k + +b.dataset.nk));
          $("#nk").value = k;
        }),
    );

    nf.onsubmit = (e) => {
      e.preventDefault();
      run(nf.querySelector("button.btn"), async () => {
        const { guest: g } = await api("create", {
          name: $("#nn").value.trim(),
          ...(hasEmail.checked && {
            emailAssigned: true,
            email: email.value.trim(),
          }),
          allowA: a,
          allowK: k,
        });
        if (!S.guests.some((guest) => guest.id === g.id)) {
          S.guests.push(g);
          S.totals.registered++;
        }
        nf.reset();
        if (!$("#nout")) return;
        updateEmailField();
        a = k = 2;
        $("#nout").innerHTML =
          `<div class="msg" style="margin-top:14px">${esc(invitationText(g))}</div><div class="row"><button type="button" class="btn ghost" id="nc">Copy letter</button><button type="button" class="btn" id="nl">Copy link</button></div>`;
        $("#nc").onclick = (e) => copy(invitationText(g), e.target);
        $("#nl").onclick = (e) => copy(invitationURL(g), e.target);
      });
    };
  }
}
function guestSignIn() {
  document.title = "Guest sign in · The Fairy Post";
  box.innerHTML = `<form class="card pin guest-login" id="guest-login">
    <img src="/a/m.svg" alt="">
    <p class="kicker">GUEST SIGN IN</p>
    <div id="guest-party" aria-live="polite"><h2>Welcome back</h2></div>
    <p class="mut">Use the same browser you used to verify your email.</p>
    <label for="guest-name">Full name</label>
    <input id="guest-name" maxlength="100" required autocomplete="name" autocapitalize="words" placeholder="Name on your invitation" aria-describedby="guest-error">
    <p id="guest-error" class="small" role="alert"></p>
    <button class="btn">View my RSVP</button>
    <p class="mut small">First visit? Open the invitation link the family sent you.</p>
    <a href="/">Back to The Fairy Post</a>
  </form>`;
  const form = $("#guest-login");
  const heading = $("#guest-party");
  api("guestEvent")
    .then(({ invitation }) => {
      if (invitation?.occasion)
        heading.innerHTML = partyHeading(invitation, true);
    })
    .catch(() => {}); // Sign-in still works if the optional heading cannot load.
  const field = $("#guest-name");
  const error = $("#guest-error");
  field.oninput = () => {
    error.textContent = "";
    field.removeAttribute("aria-invalid");
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const name = field.value.trim();
    if (!name) {
      error.textContent = "Enter your full name.";
      field.focus();
      return;
    }
    run(form.querySelector("button"), async () => {
      const data = await api("resume", { name });
      if (/^[a-f0-9]{36}$/.test(data.personalCode)) {
        location.replace("/invite/" + data.personalCode);
        return;
      }
      field.setAttribute("aria-invalid", "true");
      error.textContent =
        "We couldn’t open your RSVP here. Check your full name and use the same browser you verified in. You can also reopen your invitation link or ask the family for help.";
      field.focus();
    });
  };
}
async function route() {
  const start = ++epoch;
  clearTimeout(poll);
  poll = undefined;
  stopPass();

  const role = active();
  scrollTo(0, 0);
  if (path === "/guest") return guestSignIn();
  waiting(role === "letter" ? "Finding your letter…" : "Just a moment…");
  if (role === "letter") {
    currentCode = /^\/invite\/(g?[0-9a-f]{36})$/.exec(path)?.[1] || "";
    if (!currentCode) return showLetter({ locked: true });
    G.step = "letter";
    try {
      const data = await api("open", { code: currentCode });
      if (!data.locked && typeof qrcode === "undefined")
        await loadLibrary("/a/qrcode.js");
      if (start === epoch) showLetter(data);
    } catch {
      if (start === epoch) waiting("We couldn’t reach your letter.", true);
    }
    return;
  }
  if (role === "family") {
    document.onvisibilitychange = () => {
      if (!document.hidden && poll && start === epoch) {
        clearTimeout(poll);
        refresh();
      }
    };
  }
  async function refresh(force = false) {
    if (start !== epoch) return;
    poll = undefined;
    try {
      if (force || !document.hidden) await loadStaff(role, force);
    } catch (err) {
      if (start !== epoch) return;
      if (err.status === 401) {
        stopCamera();
        if (role === "gate") {
          G.gateOK = false;
          gate();
        } else {
          G.famOK = false;
          family();
        }
        return;
      }
      if (force) return waiting("We couldn’t reach the guest list.", true);
      report(err);
    }
    if (start === epoch) poll = setTimeout(refresh, 12000);
  }
  await refresh(true);
}
addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
route();
