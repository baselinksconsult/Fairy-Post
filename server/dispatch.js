import { setTimeout as delay } from "node:timers/promises";
import { reserveDelivery, database, postgres } from "./database.js";
import { channels, providers } from "./delivery.js";
import { makeCode, digest, redis, proofKey } from "./otp.js";
export function rate(env, channel) {
  const email = channel === "email",
    n = Number(email ? env.RESEND_RPS : env.META_RPS);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : email ? 8 : 10;
}
export async function deliver(
  base,
  cid,
  channel,
  env,
  store = postgres,
  provider = providers,
) {
  const live = store === postgres;
  const db = (cmd) => store({ ...base, cid, ...cmd }, env);
  const t = await db({ action: "dispatch" });
  if (!t.destination) return t;
  const otp = makeCode();
  const proof = digest(env, base.code, cid, otp);
  const seconds = Math.ceil((t.end - Date.now()) / 1000);
  const pace = live
    ? async () => {
        const wait = await reserveDelivery(
          database(env),
          channel,
          rate(env, channel),
        );
        if (wait > 0) await delay(wait);
        const active = await db({ action: "open" });
        if (
          active.pending?.cid !== cid ||
          active.pending.state !== "pending" ||
          Date.now() >= t.end
        )
          throw Error("Cancelled");
      }
    : undefined;
  let messageId,
    ok = false;
  try {
    if (
      live &&
      (await redis(
        env,
        "SET",
        proofKey(cid),
        proof,
        "PX",
        Math.max(1, t.end - Date.now()),
        "NX",
      )) !== "OK"
    )
      throw Error("Unable to store proof");
    if (!live && provider.terminal) await provider.terminal(t, otp);
    else messageId = await provider[channel](t, otp, env, seconds, pace);
    ok = true;
  } catch {}
  const result = {
    action: "delivered",
    ok,
    messageId: ok && typeof messageId === "string" ? messageId : null,
    digest: ok && !live ? proof : undefined,
  };
  // Retry a database write only. Never replay an ambiguous WhatsApp send.
  for (let i = 0; ; i++) {
    try {
      return await db(result);
    } catch (e) {
      if (e.status || i >= 2) throw e;
      await delay(200 * 2 ** i);
    }
  }
}
// A second worker can pick up a send interrupted before its unique claim.
export async function resumePending(env, pool) {
  const { rows } = await pool.query(
    "SELECT body FROM fp_guest WHERE body->'pendingOtp'->>'delivery'='pending' AND body->'pendingOtp'->>'claimed' IS NULL AND (body->'pendingOtp'->>'requestedAt')::bigint BETWEEN $1 AND $2 LIMIT 6",
    [Date.now() - 40000, Date.now() - 3000],
  );
  await Promise.allSettled(
    rows.map(({ body: g }) =>
      deliver(
        {
          device: g.pendingOtp.device,
          code: g.code,
          channels: channels(env),
          until: Date.parse(env.INVITE_EXPIRES_AT),
        },
        g.pendingOtp.id,
        g.pendingOtp.channel,
        env,
      ),
    ),
  );
}
