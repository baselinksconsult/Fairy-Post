import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { postgres, database } from "./database.js";
import { providers, channels, enabled } from "./delivery.js";
import { deliver } from "./dispatch.js";
import { throttle, redis, proofKey, digest } from "./otp.js";
import { drain } from "./notifications.js";
import { issue } from "./state.js";
import { eventSettings } from "./event.js";
const random = () => randomBytes(18).toString("hex");
const equal = (left, right) => {
  const a = Buffer.from(String(left)),
    b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
};
export async function google(cmd, env) {
  if (
    !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(
      env.GOOGLE_SCRIPT_URL,
    ) ||
    !(env.BRIDGE_SECRET?.length >= 32)
  )
    issue("The guest list is temporarily unavailable.", 503);
  const res = await fetch(env.GOOGLE_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: env.BRIDGE_SECRET, cmd }),
    signal: AbortSignal.timeout(24000),
  });
  if (!res.ok) issue("Cannot reach the guest list.", 503);
  const body = await res.json();
  if (body.error)
    issue(
      body.status >= 500
        ? "The guest list is temporarily unavailable."
        : body.error,
      body.status,
    );
  return body.data;
}
function setting(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0
    ? Math.max(min, Math.min(n, max))
    : fallback;
}
export function makeHandler(
  env,
  store = postgres,
  provider = providers,
  local = false,
  defer = null,
) {
  const { invitation, directions, messages } = eventSettings(env);
  const ttl = 1000 * setting(env.OTP_EXPIRY_SECONDS, 600, 1, 600);
  const cooldown =
    1000 * setting(env.OTP_RESEND_COOLDOWN_SECONDS, 60, 60, 3600);
  const max = setting(env.OTP_MAX_ATTEMPTS, 5, 1, 5);
  const until = env.INVITE_EXPIRES_AT
    ? Date.parse(env.INVITE_EXPIRES_AT)
    : null;
  const sign = (value) =>
    createHmac("sha256", env.SESSION_SECRET)
      .update(value)
      .digest("base64url")
      .slice(0, 28);
  const db = (cmd) => store(cmd, env);
  return async (request) => {
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    const result = (data, status = 200) =>
      Response.json(data, { headers, status });
    try {
      if (request.method !== "POST") issue("POST required.", 405);
      if (
        request.headers.get("sec-fetch-site") &&
        request.headers.get("sec-fetch-site") !== "same-origin"
      )
        issue("Use this website to continue.", 403);
      if (
        !/^application\/json(\s*;|$)/i.test(
          request.headers.get("content-type") || "",
        )
      )
        issue("JSON required.", 415);
      if (!(
        env.SESSION_SECRET?.length >= 32 &&
        env.FAMILY_KEY?.length >= 12 &&
        /^\d{6}$/.test(env.GATE_PIN)
      ))
        issue(
          "Letters are temporarily unavailable. Please contact the family.",
          503,
        );
      if (Number.isNaN(until))
        issue("Letters are temporarily unavailable.", 503);
      if (
        store === postgres &&
        !(
          env.DATABASE_URL &&
          env.UPSTASH_REDIS_REST_URL &&
          env.UPSTASH_REDIS_REST_TOKEN &&
          env.OTP_HASH_SECRET?.length >= 32 &&
          env.OTP_HASH_SECRET !== env.SESSION_SECRET &&
          env.BRIDGE_SECRET?.length >= 32 &&
          env.GOOGLE_SCRIPT_URL &&
          env.VENUE_ADDRESS?.trim() &&
          /^https:\/\/[^\s]+$/i.test(env.VENUE_MAP || "") &&
          until
        )
      )
        issue(
          "Letters are temporarily unavailable. Please contact the family.",
          503,
        );
      const raw = await request.text();
      if (raw.length > 8192) issue("Request is too large.", 413);
      let b;
      try {
        b = JSON.parse(raw);
      } catch {
        issue("Invalid request.");
      }
      if (!b || typeof b !== "object") issue("Invalid request.");
      const operation = new URL(request.url).pathname.split("/").pop();
      const alias = [
        "send-otp",
        "verify-otp",
        "resend-otp",
        "switch-channel",
      ].includes(operation);
      if (alias) {
        const verify = operation === "verify-otp";
        if (
          (verify ||
            operation === "resend-otp" ||
            operation === "switch-channel") &&
          !/^[a-f0-9]{36}$/.test(b.challengeId || "")
        )
          issue("Please request a new code.", 400);
        if (!verify && !["whatsapp", "email"].includes(b.channel))
          issue("Choose a verification method.");
        b = {
          ...b,
          action: verify ? "verify" : "send",
          code: b.invitationToken,
          cid: b.challengeId,
          otp: b.code,
          resend: operation === "resend-otp" ? b.challengeId : undefined,
          switchFrom:
            operation === "switch-channel" ? b.challengeId : undefined,
        };
      }
      const { action, role, code, id, version, kids, adults, text } = b;
      const cookies = Object.fromEntries(
        (request.headers.get("cookie") || "")
          .split(/;\s*/)
          .map((s) => s.split("=")),
      );
      const setCookie = (name, value, seconds) =>
        headers.append(
          "Set-Cookie",
          "fp_" +
            name +
            "=" +
            value +
            "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" +
            seconds +
            (local ? "" : "; Secure"),
        );
      const staff = role === "family" || role === "gate";
      const staffKey = role === "family" ? env.FAMILY_KEY : env.GATE_PIN;
      const staffSig = (role, exp) =>
        sign(
          "staff:" +
            role +
            ":" +
            exp +
            ":" +
            (role === "family" ? env.FAMILY_KEY : env.GATE_PIN),
        );
      if (staff && action === "logout") {
        setCookie(role, "", 0);
        return result({});
      }
      if (staff && action === "login") {
        const ip =
          request.headers.get("x-vercel-forwarded-for") ||
          request.headers.get("x-forwarded-for")?.split(",")[0] ||
          "local";
        await db({ action, role, bucket: sign("login:" + role + ":" + ip) });
        if (typeof b.key !== "string" || !equal(b.key, staffKey))
          issue("Incorrect key or PIN.", 401);
        const exp = Date.now() + 8 * 3600000;
        setCookie(role, exp + "." + staffSig(role, exp), 28800);
        return result({});
      }
      const requireRole = (r) => {
        const [expires, sig] = (cookies["fp_" + r] || "").split(".");
        if (!(Number(expires) > Date.now() && equal(sig, staffSig(r, expires))))
          issue("Please sign in again.", 401);
      };
      if (["family", "create", "contact", "reset", "note"].includes(action)) {
        requireRole("family");
        if (action === "family")
          return result({ ...(await db({ action })), invitation, messages });
        if (action === "contact")
          return result(
            await db({
              action,
              id,
              version,
              phone: b.phone,
              email: b.email,
              replacement: random(),
            }),
          );
        if (action === "create")
          return result(
            await db({
              action,
              id: random(),
              code: random(),
              name: b.name,
              phone: b.phone,
              email: b.email,
              allowA: b.allowA,
              allowK: b.allowK,
            }),
          );
        return result(
          await db({
            action,
            id: action === "reset" ? id : undefined,
            text,
            replacement: action === "reset" ? random() : undefined,
          }),
        );
      }
      if (["gate", "find", "scan", "admit"].includes(action)) {
        requireRole("gate");
        if (action === "scan") {
          const m =
            /^(FP2\.([0-9a-f]{36})\.(\d{1,10})\.(\d{1,12}))\.([\w-]{28})$/.exec(
              String(text).trim(),
            );
          if (!m || !equal(m[5], sign(m[1])))
            return result({
              kind: "bad",
              why: "This is not a valid Fairy Pass.",
            });
          const age = Date.now() - Number(m[4]) * 20000;
          return result(
            await db({
              action,
              id: m[2],
              version: Number(m[3]),
              slot: Number(m[4]),
              expired:
                age < 0 || age >= 20000 || !!(until && Date.now() >= until),
            }),
          );
        }
        return result(
          await db({ action, id, version, kids, adults, query: b.query }),
        );
      }
      if (
        alias &&
        (typeof code !== "string" ||
          !/^[a-f0-9]{36}$/.test(code) ||
          (until && Date.now() >= until))
      )
        issue("This letter is sealed.", 403);
      if (
        typeof code !== "string" ||
        !/^[a-f0-9]{36}$/.test(code) ||
        (until && Date.now() >= until)
      )
        return result({ locked: true });
      let browser = cookies.fp_browser;
      if (!/^[a-f0-9]{36}$/.test(browser)) {
        browser = random();
        setCookie("browser", browser, 60 * 60 * 24 * 180);
      }
      const device = sign("device:" + code + ":" + browser);
      // A reset or RSVP change increments the stored version, invalidating prior passes at the gate.
      if (action === "pass") {
        const m = /^([a-f0-9]{36})\.(\d+)\.(\d+)\.([\w-]{28})$/.exec(
          b.ticket || "",
        );
        if (
          !m ||
          Number(m[3]) <= Date.now() ||
          !equal(m[4], sign(["renew", device, m[1], m[2], m[3]].join(":")))
        )
          issue("Refresh your letter.", 401);
        const time = Date.now(),
          slot = Math.floor(time / 20000);
        const payload = "FP2." + m[1] + "." + m[2] + "." + slot;
        return result({
          qr: payload + "." + sign(payload),
          remaining: 20000 - (time % 20000),
        });
      }
      const base = {
        device,
        code,
        until,
        channels: channels(env, provider !== providers),
      };
      let data;
      const bucket = sign(
        "ip:" +
          (
            request.headers.get("x-vercel-forwarded-for") ||
            request.headers.get("x-forwarded-for") ||
            "local"
          )
            .split(",")[0]
            .trim(),
      );
      if (action === "send") {
        if (
          ["email", "phone", "destination", "to", "whatsapp"].some((k) =>
            Object.hasOwn(b, k),
          )
        )
          issue("Use the contact registered by the family.", 403);
        if (store === postgres) await throttle(env, bucket, "send");
        const cid = random();
        const target = await db({
          ...base,
          action,
          channel: b.channel,
          resend: b.resend,
          switchFrom: b.switchFrom,
          addressKey: (channel, value) =>
            sign("otp-destination:" + channel + ":" + value),
          cid,
          bucket,
          ttl,
          cooldown,
          max,
          hourly: setting(env.OTP_MAX_REQUESTS_PER_HOUR, 5, 1, 5),
        });
        if (target.locked) return result({ locked: true }, alias ? 403 : 200);
        const job = deliver(base, cid, target.channel, env, store, provider);
        const details = {
          success: true,
          challengeId: cid,
          maskedDestination: target.address,
          expiresIn: ttl / 1000,
          resendAfter: cooldown / 1000,
        };
        if (defer) {
          defer(job.catch(() => {}));
          return result(
            {
              ...details,
              cid,
              address: target.address,
              state: "pending",
              channel: target.channel,
              cooldowns: target.cooldowns,
            },
            202,
          );
        }
        return result({ ...details, ...(await job) });
      } else if (action === "verify") {
        if (typeof b.otp !== "string" || !/^\d{4}$/.test(b.otp))
          issue("Enter four digits.");
        const cid = b.cid;
        if (typeof cid !== "string" || !/^[a-f0-9]{36}$/.test(cid))
          issue("Please request a new code.", 403);
        const persistent = store === postgres;
        if (persistent) await throttle(env, bucket, "verify");
        const proof = persistent
          ? await redis(env, "GET", proofKey(cid))
          : null;
        data = await db({
          ...base,
          action,
          cid,
          bucket,
          proof,
          persistent,
          candidate: digest(env, code, cid, b.otp),
        });
        if (data.guest?.device) {
          data.success = true;
          if (persistent) {
            const cleanup = redis(env, "DEL", proofKey(cid)).catch(() => {});
            if (defer) defer(cleanup);
            else await cleanup;
          }
        } else if (alias)
          return result({ ...data, success: false }, data.invalid ? 422 : 403);
      } else if (["rsvp", "open", "wish"].includes(action)) {
        data = await db({
          ...base,
          action,
          version,
          adults,
          kids,
          notify:
            action === "rsvp" &&
            enabled(env, "ORGANISER_NOTIFICATIONS_ENABLED"),
          coming: b.coming,
          notes: b.notes,
          text,
        });
      } else issue("Unknown action.");
      if (
        action === "rsvp" &&
        data.guest &&
        store === postgres &&
        defer &&
        enabled(env, "ORGANISER_NOTIFICATIONS_ENABLED")
      )
        defer(drain(env, database(env)).catch(() => {}));
      const g = data.guest;
      if (g) data.invitation = invitation;
      if (g?.device && g.rsvp?.coming) {
        const expires = Date.now() + 180000;
        const sig = sign(
          ["renew", device, g.id, g.passVersion, expires].join(":"),
        );
        data.ticket = [g.id, g.passVersion, expires, sig].join(".");
        data.directions = directions;
        data.venue = env.VENUE_ADDRESS || "";
        data.map = /^https:\/\//i.test(env.VENUE_MAP || "")
          ? env.VENUE_MAP
          : "";
      }
      return result(data);
    } catch (e) {
      return result(
        {
          error: e.status
            ? e.message
            : "Connection unavailable. Please try again.",
        },
        e.status || 503,
      );
    }
  };
}
