import { matches } from "./otp.js";
import { contacts, masked, normalEmail } from "./contact.js";
// Commands run against one locked guest, or a read snapshot of the dashboard.
const FAIRIES = [
  "Bluebell",
  "Primrose",
  "Willow",
  "Hazel",
  "Clover",
  "Juniper",
  "Poppy",
  "Sage",
  "Iris",
  "Fern",
  "Daisy",
  "Pip",
  "Rowan",
  "Skye",
  "Lumi",
  "Twinkle",
  "Marigold",
  "Wren",
  "Snowdrop",
  "Thistle",
  "Meadow",
  "Briar",
  "Sorrel",
  "Linden",
];
function fairyFor(name, i) {
  let h = 0;
  for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 997;
  return FAIRIES[(h + i) % FAIRIES.length];
}
function issue(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
function line(value, max, min = 1) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)
  )
    issue("Check the length and format of your entry.");
  return value.trim();
}
function integer(n, min, max) {
  if (!Number.isInteger(n) || n < min || n > max)
    issue("Check the number of guests.");
  return n;
}
function checkDuplicates(rows, phone, email) {
  if (
    rows.some(
      (g) => (phone && g.phone === phone) || (email && g.email === email),
    )
  )
    issue("A guest already has this number or email address.", 409);
}
function remaining(g, now) {
  return Object.fromEntries(
    Object.entries(g.cooldowns || {}).map(([k, v]) => [
      k,
      Math.max(0, Math.ceil((v - now) / 1000)),
    ]),
  );
}
function deliveryState(g, now) {
  return g.delivery === "pending" && now - g.requestedAt >= 45000
    ? "failed"
    : g.delivery || null;
}
function field(channel) {
  return channel === "email" ? "email" : "phone";
}
function progress(ch, now) {
  const address = ch.address;
  return {
    address,
    cid: ch.id,
    channel: ch.channel,
    state:
      ch.end <= now
        ? "expired"
        : ch.attempts >= ch.max
          ? "blocked"
          : deliveryState(ch, now),
    cooldowns: remaining(ch, now),
  };
}
function visible(g, role) {
  const { id, no, name, allowA, allowK, status, rsvp, inA, inK, at, version } =
    g;
  const data = {
    id,
    no,
    name,
    allowA,
    allowK,
    status,
    rsvp,
    inA,
    inK,
    at,
    version,
  };
  if (role !== "gate")
    Object.assign(data, { methods: masked(g), device: !!g.device });
  if (role === "guest") data.passVersion = g.passVersion;
  if (role === "family")
    Object.assign(data, {
      code: g.code,
      emailAssigned: !!g.emailAssigned,
      openedAt: g.openedAt || null,
      verifiedAt: g.verifiedAt || null,
      verifiedVia: g.verifiedVia || (g.device ? "whatsapp" : null),
      requestedAt: g.requestedAt || null,
      delivery: deliveryState(g, Date.now()),
      channel: g.channel || null,
      notification: g.notification || null,
      receipt: g.receipt || null,
      failedAt: g.failedAt || null,
    });
  return data;
}
// Count each guest record once, before any presentation filters or pagination.
function familyTotals(list) {
  const totals = {
    registered: list.length,
    opened: 0,
    replied: 0,
    confirmed: 0,
    declined: 0,
    adults: 0,
    children: 0,
    attendees: 0,
    checkedIn: 0,
  };
  for (const g of list) {
    if (g.openedAt || g.status >= 1) totals.opened++;
    if (g.rsvp?.coming === false) totals.declined++;
    if (g.rsvp?.coming !== true) continue;
    totals.confirmed++;
    totals.adults += g.rsvp.adults;
    totals.children += g.rsvp.kids.length;
    if (g.status === 3) totals.checkedIn++;
  }
  totals.replied = totals.confirmed + totals.declined;
  totals.attendees = totals.adults + totals.children;
  return totals;
}
function transition(list, events, input, now, limit) {
  const { action, device, code, id } = input;
  let g = list.find((row) => row.id === id);
  const change = (data, t, x = false, kind = "", value = "", save = true) => ({
    data,
    event: {
      at: now,
      t,
      x: x ? 1 : 0,
      kind,
      value,
      n: g ? g.name : "",
      no: g ? g.no : 0,
    },
    guest: save ? g : null,
  });
  const self = () => ({ guest: visible(g, "guest") });
  if (action === "resume") {
    limit(input.bucket, 12, 60);
    const name = input.name.toLowerCase();
    const matches = list.filter(
      (row) =>
        row.verifiedVia === "email" &&
        row.device &&
        row.name.trim().replace(/\s+/g, " ").toLowerCase() === name &&
        input.matchesDevice(row),
    );
    // Never guess between two people using the same name on one browser.
    return {
      data:
        matches.length === 1
          ? { personalCode: matches[0].code }
          : { locked: true },
    };
  }
  if (action === "login") {
    limit(input.bucket, 8, 600);
    if (input.role) limit("staff:" + input.role, 80, 600);
    return { data: { allowed: true } };
  }
  if (action === "family") {
    const rows = events.slice().reverse();
    return {
      data: {
        totals: familyTotals(list),
        guests: list.map((row) => visible(row, "family")),
        log: rows.map(({ t, at, x }) => ({ t, at, x })),
        wishes: rows
          .filter((e) => e.kind === "Wish")
          .map((e) => ({ w: e.value, n: e.n, at: e.at })),
        notes: rows
          .filter((e) => e.kind === "Note")
          .map((e) => ({ t: e.value, at: e.at })),
      },
    };
  }
  if (action === "gate") {
    const yes = list.filter((r) => r.rsvp && r.rsvp.coming);
    const arrived = yes.filter((r) => r.status === 3);
    const sum = (fn) => yes.reduce((n, r) => n + fn(r), 0);
    return {
      data: {
        guests: arrived.map(({ no, name, inA, inK, at, status }) => ({
          no,
          name,
          inA,
          inK,
          at,
          status,
        })),
        counts: {
          adIn: sum((r) => r.inA),
          ad: sum((r) => r.rsvp.adults),
          kidsIn: sum((r) => r.inK.length),
          kids: sum((r) => r.rsvp.kids.length),
          famIn: arrived.length,
          fam: yes.length,
        },
      },
    };
  }
  if (action === "create") {
    const name = line(input.name, 80);
    // Only new letters explicitly created with a fixed email use this restriction.
    const emailAssigned = input.emailAssigned === true;
    if (
      emailAssigned &&
      (!normalEmail(input.email) || input.phone !== undefined)
    )
      issue("Enter the guest's email address.");
    const guestManaged = input.email === undefined && input.phone === undefined;
    const { phone, email } = guestManaged
      ? { phone: "", email: "" }
      : contacts(input);
    checkDuplicates(list, phone, email);
    g = {
      id,
      no: list.length + 1,
      name,
      phone,
      email,
      guestManaged,
      emailAssigned,
      allowA: integer(input.allowA, 1, 6),
      allowK: integer(input.allowK, 0, 6),
      code,
      openedAt: null,
      device: null,
      status: 0,
      rsvp: null,
      inA: 0,
      inK: [],
      at: null,
      version: 1,
      passVersion: 1,
    };
    return change(
      { guest: visible(g, "family") },
      "Letter created for " + name,
    );
  }
  if (action === "note") {
    g = null;
    return change(
      {},
      "Note added for the Baselinks team",
      false,
      "Note",
      line(input.text, 1000),
      false,
    );
  }
  if (action === "contact") {
    if (!g) issue("Guest not found.", 404);
    if (g.version !== input.version)
      issue("This guest changed. Please refresh.", 409);
    if (g.emailAssigned)
      issue("This invitation already has a designated email address.", 403);
    if (g.guestManaged)
      issue("Only the guest can verify their email address.", 403);
    const { phone, email } = contacts(input, g);
    checkDuplicates(
      list.filter((row) => row.id !== id),
      phone,
      email,
    );
    if (phone === (g.phone || "") && email === (g.email || ""))
      issue("Please change at least one contact.");
    g.phone = phone;
    g.email = email;
  }
  if (action === "reset" || action === "contact") {
    if (!g) issue("Guest not found.", 404);
    // Never re-open a claimed URL. A replacement letter can only recover the saved contact.
    if (!input.replacement) issue("Please request a new link.", 409);
    delete g.pendingOtp;
    delete g.messageId;
    // A replacement for a previously claimed email invitation retains its owner.
    g.recoveryOnly =
      action === "reset" &&
      !!g.email &&
      !!(g.recoveryOnly || g.verifiedVia === "email" || g.rsvp);
    g.code = input.replacement;
    g.device = null;
    delete g.challenge;
    delete g.challenges;
    delete g.cooldowns;

    g.receipt = g.verifiedAt = g.verifiedVia = g.delivery = g.channel = null;
    if (g.status === 1) g.status = 0;
    g.passVersion++;
    g.version++;
    return change(
      { guest: visible(g, "family") },
      (action === "reset"
        ? "Phone lock reset for "
        : "Contact updated and verification reset for ") + g.name,
    );
  }
  if (action === "find" || action === "scan") {
    if (action === "find") {
      const q = line(input.query, 90).toLowerCase(),
        d = q.replace(/\D/g, "").replace(/^0(?=\d{10}$)/, "234");
      g = list.find((r) => String(r.no) === q.replace(/^#?0+|^#/, ""));
      if (!g) {
        const matches = list.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (d.length >= 4 && r.phone?.endsWith(d)),
        );
        if (matches.length > 1)
          return {
            data: {
              kind: "matches",
              matches: matches.map(({ name, no }) => ({ name, no })),
            },
          };
        g = matches[0];
      }
    }
    if (!g)
      return {
        data: {
          kind: "bad",
          why: "No guest found. Check the spelling or ask the family.",
        },
      };
    if (
      action === "scan" &&
      (input.expired || g.passVersion !== input.version || !g.device)
    ) {
      return change(
        {
          kind: "bad",
          why: "This pass has expired. Ask the guest to open the live pass on their phone.",
        },
        "Expired pass refused for " + g.name,
        true,
        "",
        "",
        false,
      );
    }
    if (
      action === "scan" &&
      (g.lastSlot >= input.slot ||
        (g.status === 3 &&
          g.inA === g.rsvp.adults &&
          g.inK.length === g.rsvp.kids.length))
    ) {
      return change(
        {
          kind: "bad",
          why: "This pass has already been used. For late arrivals, use the next live code or find the family.",
        },
        "Repeat pass refused for " + g.name,
        true,
        "",
        "",
        false,
      );
    }
    const why = !g.rsvp
      ? "Has not RSVP'd yet. Check with the family before letting them in."
      : !g.rsvp.coming
        ? "Replied that they can't come. Check with the family before letting them in."
        : "";
    const data = {
      kind: why ? "bad" : g.status === 3 ? "warn" : "ok",
      g: visible(g, "gate"),
      why,
    };
    if (action === "scan" && !why) {
      // Reserve the signed slot under the spreadsheet lock, even across lanes.
      g.lastSlot = input.slot;
      return change(data, "Live pass scanned for " + g.name);
    }
    return { data };
  }
  if (action === "admit") {
    if (!g || !g.rsvp || !g.rsvp.coming || g.version !== input.version)
      issue("This entry changed. Find or scan the guest again.", 409);
    const first = g.status !== 3;
    const adults = integer(input.adults, g.inA, g.rsvp.adults);
    if (!Array.isArray(input.kids) || input.kids.length > g.rsvp.kids.length)
      issue("Check the children selected.");
    const kids = Array.from(
      new Set(input.kids.map((k) => integer(k, 0, g.rsvp.kids.length - 1))),
    );
    if (!adults && !kids.length) issue("Select at least one guest.");
    if (
      !g.inK.every((k) => kids.includes(k)) ||
      (!first && g.inA === adults && g.inK.length === kids.length)
    )
      issue("Only new arrivals can be added.", 409);
    g.inA = adults;
    g.inK = kids;
    g.at = g.at || now;
    g.status = 3;
    g.version++;
    return change(
      {},
      g.name +
        (first ? " family arrived" : " family updated at the gate") +
        " · " +
        kids.length +
        " children, " +
        adults +
        " adults",
    );
  }
  g = list.find((r) => r.code === code);
  if (!g || !device || (input.until && now >= input.until))
    return { data: { locked: true } };
  if (g.device && g.device !== device) {
    if (action === "open")
      return change(
        { locked: true },
        "Letter for " + g.name + " opened on another phone and stayed sealed",
        true,
        "",
        "",
        false,
      );
    issue("This letter is sealed.", 403);
  }
  const current = g.pendingOtp;
  const ch = current?.device === device ? current : null;
  const methods = masked(g);
  for (const channel of Object.keys(methods))
    if (!input.channels?.[channel]) delete methods[channel];
  // Only the requesting browser may resume an unverified address.
  if (ch?.guestEmail && input.channels?.email) methods.email = ch.address;
  if (action === "open") {
    if (g.device) return { data: self() };
    const data = { guest: { name: g.name, methods, device: false, status: 0 } };
    data.guest.emailAssigned = !!g.emailAssigned;
    data.guest.canEnterEmail = !!input.channels?.email && !g.emailAssigned;
    if (ch && methods[ch.channel] && ch.end > now)
      data.pending = progress(ch, now);
    if (current) data.cooldowns = remaining(current, now);
    if (g.openedAt) return { data };
    g.openedAt = now;
    return change(data, "Letter opened for " + g.name);
  }
  if (["send", "dispatch", "delivered", "verify"].includes(action)) {
    if (g.device) issue("Your letter is already open. Please refresh.", 409);
    const target = (c) => ({
      ...progress(c, now),
      id: g.id,
      first: g.name.split(/\s+/)[0],
      destination: c.guestEmail || g[field(c.channel)],
      end: c.end,
      expiresIn: (c.end - c.requestedAt) / 1000,
    });
    if (action === "send") {
      // Lock the recipient into this challenge. Only a fresh request may change it.
      if (
        g.emailAssigned &&
        (input.guestEmail !== undefined || input.channel !== "email")
      )
        issue("Please use the email address on this invitation.", 403);
      let guestEmail;
      if (input.guestEmail !== undefined) {
        if (input.channel !== "email" || !input.channels?.email)
          issue(
            "Email verification is unavailable. Please contact the family.",
            403,
          );
        guestEmail = normalEmail(input.guestEmail);
        if (!guestEmail) issue("Please enter your email address.");
        if (g.recoveryOnly && guestEmail !== g.email)
          issue("Use the email address you verified for this invitation.", 403);
        methods.email = masked({ email: guestEmail }).email;
      } else if (input.resend) {
        guestEmail = ch?.guestEmail;
      } else if (
        (!input.channel || input.channel === "email") &&
        (g.guestManaged || ch?.guestEmail) &&
        !g.recoveryOnly
      ) {
        issue("Please enter your email address.");
      }
      const available = Object.keys(methods);
      const channel =
        input.channel || (available.length === 1 ? available[0] : "");
      if (!available.includes(channel))
        issue(
          "Please choose an available verification method or contact the family.",
        );
      if (input.resend && (ch?.id !== input.resend || ch.channel !== channel))
        issue("Please request a new code.", 403);
      if (
        input.switchFrom &&
        (ch?.id !== input.switchFrom || ch.channel === channel)
      )
        issue("Please choose another available method.", 409);
      const recent = (g.requests || []).filter((t) => now - t < 3600000);
      if (recent.length >= input.hourly)
        issue("Too many codes requested. Please try again later.", 429);
      if ((current?.cooldowns[channel] || 0) > now)
        issue("Please wait before sending another code.", 429);
      limit("send:" + input.bucket, 30, 600);
      const key = input.addressKey(channel, guestEmail || g[field(channel)]);
      // Keep the email promise consistent across the API, Redis and the inbox.
      const ttl = channel === "email" ? 600000 : input.ttl;
      const cooldown = channel === "email" ? 60000 : input.cooldown;
      limit("destination:" + key, 1, cooldown / 1000);
      limit("hour:" + key, input.hourly, 3600);
      g.requests = [...recent, now];
      delete g.challenge;
      delete g.challenges;
      delete g.cooldowns;
      g.channel = channel;
      g.requestedAt = now;
      g.delivery = "pending";
      g.receipt = null;
      delete g.messageId;
      g.pendingOtp = {
        id: input.cid,
        device,
        channel,
        address: methods[channel],
        ...(guestEmail && { guestEmail }),
        requestedAt: now,
        end: now + ttl,
        attempts: 0,
        max: input.max,
        delivery: "pending",
        cooldowns: { ...current?.cooldowns, [channel]: now + cooldown },
      };
      return change(target(g.pendingOtp), "Code requested for " + g.name);
    }
    if (!ch || ch.id !== input.cid || now >= ch.end)
      issue("Your code has expired. Request a new one to continue.", 403);
    if (action === "dispatch") {
      if (
        ch.claimed ||
        ch.delivery !== "pending" ||
        now - ch.requestedAt >= 45000 ||
        !methods[ch.channel]
      )
        issue("Request no longer pending.", 409);
      ch.claimed = true;
      return change(target(ch), "Sending a code for " + g.name);
    }
    if (action === "delivered") {
      if (ch.delivery !== "pending" || now - ch.requestedAt >= 45000)
        issue("Please try again.", 409);
      g.delivery = ch.delivery = input.ok ? "sent" : "failed";
      g.receipt = input.ok ? "accepted" : "failed";
      if (input.ok) {
        if (input.messageId) g.messageId = input.messageId;
        if (input.digest) ch.digest = input.digest;
      } else g.failedAt = now;
      return change(
        progress(ch, now),
        (input.ok ? "Code accepted for " : "Delivery failed for ") + g.name,
        !input.ok,
      );
    }
    if (!methods[ch.channel] || ch.delivery !== "sent")
      issue("Please request a new code.", 403);
    if (ch.attempts >= ch.max)
      issue("Too many attempts. Please request a fresh code.", 429);
    limit("check:" + input.bucket, 60, 600);
    const proof = input.persistent ? input.proof : ch.digest;
    if (!proof)
      issue("Your code has expired. Request a new one to continue.", 403);
    // Compare, debit a failed guess or consume and bind under a single guest row lock.
    if (!matches(proof, input.candidate)) {
      ch.attempts++;
      return change(
        { invalid: true, remaining: ch.max - ch.attempts },
        "Incorrect verification code for " + g.name,
        true,
      );
    }
    if (ch.guestEmail) {
      // PostgreSQL also enforces uniqueness across concurrent guest transactions.
      checkDuplicates(
        list.filter((other) => other.id !== g.id),
        "",
        ch.guestEmail,
      );
      g.email = ch.guestEmail;
      g.guestManaged = true;
    }
    delete g.pendingOtp;
    g.verifiedAt = now;
    g.verifiedVia = ch.channel;
    g.device = device;
    delete g.challenges;
    delete g.challenge;

    g.status = Math.max(g.status, 1);
    return change(
      self(),
      g.name +
        " verified via " +
        (g.verifiedVia === "email" ? "email" : "WhatsApp"),
    );
  }
  if (!g.device)
    issue("Please verify your WhatsApp number or email address first.", 403);
  if (action === "rsvp") {
    if (g.status === 3 || g.version !== input.version)
      issue("This reply is locked or changed. Reopen the letter.", 409);
    if (
      typeof input.coming !== "boolean" ||
      !Array.isArray(input.kids) ||
      input.kids.length > g.allowK
    )
      issue("Check the RSVP.");
    const adults = integer(input.adults, 0, g.allowA);
    const kids = input.kids.map((s, i) => {
      const n = line(s, 48);
      return { n, f: fairyFor(n, i) };
    });
    if (input.coming && !adults && !kids.length)
      issue("Add at least one guest.");
    const firstReply = !g.rsvp;
    g.rsvp = input.coming
      ? { coming: true, adults, kids, notes: line(input.notes, 320, 0) }
      : { coming: false, adults: 0, kids: [], notes: "" };
    g.status = 2;
    g.notification = input.notify ? "queued" : "disabled";
    g.replyType = !input.coming
      ? "declined"
      : firstReply
        ? "confirmed"
        : "updated";
    g.passVersion++;
    g.version++;
    return change(
      self(),
      g.name +
        (input.coming
          ? " RSVP'd · " + kids.length + " children, " + adults + " adults"
          : " can't come"),
      false,
      "RSVP",
    );
  }
  if (action === "wish" && g.rsvp) {
    limit("wish" + g.id, 5, 3600);
    return change(
      {},
      g.name + " made a wish",
      false,
      "Wish",
      line(input.text, 280),
      false,
    );
  }
  issue("This action is unavailable.", 403);
}
export { transition, issue };
