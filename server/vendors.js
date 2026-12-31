import { createHmac } from "node:crypto";
import { equal, signWith, staffSession, validStaff } from "./staff.js";
import { missingSenderSettings } from "./config.js";
import { vendorError } from "./vendor-state.js";

export function validPlannerKey(env) {
  const key = env.PLANNER_KEY;
  return (
    typeof key === "string" &&
    key.trim() !== "" &&
    [...key].length >= 8 &&
    ![
      env.FAMILY_KEY,
      env.GATE_PIN,
      env.SESSION_SECRET,
      env.BRIDGE_SECRET,
      env.OTP_HASH_SECRET,
      env.RESEND_API_KEY,
    ].includes(key)
  );
}

export function vendorConfig(env) {
  const cutoff = Date.parse(env.VENDOR_CUTOFF || "2026-12-28T12:00:00+01:00");
  const start = Date.parse(
    env.VENDOR_GATE_START || "2026-12-28T00:00:00+01:00",
  );
  const end = Date.parse(env.VENDOR_GATE_END || "2026-12-29T00:00:00+01:00");
  const purge = Date.parse("2027-01-03T23:00:00+01:00");
  if (!(cutoff < end))
    vendorError("VENDOR_CUTOFF must precede VENDOR_GATE_END.", 503);
  if (!(start < end))
    vendorError("VENDOR_GATE_START must precede VENDOR_GATE_END.", 503);
  if (!(end < purge))
    vendorError("VENDOR_GATE_END must precede the scheduled data purge.", 503);
  return {
    cutoff,
    start,
    end,
    purge,
    rules: env.VENDOR_RULES?.trim() || "",
    expected: [
      ...new Set(
        (env.EXPECTED_VENDORS || "")
          .split("|")
          .map((n) => n.trim())
          .filter(Boolean),
      ),
    ],
  };
}
export async function vendorGoogle(cmd, env) {
  const url = env.VENDOR_SCRIPT_URL || env.GOOGLE_SCRIPT_URL;
  if (
    !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) ||
    !(env.BRIDGE_SECRET?.length >= 32)
  )
    vendorError("Vendor storage is not connected.", 503);
  // Sheets sync shares the Apps Script lock. A busy reply means the
  // operation never ran. Keep retries within the browser's 55s deadline.
  const opening = cmd.op === "list" || (cmd.op === "limit" && cmd.scope === "login");
  const deadline = Date.now() + 48000;
  for (let n = 0; ; n++) {
    const r = await fetch(url, {
      method: "POST",
      body: JSON.stringify({
        secret: env.BRIDGE_SECRET,
        cmd: { ...cmd, action: "vendor" },
      }),
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(
        Math.max(1, Math.min(20000, deadline - Date.now())),
      ),
    });
    if (!r.ok) vendorError("Vendor storage unavailable.", 503);
    const body = await r.json();
    if (body.status === 503 && body.busy === true) {
      const delay = n === 0 ? 300 : 1500;
      if (n < (opening ? 2 : 1) && Date.now() + delay < deadline) {
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      vendorError("The vendor register is busy. Please try again shortly.", 503);
    }
    if (body.error) vendorError(body.error, body.status || 503);
    if (!body.data || body.vendorProtocol !== 2)
      vendorError("Update the Apps Script vendor bridge.", 503);
    return body.data;
  }
}
function vendorLinks(c, base, mint) {
  const editId = c.editKey ? c.id + "." + c.editKey : c.id;
  return {
    edit:
      c.editKey === null
        ? null
        : base + "/vendors/manage#" + mint("edit", editId),
    passes: c.people.map((p) => ({
      name: p.first + " " + p.last,
      role: p.role,
      url: base + "/vendors/pass#" + mint("pass", c.id + "." + p.id),
    })),
  };
}
const vendorMint = (sign) => (kind, id) =>
  id + "." + sign("vendor:richard-2026:" + kind + ":" + id);

