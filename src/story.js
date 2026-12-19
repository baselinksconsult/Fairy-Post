// Public, browser-only story. No application client, account or persistent storage.
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s),
    all = (s) => [...document.querySelectorAll(s)];
  const safe = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const motion = !matchMedia("(prefers-reduced-motion:reduce)").matches;
  const button = (action, label, kind = "btn") =>
    `<button type="button" class="${kind}" data-action="${action}">${label}</button>`;
  const logo =
    '<img class="mark" src="/a/m.svg" width="96" height="96" alt="">';
  const jump = (id, label) => `<a class="btn" href="#${id}">${label}</a>`;
  let toast,
    version = 0;
  function announce(t) {
    clearTimeout(toast);
    $("#announcement").textContent = t;
    toast = setTimeout(() => ($("#announcement").textContent = ""), 3500);
  }
  function sparkle(el) {
    const r = el.getBoundingClientRect();
    dust(r.left + r.width / 2, r.top + r.height / 2, 43, 1.8);
  }
  function travel(id) {
    const el = $("#" + id);
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "center" });
  }
  function later(fn, time) {
    const v = version;
    setTimeout(
      () => {
        if (version === v) fn();
      },
      motion ? time : 5,
    );
  }
  const celebrate = new Date();
  celebrate.setDate(celebrate.getDate() + 42 + (6 - celebrate.getDay()));
  celebrate.setHours(15, 0, 0, 0);
  const when = celebrate.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const firstNames =
    "Ella Leo Ava Kemi Zain Amara Jude Sade Ada Nia Zara Finn Maya Noah Imani Remi Ayo Kai Lila Theo".split(
      " ",
    );
  const lastNames = "Brooks Cole Allen Wells James".split(" ");
  const seedWishes = [
    ["Sade", "May your days be full of butterflies and birthday cake."],
    ["Theo", "A pocket full of stardust for every adventure."],
    ["Ada", "Keep dancing, little Mira. The moon is watching!"],
  ];
  let people,
    person,
    wishes,
    tab,
    mail,
    mailCode,
    mailExpiry,
    mailDelay,
    mailNext,
    turn,
    edition,
    qrText = "",
    qrReady = false,
    scanning = false,
    received = false,
    boardSeen = false;
  const party = (p) => p.adults + p.kids.length;
  const status = (p) => (p.inside ? "Checked in" : p.reply);
  const summary = () => {
    const yes = people.filter((p) => p.reply === "Confirmed"),
      no = people.filter((p) => p.reply === "Declined").length;
    const total = (fn) => yes.reduce((sum, p) => sum + fn(p), 0);
    return {
      "Invited families": people.length,
      Confirmed: yes.length,
      Declined: no,
      "Awaiting reply": people.length - yes.length - no,
      Adults: total((p) => p.adults),
      Children: total((p) => p.kids.length),
      "Checked in": total((p) => (p.inside ? party(p) : 0)),
      Wishes: wishes.length,
    };
  };
  function seed() {
    people = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      name: firstNames[i % 20] + " " + lastNames[Math.floor(i / 20)],
      email: "letter" + (i + 1) + "@example.com",
      reply: i < 72 ? "Confirmed" : i < 80 ? "Declined" : "Awaiting reply",
      adults: i < 72 ? 1 + (i % 2) : 0,
      kids: i < 72 && i % 3 !== 0 ? ["Ivy"] : [],
      notes: "",
      inside: i < 12,
    }));
    people[80].name = "Amelia Hart";
    people[80].email = "amelia@example.com";
    person = people[80];
    wishes = seedWishes.slice();
    tab = "Summary";
  }
  const mask = () => {
    const [n, d] = person.email.split("@");
    return safe(n.slice(0, 2) + "***@" + d);
  };
  const sample = (p) => location.origin + "/#sample-" + p.id;
  function letter(action) {
    return `<div class="env"><div class="back"></div><div class="paper"><img src="/a/m.svg" alt=""><b>For ${safe(person.name.split(" ")[0].slice(0, 18))}</b><small>Mira’s garden party</small></div>
 <div class="front"><svg viewBox="0 0 500 320" aria-hidden="true"><path d="M0 19 250 177 500 19 M6 313 219 158M494 313 281 158M8 30V312H492V30" stroke-width="1.25"/><path d="M14 36V306H486V36" stroke-dasharray="3 4"/><path d="M28 289q38 1 48-22Q53 261 28 289M28 289q-4-31 16-47q8 20-16 47M472 289q-38 1-48-22q23-6 48 22M472 289q4-31-16-47q-8 20 16 47"/></svg></div>
 <div class="flap"><svg viewBox="0 0 500 190" aria-hidden="true"><path d="M12 14H488L250 162Z" stroke-width="1.3"/><path d="M30 20H470L250 155Z" stroke-dasharray="3 4"/><path d="M185 71q52 3 65-28q13 31 65 28M218 51q-8 25 32 29q40-4 32-29"/><path fill="#c7a056" d="m250 43 4 14 9 4-9 3-4 12-4-12-9-3 9-4Z"/></svg></div>
 <button class="seal" data-action="${action}" aria-label="Open the enchanted envelope"><img src="/a/m.svg" alt=""></button></div>`;
  }
  function hero() {
    $("#envelope").innerHTML = letter("magic");
    $(".art-caption").textContent = "Tap the seal to open";
  }
  function openEnvelope(id, done) {
    const env = $(id + " .env");
    if (env.classList.contains("open")) return;
    env.classList.add("open");
    sparkle(env);
    later(() => {
      if (env.isConnected && env.classList.contains("open")) done();
    }, 1450);
  }
  function receive(step = "message") {
    const el = $("#inbox");
    el.innerHTML =
      step === "message"
        ? `${logo}<h3>The Fairy Post</h3><p class="fine">Sample message · 9:41</p><div class="conversation"><div class="bubble">Hello ${safe(person.name.split(" ")[0])}, a little fairy has a letter for you. You’re invited to Mira’s enchanted garden party!<button data-action="link">fairypost.baselinksng.com/<wbr>#sample-${person.id}</button></div></div><p class="fine">Tap your invitation link</p>`
        : step === "envelope"
          ? `<div class="kicker">Special delivery</div><h3>For ${safe(person.name)}</h3>${letter("seal")}<p>Tap the seal to open</p>`
          : `<div class="paper-box">${logo}<p class="kicker">Dear ${safe(person.name)}</p><p>You’re invited to</p><div class="name">Mira’s</div><h3>Enchanted Garden Party</h3><p>${when} · 3 pm</p>${button("verify", "Accept the invitation")}</div>`;
  }
  function email(step = "start") {
    mail = step;
    const el = $("#mail");
    const digits = `<form id="code-form" class="mail-page" autocomplete="off"><h3>Enter your code</h3><label for="digits">Four digits sent to ${mask()}</label><input id="digits" maxlength="4" inputmode="numeric" pattern="[0-9]{4}" required><div role="alert"></div><button class="btn">Verify code</button>${button("read", "View demo email", "subtle")}${button("send", "Resend code", "subtle")}</form>`;
    el.innerHTML =
      step === "start"
        ? `<div class="mail-page">${logo}<p class="kicker">Only for ${safe(person.name)}</p><h3>Verify your email address</h3><p>We’ll send a code to <b>${mask()}</b></p>${button("send", "Send Code")}</div>`
        : step === "read"
          ? `<div class="mail-page"><div class="fine">Inbox &nbsp; / &nbsp; The Fairy Post</div><img src="/a/icon.png" alt=""><h3>A little fairy has delivered your code</h3><p>Hello ${safe(person.name.split(" ")[0])},</p><div class="code">${mailCode}</div><p class="fine">Your code works once and expires in 10 minutes. Keep it private.</p><i>With love, The Fairy Post</i><p>${button("enter", "Enter the code")}</p></div>`
          : step === "ok"
            ? `<div class="mail-page">${logo}<h3>Email verified</h3><p>Your sample invitation is unlocked.</p>${jump("invitation", "Explore invitation")}</div>`
            : (step === "notify"
                ? `<button class="notification" data-action="read"><b>✉ &nbsp; The Fairy Post · now</b>Your code has arrived. Tap to read.</button>`
                : "") + digits;
    if ($("#digits")) {
      const form = $("#code-form");
      form.onsubmit = (e) => {
        e.preventDefault();
        const value = $("#digits").value;
        if (Date.now() >= mailExpiry || value !== mailCode) {
          $("#mail [role=alert]").textContent =
            Date.now() >= mailExpiry
              ? "This code expired. Resend to try again."
              : "Check the code in your demo email.";
          $("#digits").select();
          return;
        }
        mailCode = "";
        email("ok");
        sparkle(el);
        announce("Email verified in the demo.");
      };
      $("#digits").oninput = () => {
        if (/^\d{4}$/.test($("#digits").value)) form.requestSubmit();
      };
      updateResend();
      if (step === "enter") $("#digits").focus({ preventScroll: true });
    }
  }
  function updateResend() {
    const b = $('#mail [data-action="send"]');
    if (!b || mail === "start") return;
    const left = Math.ceil((mailNext - Date.now()) / 1000);
    b.disabled = left > 0;
    b.textContent = left > 0 ? "Resend in " + left + "s" : "Resend code";
  }
  function send() {
    if (mail !== "start" && Date.now() < mailNext) return;
    mailCode = String(Math.floor(1000 + Math.random() * 9000));
    mailExpiry = Date.now() + 600000;
    mailNext = Date.now() + 60000;
    mail = "sending";
    $("#mail").innerHTML = '<div role="status">A fairy is on the way…</div>';
    clearTimeout(mailDelay);
    mailDelay = setTimeout(
      () => {
        if (mail === "sending") email("notify");
      },
      motion ? 640 : 0,
    );
  }
  function invite() {
    $("#occasion").innerHTML =
      `<div class="stationery"><img src="/a/m.svg" alt=""><div class="kicker">For ${safe(person.name)}</div>${turn ? `<h3>A garden full of wishes</h3><p>Come as you are. Wings are waiting at the gate.</p><p>Up to two adults and two children</p><small>Directions follow a confirmed reply.</small>` : `<div class="name">Mira’s</div><h3>Enchanted Garden Party</h3><p>${when} · 3 pm</p><div id="countdown"></div>`}${jump("reply", "RSVP")}</div>`;
    clock();
  }
  function clock() {
    updateResend();
    if (!$("#countdown")) return;
    const s = Math.max(0, Math.floor((celebrate - Date.now()) / 1000));
    $("#countdown").textContent =
      `${Math.floor(s / 86400)} days · ${Math.floor(s / 3600) % 24}h ${Math.floor(s / 60) % 60}m ${s % 60}s`;
  }

  const sizeLabel = (p) =>
    p.adults +
    " adult" +
    (p.adults === 1 ? "" : "s") +
    " · " +
    p.kids.length +
    (p.kids.length === 1 ? " child" : " children");
  function mini() {
    $("#mini").innerHTML =
      `<div class="receipt"><div class="kicker">Family Room · Live demo</div><b>${safe(person.name)} · ${status(person)}</b>${person.reply === "Confirmed" ? `${sizeLabel(person)} ${person.notes ? " · " + safe(person.notes) : ""}` : ""}<small>${summary().Confirmed} confirmed families</small></div>`;
  }
  function reply() {
    mini();
    const area = $("#reply-art");
    if (person.inside) {
      area.innerHTML =
        '<div class="card panel">Checked in · This reply is now locked.</div>';
      return;
    }
    if (received) {
      area.innerHTML = `<div class="card panel receipt">${logo}<h3>${person.reply === "Confirmed" ? "You’re on the list" : "You let the family know"}</h3><p>Reply received in the sample Family Room.</p>${person.reply === "Confirmed" ? jump("pass-demo", "View my Fairy Pass") : jump("wishes", "Make a wish")}${button("edit", "Change my RSVP", "subtle")}</div>`;
      return;
    }
    area.innerHTML = `<form class="card" id="demo-reply" autocomplete="off"><div class="kicker">For ${safe(person.name)}</div><h3>Who’s flying in?</h3><p class="fine">Up to 2 grown-ups and 2 little fairies</p><div class="row">Grown-ups<div class="stepper"><button type="button" aria-label="Fewer adults" data-action="less">−</button><output id="adults">${person.reply === "Confirmed" ? person.adults : 1}</output><button type="button" aria-label="More adults" data-action="more">+</button></div></div><div id="kids"></div>${button("child", "+ Add a child", "subtle")}<label for="notes">Allergies or food notes</label><input maxlength="320" id="notes" value="${safe(person.notes)}" placeholder="e.g. no nuts"><div class="row">${button("decline", "We can’t come", "subtle")}<button class="btn">Confirm RSVP</button></div></form>`;
    person.kids.forEach((n) => child(n));
    $("#demo-reply").onsubmit = (e) => {
      e.preventDefault();
      submit(true);
    };
  }
  function child(value = "") {
    if (all("#kids input").length >= 2) return;
    $("#kids").insertAdjacentHTML(
      "beforeend",
      `<div class="kid"><label>Child’s first name<input value="${safe(value)}" required maxlength="48"></label><button type="button" aria-label="Remove child" data-action="remove">×</button></div>`,
    );
    if (!value) $("#kids .kid:last-child input").focus();
    $('[data-action="child"]').disabled = all("#kids input").length === 2;
  }
  function submit(yes) {
    const kids = all("#kids input")
        .map((x) => x.value.trim())
        .filter(Boolean),
      a = +$("#adults").value;
    if (yes && !kids.length && !a) return announce("Add at least one guest.");
    Object.assign(person, {
      reply: yes ? "Confirmed" : "Declined",
      adults: yes ? a : 0,
      kids: yes ? kids : [],
      notes: yes ? $("#notes").value.trim() : "",
    });
    received = true;
    reply();
    sparkle($("#reply-art"));
    board();
    passes();
    announce("The sample Family Room has your reply.");
  }
  const holder = () =>
    person.reply === "Awaiting reply" ? people[20] : person;
  function passes() {
    scanning = false;
    $("#frame").classList.remove("scanning");
    edition = 0;
    qrText = "";
    $("#reader").textContent = "Centre the live pass here";
    $("#verdict").className = "";
    $("#verdict").textContent = "Ready to scan";
    $("#arrived").textContent = summary()["Checked in"] + " guests checked in";
    const p = holder();
    const pass =
      p.reply === "Declined"
        ? `<h3>No pass issued</h3><p>This guest declined the invitation.</p>${button("edit", "Change RSVP")}`
        : `<div class="pass pass-preview"><div class="kicker">${p !== person ? "Sample confirmed guest" : "Your Fairy Pass"}</div><h3>${safe(p.name)}</h3><b>Family ${String(p.id).padStart(2, "0")}</b><p>${sizeLabel(p)}</p>
 ${p.inside ? "<h3>Everyone is checked in.</h3>" : '<div class="qr"></div><div class="timer"><i></i></div><p class="expiry fine"></p><small>Show this live pass to the usher.</small>'}<p class="fine">Demo only · No admission</p></div>`;
    $("#pass-screen").innerHTML =
      pass +
      (p.inside
        ? ""
        : p.reply === "Confirmed"
          ? button("refresh", "Refresh pass ↻", "subtle")
          : "");
    $("#visitor").innerHTML = pass;
    $('[data-action="scan"]').disabled = p.reply === "Declined";
    updateQR();
  }
  function loadQR() {
    if (window.qrcode) {
      qrReady = true;
      updateQR();
      return;
    }
    if ($("#qr-lib")) return;
    const s = document.createElement("script");
    s.src = "/a/qrcode.js";
    s.id = "qr-lib";
    s.onload = () => {
      qrReady = true;
      updateQR();
    };
    s.onerror = () => {
      s.remove();
      announce("Couldn’t load the sample pass. Refresh to try again.");
    };
    document.head.append(s);
  }
  function updateQR() {
    if (!qrReady || !$(".qr") || document.hidden) return;
    const now = Date.now(),
      left = Math.ceil((edition - now) / 1000);
    if (left <= 0) {
      edition = now + 20000;
      qrText = "FAIRY DEMO ONLY / SAMPLE " + holder().id + " / " + edition;
      const qr = qrcode(0, "M");
      qr.addData(qrText);
      qr.make();
      const svg = qr.createSvgTag({ cellSize: 3, margin: 9, scalable: true });
      all(".qr").forEach((el) => {
        el.innerHTML = svg;
        el.setAttribute("aria-label", "Sample QR code, no admission");
        if (motion)
          el.animate(
            [
              { opacity: 0.2, transform: "scale(.94)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: 460 },
          );
      });
    }
    all(".expiry").forEach(
      (el) =>
        (el.textContent =
          "Live demo · refresh in " + Math.ceil((edition - now) / 1000) + "s"),
    );
    all(".timer i").forEach(
      (el) => (el.style.width = Math.max(0, (edition - now) / 200) + "%"),
    );
  }
  function scan() {
    if (scanning) return;
    const p = holder(),
      scenario = $("#scenario").value,
      target = $("#reader"),
      source = $("#visitor .qr");
    if (!qrReady) {
      loadQR();
      announce("Loading the sample pass. Try again shortly.");
      return;
    }
    if (p.reply !== "Confirmed") return;
    if (!p.inside && edition - Date.now() < 2300) {
      edition = 0;
      updateQR();
    }
    const payload = qrText,
      until = edition,
      frame = $("#frame"),
      result = $("#verdict");
    scanning = true;
    result.textContent = "Reading pass…";
    result.className = "";
    const image = source?.innerHTML || "Previously admitted";
    if (source && motion) {
      const a = source.getBoundingClientRect(),
        b = target.getBoundingClientRect();
      const flyer = document.createElement("div");
      flyer.className = "flyer";
      flyer.innerHTML = image;
      document.body.append(flyer);
      Object.assign(flyer.style, {
        top: a.top + "px",
        left: a.left + "px",
        width: a.width + "px",
      });
      const flight = flyer.animate(
        [
          { transform: "translate(0,0)" },
          {
            transform: `translate(${b.left - a.left + (b.width - a.width) / 2}px,${b.top - a.top + (b.height - a.height) / 2}px) scale(${b.width / a.width})`,
          },
        ],
        { duration: 600, easing: "ease-in-out" },
      );
      flight.onfinish = () => flyer.remove();
    }
    if (innerWidth <= 720) travel("usher");
    later(() => {
      if (!scanning || holder() !== p) return;
      target.innerHTML = image;
      frame.classList.add("scanning");
    }, 570);
    later(() => {
      if (!scanning || holder() !== p) return;
      scanning = false;
      frame.classList.remove("scanning");
      const expired = scenario === "late" || (!p.inside && until < Date.now());
      const invalid = scenario === "bad" || (!p.inside && payload !== qrText);
      const used = scenario === "used" || p.inside;
      result.className = expired || invalid ? "stop" : used ? "warn" : "good";
      result.innerHTML = expired
        ? "<b>Pass expired</b>Refresh the live pass."
        : invalid
          ? "<b>Invalid invitation</b>Entry stopped."
          : used
            ? "<b>Already inside</b>No extra admission."
            : `<b>Welcome, little fairies!</b>${party(p)} admitted · ${safe(p.name)}`;
      if (!expired && !invalid && !used) {
        p.inside = true;
        sparkle(result);
        $("#arrived").textContent =
          summary()["Checked in"] + " guests checked in";
        all(".pass-preview").forEach(
          (el) =>
            (el.innerHTML = `${logo}<h3>${safe(p.name)}</h3><p>Everyone is checked in.</p>`),
        );
        $('[data-action="refresh"]')?.remove();
        if (p === person) reply();
        board();
      }
      target.textContent = "Sample scan complete";
    }, 1850);
  }
  let metricRun = 0;
  function board() {
    const stats = summary();
    ++metricRun;
    $("#board").innerHTML =
      `<div class="row"><h3>The Family Room</h3><div class="kicker">Interactive Demo</div></div>
 <div class="metrics">${Object.entries(stats)
   .map(([k, v]) => `<div><b data-count="${v}">${v}</b>${k}</div>`)
   .join("")}</div>
 <div class="tabs">${["Summary", "Guests", "New letter", "Attendance", "Wishes"].map((t) => `<button data-tab="${t}" aria-pressed="${t === tab}" class="${t === tab ? "on" : ""}">${t}</button>`).join("")}</div><div id="table"></div>`;
    const t = $("#table");
    if (tab === "New letter") {
      t.innerHTML = `<form class="links" id="add" autocomplete="off"><h3>Send a new letter</h3><p class="fine">Use fictional details. No invitation will be sent.</p><label for="new-name">Guest’s full name</label><input id="new-name" required maxlength="80" placeholder="Florence Vale"><label for="new-email">Email address</label><input id="new-email" required type="email" maxlength="254" placeholder="florence@example.com"><button class="btn">Generate invitation link</button></form>`;
      $("#add").onsubmit = (e) => {
        e.preventDefault();
        const name = $("#new-name").value.trim(),
          email = $("#new-email").value.trim().toLowerCase();
        if (!name || people.some((p) => p.email === email))
          return announce("Use a name and an unused example email.");
        person = {
          id: people.length + 1,
          name,
          email,
          reply: "Awaiting reply",
          inside: false,
          kids: [],
          adults: 0,
          notes: "",
        };
        people.push(person);
        newLetter();
        $("#table").innerHTML =
          `<div class="links"><h3>${safe(name)}’s letter</h3><p>A sample link for this page session</p><input readonly aria-label="Demo invitation link" value="${safe(sample(person))}"><div class="actions">${button("copy", "Copy invitation")}${button("invitation", "Open sample letter →", "subtle")}</div></div>`;
        sparkle($("#table"));
      };
      return;
    }
    if (tab === "Wishes") {
      t.innerHTML = wishes
        .map(
          ([n, w]) =>
            `<div class="wish"><b>${safe(n)}</b><p>${safe(w)}</p></div>`,
        )
        .join("");
      return;
    }
    t.innerHTML = `${tab === "Guests" ? '<label for="search">Search guests</label><input type="search" id="search" placeholder="Search by name or family number">' : `<div class="row"><b>${tab === "Summary" ? "Latest replies" : "At the gate"}</b>${button("add", "＋ Add a guest", "subtle")}</div>`}<div id="records" tabindex="0" aria-label="Sample guests"></div>`;
    const rows = () => {
      const term = $("#search")?.value.trim().toLowerCase() || "";
      let list = [
        person,
        ...people.filter((p) => p !== person).reverse(),
      ].filter(
        (p) => p.name.toLowerCase().includes(term) || String(p.id) === term,
      );
      if (tab === "Summary")
        list = [
          person,
          ...list
            .filter((p) => p !== person && p.reply !== "Awaiting reply")
            .slice(0, 3),
        ];
      if (tab === "Attendance") list = list.filter((p) => p.inside);
      $("#records").innerHTML =
        list
          .map(
            (p) =>
              `<div class="list-row"><span>${p.id} · ${safe(p.name)} ${p.reply === "Confirmed" ? `<small>· ${party(p)} attending</small>` : ""}</span><span class="chip">${status(p)}</span></div>`,
          )
          .join("") || "No guests found.";
    };
    rows();
    if ($("#search")) $("#search").oninput = rows;
  }
  function animateStats() {
    if (!motion || boardSeen) return;
    boardSeen = true;
    const nodes = all("[data-count]"),
      start = performance.now(),
      run = metricRun;
    function step(now) {
      if (run !== metricRun) return;
      const ratio = Math.min(1, (now - start) / 950);
      nodes.forEach(
        (n) =>
          (n.textContent = Math.round(
            +n.dataset.count * (1 - (1 - ratio) ** 3),
          )),
      );
      if (ratio < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function notes() {
    $("#keepsakes").innerHTML = wishes
      .slice(0, 3)
      .map(
        ([n, w]) =>
          `<div class="wish-note"><p>${safe(w)}</p><small>With love, ${safe(n)}</small></div>`,
      )
      .join("");
  }
  $("#wish-form").onsubmit = (e) => {
    e.preventDefault();
    const input = $("#wish-text");
    if (!input.value.trim()) return;
    wishes.unshift([person.name, input.value.trim()]);
    input.value = "";
    notes();
    board();
    sparkle($("#keepsakes"));
    announce("Your wish arrived in the sample Family Room.");
  };

  function newLetter() {
    version++;
    received = false;
    turn = false;
    mailCode = "";
    mailNext = 0;
    $("#scenario").selectedIndex = 0;
    hero();
    receive();
    email();
    invite();
    reply();
    passes();
    board();
    notes();
  }
  function reset() {
    seed();
    newLetter();
    $("#wish-text").value = "";
    $("#questions")
      .querySelectorAll("details")
      .forEach((el) => (el.open = false));
    history.replaceState(null, "", location.pathname);
    announce("Experience reset.");
  }
  function openSample() {
    const id = /^#sample-(\d+)$/.exec(location.hash)?.[1];
    if (!id) return;
    const chosen = people.find((p) => p.id === Number(id));
    if (chosen && chosen.id > 100) {
      person = chosen;
      newLetter();
    } else if (!chosen)
      announce(
        "This sample exists only in its original tab. Try Amelia’s letter.",
      );
    travel("receive");
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-action],[data-tab]");
    if (!b) return;
    if (b.dataset.tab) {
      tab = b.dataset.tab;
      board();
      $(".tabs .on").focus({ preventScroll: true });
      return;
    }
    switch (b.dataset.action) {
      case "magic":
        if ($("#envelope .open")) {
          if (b.classList.contains("art-caption")) {
            $("#envelope .open").classList.remove("open");
            b.textContent = "Tap the seal to open";
          } else {
            receive("open");
            travel("receive");
          }
          return;
        }
        openEnvelope("#envelope", () => {
          receive("open");
          $(".art-caption").textContent = "Close the envelope";
          travel("receive");
        });
        break;
      case "invitation":
      case "replay":
        receive();
        hero();
        travel("receive");
        break;
      case "link":
        receive("envelope");
        $("#inbox .seal").focus({ preventScroll: true });
        break;
      case "seal":
        openEnvelope("#inbox", () => {
          receive("open");
          $("#inbox button").focus({ preventScroll: true });
        });
        break;
      case "verify":
        travel("verify");
        break;
      case "send":
        send();
        break;
      case "read":
      case "enter":
        email(b.dataset.action);
        break;
      case "again-mail":
        email();
        travel("mail");
        break;
      case "turn":
        turn = !turn;
        invite();
        if (motion)
          $(".stationery").animate(
            [{ transform: "rotateY(90deg)" }, { transform: "rotateY(0)" }],
            { duration: 460 },
          );
        break;
      case "edit":
        received = false;
        reply();
        travel("reply-art");
        break;
      case "more":
      case "less":
        $("#adults").value = Math.min(
          2,
          Math.max(
            0,
            +$("#adults").value + (b.dataset.action === "more" ? 1 : -1),
          ),
        );
        break;
      case "decline":
        submit(false);
        break;
      case "child":
        child();
        break;
      case "remove":
        b.closest(".kid").remove();
        $('[data-action="child"]').disabled = false;
        break;
      case "refresh":
        edition = 0;
        loadQR();
        break;
      case "scan":
        scan();
        break;
      case "add":
        tab = "New letter";
        board();
        $("#new-name").focus();
        break;
      case "copy":
        navigator.clipboard
          ?.writeText(sample(person))
          .then(() => announce("Sample link copied for this session."))
          .catch(() => $("#table input").select());
        if (!navigator.clipboard) $("#table input").select();
        break;
      case "replay-wishes":
        notes();
        if (motion)
          all(".wish-note").forEach((el, i) =>
            el.animate(
              [
                { opacity: 0, translate: "0 35px" },
                { opacity: 1, translate: "0 0" },
              ],
              { duration: 540, delay: i * 170, fill: "backwards" },
            ),
          );
        break;
      case "reset":
        reset();
        travel("home");
        break;
      case "restart":
        reset();
        $("#journey").scrollIntoView({ block: "start" });
        if (motion)
          all("#trail li").forEach((el, i) =>
            el.animate(
              [
                { opacity: 0, translate: "0 24px" },
                { opacity: 1, translate: "0 0" },
              ],
              { duration: 650, delay: 180 + i * 140, fill: "backwards" },
            ),
          );
        break;
    }
  });
  const journey = [
    [
      "The family adds a guest.",
      "family-demo",
      "New guest",
      "M15 38q0-16 15-16t15 16ZM23 14a7 7 0 1 0 14 0 7 7 0 1 0-14 0M49 12h10m-5-5v10",
    ],
    [
      "A personal letter is created.",
      "family-demo",
      "Link ready",
      "M7 8h46v29H7zM7 8l23 17L53 8M7 37l18-16m28 16-18-16",
    ],
    [
      "The guest opens the seal.",
      "receive",
      "Special delivery",
      "M6 18 30 2l24 16v22H6zM6 18l24 14 24-14M17 24V12h26v12",
    ],
    [
      "A code verifies their email.",
      "verify",
      "Verified",
      "M30 3 48 9v12q0 11-18 21Q12 32 12 21V9ZM20 22l7 7 13-15",
    ],
    [
      "Their RSVP arrives.",
      "reply",
      "Coming",
      "M13 5h34v35H13zM20 15l3 3 6-7M20 28l3 3 6-7M33 16h9m-9 13h9",
    ],
    [
      "A live Fairy Pass appears.",
      "pass-demo",
      "20 seconds",
      "M15 5h13v13H15zM32 5h13v13H32zM15 23h13v13H15zM32 24h5v7h8v6H32zM42 22h4v4h-4z",
    ],
    [
      "The party reaches the gate.",
      "gate-demo",
      "Welcome",
      "M7 40V16h6v24M47 40V16h6v24M13 21Q30-4 47 21v19H13zM30 9v31M21 15v25M39 15v25",
    ],
    [
      "The usher scans the pass.",
      "gate-demo",
      "Pass checked",
      "M9 16V6h11M40 6h11v10M51 27v11H40M20 38H9V27M4 22h52M19 12h22v20H19z",
    ],
    [
      "The family sees who arrived.",
      "family-demo",
      "Checked in",
      "M9 37h42M14 33V22h6v11zM27 33V15h6v18zM40 33V6h6v27z",
    ],
  ];
  $("#trail").innerHTML = journey
    .map(
      ([text, id, cap, path], i) =>
        `<li><i>${i + 1}</i><a href="#${id}">${text}</a><figure aria-hidden="true"><svg viewBox="0 0 60 46"><path d="${path}"/></svg>${cap}</figure></li>`,
    )
    .join("");
  const questions = [
    [
      "How do I receive my invitation?",
      "The family sends you a personal letter link or a shared registration link. Open the link they sent you. The examples on this page are fictional.",
    ],
    [
      "Do I need to download an application?",
      "No. Open the invitation in your browser and keep using that same browser for your reply and live pass.",
    ],
    [
      "How does email verification work?",
      "Request a four-digit code at the address shown or enter your own when asked. Shared registration also asks for your name and mobile number. The email code works once for ten minutes. You can request another after 60 seconds.",
    ],
    [
      "Can I bring my children?",
      "Your invitation shows how many adults and children the family can welcome. When children are included, add each child’s first name to your reply.",
    ],
    [
      "Can I forward my invitation?",
      "Please keep the link private. A personal invitation opens only in the verifying browser once claimed. Forwarding an unclaimed letter without a set email or an open shared link could let someone else register.",
    ],
    [
      "How do I confirm attendance?",
      "Verify your email, choose your party size, enter any children’s names and food notes, then confirm. If you can’t attend, choose the decline option.",
    ],
    [
      "Can I change my RSVP?",
      "Reopen the invitation in your verified browser and choose Change my RSVP before check-in, while the invitation is active. Contact the family if someone has already checked in.",
    ],
    [
      "What happens when I arrive?",
      "Show your live Fairy Pass. The usher checks the family number and admits those present. If you arrive separately, tell the usher who has arrived.",
    ],
    [
      "What if I lose my invitation?",
      "Choose Guest sign in and enter your full name in the browser where you verified your email. If you changed browsers, cleared your cookies or lost your phone, ask the family to reset access and send a replacement link.",
    ],
    [
      "Does it work on Android and iPhone?",
      "Use a current mobile browser such as Chrome on Android or Safari on iPhone. Keep cookies enabled and reopen the invitation in the browser you used to verify.",
    ],
  ];
  $("#questions").innerHTML = questions
    .map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`)
    .join("");
  for (let i = 0; i < 17; i++) {
    const a = i * 2.4,
      r = 44 + (i % 4) * 3;
    $(".scene").insertAdjacentHTML(
      "beforeend",
      `<span class="glint" aria-hidden="true" style="left:${48 + Math.sin(a) * r}%;top:${48 + Math.cos(a) * r}%;font-size:${12 + (i % 5) * 6}px;animation-delay:-${i * 0.47}s">✦</span>`,
    );
  }
  seed();
  newLetter();
  setInterval(() => {
    if (!document.hidden) {
      clock();
      updateQR();
    }
  }, 1000);
  addEventListener("hashchange", openSample);
  openSample();
  const observer = new IntersectionObserver(
    (entries) =>
      entries.forEach(({ target, isIntersecting }) => {
        if (!isIntersecting) return;
        if (target.id === "pass-demo" || target.id === "gate-demo") loadQR();
        if (target.id === "board") animateStats();
        target.dataset.reveal = "shown";
        observer.unobserve(target);
      }),
    { rootMargin: "90px" },
  );
  all(
    ".chapter .copy,.stage-art,.wide h2,#keepsakes,#pass-demo,#gate-demo,#board,#trail li",
  ).forEach((el) => {
    if (motion) el.dataset.reveal = "waiting";
    observer.observe(el);
  });
  let waiting = false;
  function progress() {
    waiting = false;
    const trail = $("#trail"),
      r = trail.getBoundingClientRect(),
      y = innerHeight * 0.62 - r.top;
    trail.style.setProperty(
      "--length",
      Math.max(0, Math.min(100, (100 * y) / r.height)) + "%",
    );
    all("#trail li").forEach((li) =>
      li.classList.toggle("lit", li.offsetTop + li.offsetHeight / 2 < y),
    );
    if (motion && scrollY < innerHeight * 1.4)
      $(".sky").style.setProperty(
        "--rise",
        Math.min(scrollY * 0.085, 80) + "px",
      );
  }
  addEventListener(
    "scroll",
    () => {
      if (!waiting) {
        waiting = true;
        requestAnimationFrame(progress);
      }
    },
    { passive: true },
  );
  progress();
})();
