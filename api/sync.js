import { waitUntil } from "@vercel/functions";
import { drain, reconcile } from "../server/notifications.js";
import { resumePending } from "../server/dispatch.js";
import { timingSafeEqual } from "node:crypto";
import { database } from "../server/database.js";
import { retryVendorEmails } from "../server/vendors.js";
// Called from the private Apps Script trigger. No guest browser uses this endpoint.
export async function sync(request, env = process.env, pool = null) {
  const reply = (data, status = 200) =>
    Response.json(data, {
      status,
      headers: { "Cache-Control": "private,no-store" },
    });
  const want = Buffer.from("Bearer " + env.BRIDGE_SECRET),
    got = Buffer.from(request.headers.get("Authorization") || "");
  if (
    request.method !== "POST" ||
    !(env.BRIDGE_SECRET?.length >= 32) ||
    want.length !== got.length ||
    !timingSafeEqual(want, got)
  )
    return reply({}, 403);
  try {
    const { ack } = await request.json();
    const db = pool || database(env);
    if (!pool && !ack) {
      waitUntil(
        Promise.allSettled([
          resumePending(env, db),
          reconcile(db),
          drain(env, db),
          retryVendorEmails(env),
        ]),
      );
    }
    if (ack) {
      if (
        !Array.isArray(ack) ||
        ack.length > 100 ||
        !ack.every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))
      )
        return reply({}, 400);
      await db.query(
        "UPDATE fp_event SET synced=true,snapshot=NULL WHERE record=ANY($1::text[])",
        [ack],
      );
      await db.query("DELETE FROM fp_limit WHERE expires<$1", [Date.now()]);
      return reply({ ok: true });
    }
    const { rows } = await db.query(
      "SELECT record,event,snapshot FROM fp_event WHERE NOT synced ORDER BY seq LIMIT 100",
    );
    return reply({ rows });
  } catch {
    return reply({}, 503);
  }
}
export default { fetch: (request) => sync(request) };
