import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { database } from "./database.js";
import { receive } from "./notifications.js";
function same(a, b) {
  const x = Buffer.from(a || ""),
    y = Buffer.from(b || "");
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}
const hash = (value) => createHash("sha256").update(value).digest("hex");
function validMail(headers, body, secret) {
  const id = headers.get("svix-id"),
    time = headers.get("svix-timestamp");
  if (
    !secret?.startsWith("whsec_") ||
    !id ||
    !/^\d+$/.test(time) ||
    Math.abs(Date.now() / 1000 - Number(time)) > 300
  )
    return false;
  const key = Buffer.from(secret.slice(6), "base64");
  if (key.length < 16) return false;
  const signature = createHmac("sha256", key)
    .update(id + "." + time + ".")
    .update(body)
    .digest("base64");
  return (headers.get("svix-signature") || "")
    .split(" ")
    .some((x) => same(x, "v1," + signature));
}
const reply = (s, body = "") =>
  new Response(body, {
    status: s,
    headers: { "cache-control": "no-store", "content-type": "text/plain" },
  });
export async function webhook(
  channel,
  request,
  env = process.env,
  save = (r) => receive(database(env), r),
) {
  const wa = channel === "whatsapp";
  if (wa && request.method === "GET") {
    const p = new URL(request.url).searchParams;
    return p.get("hub.mode") === "subscribe" &&
      p.has("hub.challenge") &&
      same(p.get("hub.verify_token"), env.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN)
      ? reply(200, p.get("hub.challenge"))
      : reply(403);
  }
  if (request.method !== "POST") return reply(405);
  if (Number(request.headers.get("content-length")) > 1048576)
    return reply(413);
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length > 1048576) return reply(413);
  if (wa) {
    if (
      !env.META_APP_SECRET ||
      !same(
        request.headers.get("x-hub-signature-256"),
        "sha256=" +
          createHmac("sha256", env.META_APP_SECRET).update(raw).digest("hex"),
      )
    )
      return reply(403);
  } else if (!validMail(request.headers, raw, env.RESEND_WEBHOOK_SECRET))
    return reply(403);
  let events = [];
  try {
    const data = JSON.parse(raw.toString("utf8"));
    if (wa) {
      if (
        data.object !== "whatsapp_business_account" ||
        !env.META_WHATSAPP_BUSINESS_ACCOUNT_ID ||
        !env.META_WHATSAPP_PHONE_NUMBER_ID
      )
        return reply(400);
      for (const e of data.entry) {
        if (e.id !== env.META_WHATSAPP_BUSINESS_ACCOUNT_ID) continue;
        for (const { field, value } of e.changes) {
          if (
            field !== "messages" ||
            value.metadata?.phone_number_id !==
              env.META_WHATSAPP_PHONE_NUMBER_ID
          )
            continue;
          for (const s of value.statuses || []) {
            if (!["sent", "delivered", "read", "failed"].includes(s.status))
              continue;
            if (typeof s.id !== "string" || !s.id.startsWith("wamid."))
              return reply(400);
            events.push({
              id: hash("wa:" + s.id + ":" + s.status),
              message: "whatsapp:" + s.id,
              status: s.status,
            });
          }
        }
      }
    } else {
      const status = {
        "email.sent": "sent",
        "email.delivered": "delivered",
        "email.delivery_delayed": "delayed",
        "email.failed": "failed",
        "email.bounced": "bounced",
        "email.suppressed": "suppressed",
        "email.complained": "complained",
      }[data.type];
      if (typeof status === "string") {
        if (typeof data.data?.email_id !== "string" || !data.data.email_id)
          return reply(400);
        events.push({
          id: hash("email:" + request.headers.get("svix-id")),
          message: "email:" + data.data.email_id,
          status,
        });
      }
    }
  } catch {
    return reply(400);
  }
  try {
    for (const r of events) await save(r);
    return reply(200, "OK");
  } catch {
    return reply(503);
  }
}