async function receipt(c, env) {
  if (missingSenderSettings(env).length) return { retry: false };
  // Google reuses vacant rows. Keep the message identical even if row order changes.
  const people = [...c.people].sort((a, b) => a.id.localeCompare(b.id));
  const links = vendorLinks(
    { ...c, people },
    env.APP_BASE_URL.replace(/\/$/, ""),
    vendorMint(signWith(env.SESSION_SECRET)),
  );
  const body = [
    "The Fairy Post · Vendor registration",
    c.name + " — " + c.service,
    "Arrival " + c.arrival + " WAT · Monday 28 December",
    c.staff + " staff · " + c.tables + " tables",
    "Equipment: " + c.equipment,
    "Backup power: " + c.backup,
    "Vehicles: " +
      (c.vehicles.map((v) => v.plate + " " + v.colour).join(", ") || "None"),
    "Keep your management link private: " + links.edit,
    "Forward only the matching pass to each person. Security checks the approved list at entry.",
    ...links.passes.map((p) => p.name + " (" + p.role + ") " + p.url),
  ].join("\n\n");
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": "vendors-" + c.id + "-" + c.mail.id,
      },
      body: JSON.stringify({
        from:
          (env.EMAIL_FROM_NAME || "The Fairy Post") +
          " <" +
          env.EMAIL_FROM_ADDRESS +
          ">",
        to: [c.email],
        subject: "Your vendor registration · The Fairy Post",
        text: body,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return { accepted: !!(await r.json()).id, retry: true };
    const seconds = Number(r.headers.get("retry-after"));
    return {
      retry: [408, 409, 429].includes(r.status) || r.status >= 500,
      delay:
        Number.isFinite(seconds) && seconds > 0
          ? Math.min(seconds, 86400) * 1000
          : 0,
    };
  } catch {
    return { retry: true };
  }
}
async function deliverClaim(result, db, env) {
  const { company, lease } = result;
  if (!lease) return result.delivery || company.delivery;
  const outcome = await receipt(company, env);
  try {
    const saved = await db({
      op: "delivery",
      id: company.id,
      lease,
      ...outcome,
    });
    return saved.delivery || "Details changed — refresh the register";
  } catch {
    // The durable lease expires. Recovery will use the same provider key.
    return "Email pending — check the register";
  }
}
export async function retryVendorEmails(env, store = vendorGoogle) {
  const config = vendorConfig(env);
  if (
    Date.now() >= config.purge ||
    !(env.SESSION_SECRET?.length >= 32) ||
    !env.VENDOR_RULES?.trim() ||
    missingSenderSettings(env).length
  )
    return;
  const db = (cmd) =>
    store({ ...cmd, cutoff: config.cutoff, purge: config.purge }, env);
  const until = Date.now() + 25000;
  for (let i = 0; i < 5 && Date.now() < until; i++) {
    const claim = await db({ op: "claimMail" });
    if (!claim.id) break;
    await deliverClaim(claim, db, env);
  }
}
export function makeVendors(env, store = vendorGoogle, local = false) {
  const config = vendorConfig(env);
  const secret = env.SESSION_SECRET;
  const driverInstructions =
    env.VENDOR_DRIVER_INSTRUCTIONS?.trim() ||
    "Drop off only. Wait where security directs you.";
  const withInstructions = (card) =>
    card.role === "Driver" ? { ...card, driverInstructions } : card;
  const sign = signWith(secret);
  const mint = vendorMint(sign);
  function parse(kind, key) {
    const bits = String(key || "").split(".");
    const id = bits.slice(0, -1).join(".");
    if (
      !/^[a-f0-9]{32}(\.[a-f0-9]{32})?$/.test(id) ||
      !equal(key, mint(kind, id))
    )
      vendorError("Call the planner", 404);
    return id.split(".");
  }
  const db = (cmd) =>
    store({ ...cmd, cutoff: config.cutoff, purge: config.purge }, env);
  return async (request) => {
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    const send = (data, status = 200) =>
      Response.json(data, { headers, status });
    try {
      if (request.method !== "POST") vendorError("POST required.", 405);
      if (
        !/^application\/json\b/.test(request.headers.get("content-type") || "")
      )
        vendorError("JSON required.", 415);
      if (
        ![null, "same-origin"].includes(request.headers.get("sec-fetch-site"))
      )
        vendorError("Open this form on The Fairy Post.", 403);
      if (!(secret?.length >= 32)) vendorError("Vendor setup incomplete.", 503);
      const base = local
        ? new URL(request.url).origin
        : (env.APP_BASE_URL || "").replace(/\/$/, "");
      if (!local && !/^https:\/\/[a-zA-Z0-9.-]+$/.test(base))
        vendorError("Check APP_BASE_URL.", 503);
      if (
        request.headers.has("origin") &&
        !local &&
        request.headers.get("origin") !== base
      )
        vendorError("Use the event website.", 403);
      const raw = await request.text();
      if (raw.length > 1350000)
        vendorError("Please reduce the upload size.", 413);
      let b;
      try {
        b = JSON.parse(raw);
      } catch {
        vendorError("Invalid request.");
      }
      if (!b || typeof b.op !== "string") vendorError("Invalid request.");
      const { op } = b,
        now = Date.now(),
        plannerKey = env.PLANNER_KEY;
      const cookies = Object.fromEntries(
        (request.headers.get("cookie") || "")
          .split(/;\s*/)
          .map((s) => s.split("=")),
      );
      const configured = validPlannerKey(env);
      const planner =
        configured && validStaff(env, "planner", cookies.fp_planner);
      const cookie = (v, ttl) =>
        headers.set(
          "Set-Cookie",
          "fp_planner=" +
            v +
            "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
            ttl +
            (local ? "" : "; Secure"),
        );
      const throttle = (scope, max, seconds) =>
        db({
          op: "limit",
          scope,
          bucket: sign(
            "vendors:" +
              scope +
              ":" +
              (request.headers.get("x-vercel-forwarded-for") || "local"),
          ),
          max,
          seconds,
        });
      if (op === "config")
        return send({
          ...(b.plannerSession === true && { plannerSignedIn: !!planner }),
          closed: now >= config.cutoff,
          cutoff: config.cutoff,
          rules: config.rules,
          local,
        });
      if (op === "logout") {
        cookie("", 0);
        return send({});
      }
      if (op === "login") {
        if (!configured) vendorError("Set a separate planner key.", 503);
        await throttle("login", 10, 300);
        if (!equal(b.key, plannerKey))
          vendorError("Incorrect planner key.", 401);
        const exp = now + 8 * 3600000;
        cookie(staffSession(env, "planner", exp), 28800);
        return send({});
      }
      if (["find", "scan", "in", "out"].includes(op)) {
        if (!validStaff(env, "gate", cookies.fp_gate))
          vendorError("Please sign in at the gate.", 401);
        if (!local && (now < config.start || now >= config.end))
          vendorError("Vendor access is available on event day.", 403);
        let { id, person } = b;
        if (op === "scan" && Object.hasOwn(b, "qr")) {
          if (typeof b.qr !== "string" || !b.qr.startsWith("VD1."))
            vendorError("Call the planner", 404);
          [id, person] = parse("scan", b.qr.slice(4));
        }
        return send(
          withInstructions(
            await db({
              op,
              id,
              person,
              visit: b.visit,
              band: b.band,
              query: b.query,
            }),
          ),
        );
      }
      if (op === "pass") {
        const [id, person] = parse("pass", b.token);
        const card = await db({ op, id, person });
        return send({
          ...withInstructions(card),
          qr: "VD1." + mint("scan", id + "." + person),
        });
      }
      if (
        ["list", "approve", "resend", "rotate", "revoke", "reentry"].includes(
          op,
        ) ||
        b.admin === true
      ) {
        if (!planner) vendorError("Sign in as the planner.", 401);
      }
      if (op === "list")
        return send({
          ...(await db({ op })),
          expected: config.expected,
          cutoff: config.cutoff,
        });
      if (op === "approve") {
        if (b.match && !config.expected.includes(b.match))
          vendorError("Check the expected vendor.");
        return send(
          await db({
            op,
            id: b.id,
            version: b.version,
            allow: b.allow === true,
            match: b.match || "",
          }),
        );
      }
      const admin = b.admin === true && planner;
      const links = (c) => vendorLinks(c, base, mint);
      if (["rotate", "revoke", "reentry"].includes(op)) {
        return send(
          await db({
            op,
            admin: true,
            id: b.id,
            version: b.version,
            person: b.person,
            reason: b.reason,
          }),
        );
      }
      if (op === "resend") {
        if (local)
          return send({ delivery: "Local test only — use private links" });
        if (typeof b.request !== "string" || !/^[a-f0-9]{32}$/.test(b.request))
          vendorError("Refresh before emailing links.");
        const claim = await db({
          op,
          admin: true,
          id: b.id,
          version: b.version,
          request: sign("resend:" + b.request),
        });
        return send({ delivery: await deliverClaim(claim, db, env) });
      }
      if (op === "read") {
        const [id, editKey] = admin ? [b.id] : parse("edit", b.token);
        const data = await db({ op, id, admin, editKey });
        const l = links(data.company);
        const {
          request,
          fingerprint,
          mail,
          editKey: rotation,
          ...details
        } = data.company;
        if (!admin) {
          const { reason, match, approvalId, ...company } = details;
          company.people = company.people.map(({ reentries, ...p }) => p);
          return send({ company, closed: data.closed, links: l });
        }
        return send({ company: details, closed: data.closed, links: l });
      }
      if (op !== "save") vendorError("Unknown request.");
      if (!config.rules)
        vendorError("The planner must publish event rules first.", 503);
      if (typeof b.request !== "string" || !/^[a-f0-9]{32}$/.test(b.request))
        vendorError("Reload the page and try again.");
      const update = admin ? !!b.id : !!b.token;
      const [id, editKey] = update
        ? admin
          ? [b.id]
          : parse("edit", b.token)
        : [
            createHmac("sha256", secret)
              .update("vendor-request:" + b.request)
              .digest("hex")
              .slice(0, 32),
          ];
      if (!admin) await throttle("save", 30, 300);
      const saved = await db({
        op,
        id,
        admin,
        update,
        editKey,
        emailEnabled: !local,
        fingerprint: sign(
          "vendor-data:" + JSON.stringify([admin, update, b.data]),
        ),
        request: sign("submission:" + b.request),
        version: b.version,
        data: b.data,
      });
      const c = saved.company;
      const delivery = await deliverClaim(saved, db, env);
      if (!admin && saved.changedContact)
        return send({ changedContact: true, delivery });
      return send({
        name: c.name,
        links: links(c),
        delivery,
        approved: !!c.approved,
      });
    } catch (e) {
      const known = e.status >= 400 && e.status < 600;
      return send(
        {
          error: known
            ? e.message
            : "Cannot reach the vendor list. Please retry.",
        },
        known ? e.status : 503,
      );
    }
  };
}
