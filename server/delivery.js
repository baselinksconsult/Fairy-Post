import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { verificationEmail } from "./email.js";
export const enabled = (env, k) =>
  String(env[k] ?? "true").toLowerCase() === "true";
export function channels(env, simulate = false) {
  return {
    whatsapp:
      enabled(env, "WHATSAPP_VERIFICATION_ENABLED") &&
      (simulate ||
        !!(
          env.META_WHATSAPP_ACCESS_TOKEN &&
          /^\d+$/.test(env.META_WHATSAPP_PHONE_NUMBER_ID) &&
          /^\d+$/.test(env.META_WHATSAPP_BUSINESS_ACCOUNT_ID) &&
          /^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION) &&
          /^[a-z0-9_]+$/.test(env.META_WHATSAPP_AUTH_TEMPLATE || "") &&
          /^[a-z]{2,3}(_[A-Z]{2})?$/.test(
            env.META_WHATSAPP_TEMPLATE_LANGUAGE || "",
          )
        )),
    email:
      enabled(env, "EMAIL_VERIFICATION_ENABLED") &&
      (simulate ||
        !!(
          env.RESEND_API_KEY &&
          /^[^\s<>@]+@[^\s<>@]+$/.test(env.EMAIL_FROM_ADDRESS || "") &&
          /^https:\/\/[a-z0-9.-]+\/?$/i.test(env.APP_BASE_URL || "")
        )),
  };
}
export function metaPayload(t, otp, env) {
  const parameter = { type: "text", text: otp };
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: t.destination.slice(1),
    type: "template",
    template: {
      name: env.META_WHATSAPP_AUTH_TEMPLATE,
      language: { code: env.META_WHATSAPP_TEMPLATE_LANGUAGE },
      components: [
        { type: "body", parameters: [parameter] },
        {
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [parameter],
        },
      ],
    },
  };
}
// Retry email with a stable idempotency key. For WhatsApp only retry explicit
// throttling rejections. Ambiguous sends could already have reached the guest.
async function post(url, token, body, key, pace, tries = 2) {
  if (!token) throw Error("Missing credentials");
  for (let i = 0; i < tries; i++) {
    if (pace) await pace();
    let res, data;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          ...(key ? { "Idempotency-Key": key } : {}),
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      data = await res.json();
    } catch {}
    if (res?.ok && data && !data.error) return data;
    const limited =
      res?.status === 429 ||
      (!key && [4, 80007, 130429, 131056].includes(data?.error?.code));
    const retryAfter = Number(res?.headers?.get("Retry-After")) || 0;
    const temporary =
      limited || !!(key && (!res || res.status >= 500 || res.ok));
    if (!temporary || i + 1 === tries || retryAfter > 4)
      throw Object.assign(Error("Delivery unavailable"), {
        temporary,
        retryAfter,
      });
    await delay(Math.max(1000 * retryAfter, 650 * 2 ** i + randomInt(250)));
  }
}
export async function sendEmail(env, address, mail, key, pace, tries) {
  const response = await post(
    "https://api.resend.com/emails",
    env.RESEND_API_KEY,
    {
      from:
        (env.EMAIL_FROM_NAME || "The Fairy Post") +
        " <" +
        env.EMAIL_FROM_ADDRESS +
        ">",
      to: [address],
      ...mail,
    },
    key,
    pace,
    tries,
  );
  if (
    typeof response.id !== "string" ||
    !response.id ||
    response.id.length > 256
  )
    throw Error("Invalid mail response");
  return response.id;
}
export const providers = {
  async whatsapp(t, otp, env, seconds, pace) {
    const reply = await post(
      "https://graph.facebook.com/" +
        env.META_GRAPH_API_VERSION +
        "/" +
        env.META_WHATSAPP_PHONE_NUMBER_ID +
        "/messages",
      env.META_WHATSAPP_ACCESS_TOKEN,
      metaPayload(t, otp, env),
      null,
      pace,
    );
    const m = reply.messages?.[0];
    if (
      reply.messaging_product !== "whatsapp" ||
      !/^wamid\.[^\s]{1,500}$/.test(m?.id || "") ||
      (m.message_status &&
        !["accepted", "held_for_quality_assessment"].includes(m.message_status))
    )
      throw Error("Invalid messaging response");
    return m.id;
  },
  email(t, otp, env, seconds, pace) {
    return sendEmail(
      env,
      t.destination,
      verificationEmail(t.first, otp, env.APP_BASE_URL, seconds),
      "verify/" + t.cid,
      pace,
    );
  },
};
