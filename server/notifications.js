import { randomUUID } from "node:crypto";
import { transaction, snapshot, reserveDelivery } from "./database.js";
import { sendEmail, enabled } from "./delivery.js";
import { notificationEmail } from "./email.js";
import { setTimeout as delay } from "node:timers/promises";
import { rate } from "./dispatch.js";
async function changeStatus(c, id, change) {
  const g = (
    await c.query("SELECT body FROM fp_guest WHERE id=$1 FOR UPDATE", [id])
  ).rows[0]?.body;
  if (!g) return;
  const t = change(g);
  if (!t) return;
  await c.query("UPDATE fp_guest SET body=$2 WHERE id=$1", [id, g]);
  await c.query(
    "INSERT INTO fp_event(record,event,snapshot) VALUES($1,$2,$3)",
    [
      randomUUID(),
      {
        at: Date.now(),
        t: t + " · " + g.name,
        n: g.name,
        no: g.no,
        kind: "Status",
      },
      snapshot(g),
    ],
  );
}
// Lease one committed RSVP at a time. Never hold the row or pool client while sending.
export async function drain(env, pool, count = 100) {
  if (
    !enabled(env, "ORGANISER_NOTIFICATIONS_ENABLED") ||
    !env.RESEND_API_KEY ||
    !env.EMAIL_FROM_ADDRESS ||
    !env.APP_BASE_URL ||
    !/^\S+@\S+\.\S+$/.test(env.ORGANISER_EMAIL || "")
  )
    return;
  // One active mailbox worker per database. A crashed function loses this lease automatically.
  const deadline = Date.now() + 30000,
    lease = deadline + 12000;
  const lock = await pool.query(
    "INSERT INTO fp_limit AS l VALUES('notice-worker',0,$1) ON CONFLICT(bucket) DO UPDATE SET expires=$1 WHERE l.expires<=$2 RETURNING bucket",
    [lease, Date.now()],
  );
  if (!lock.rows.length) return;
  try {
    for (let i = 0; i < count && Date.now() < deadline; i++) {
      const now = Date.now();
      const job = (
        await pool.query(
          `UPDATE fp_notice SET due=$1+60000::bigint,tries=tries+1 WHERE id=(
   SELECT id FROM fp_notice WHERE state='queued' AND due<=$1 AND NOT EXISTS(
    SELECT 1 FROM fp_guest WHERE body->>'channel'='email' AND body->>'delivery'='pending' AND (body->>'requestedAt')::bigint>$1-45000::bigint
   ) ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
          [now],
        )
      ).rows[0];
      if (!job) {
        const pending = await pool.query(
          "SELECT id FROM fp_notice WHERE state='queued' AND due<=$1 LIMIT 1",
          [now],
        );
        if (!pending.rows.length) return;
        await delay(500);
        i--;
        continue;
      }
      let id = null,
        state = "failed";
      if (now - Number(job.created) < 23 * 3600000) {
        try {
          const pace = async () => {
            const wait = await reserveDelivery(
              pool,
              "email",
              rate(env, "email"),
              true,
            );
            if (wait) await delay(wait);
          };
          id = await sendEmail(
            env,
            env.ORGANISER_EMAIL,
            notificationEmail(job.payload, env.APP_BASE_URL),
            "rsvp/" + job.id,
            pace,
            1,
          );
          state = "accepted";
        } catch (e) {
          if (e.busy || ((e.temporary ?? true) && job.tries < 8)) {
            const next =
              Date.now() +
              1000 *
                Math.max(
                  e.retryAfter || 0,
                  e.busy ? 3 : Math.min(3600, 2 ** job.tries),
                );
            await pool.query(
              "UPDATE fp_notice SET due=$2,tries=tries-$3 WHERE id=$1 AND state='queued'",
              [job.id, next, e.busy ? 1 : 0],
            );
            return;
          }
        }
      }
      await transaction(pool, async (c) => {
        const updated = await c.query(
          "UPDATE fp_notice SET state=$2 WHERE id=$1 AND state='queued' RETURNING id",
          [job.id, state],
        );
        if (!updated.rows.length) return;
        if (id)
          await c.query(
            "INSERT INTO fp_message(id,guest,notice) VALUES($1,$2,$3)",
            ["email:" + id, job.guest, job.id],
          );
        await changeStatus(c, job.guest, (g) => {
          if (g.notificationId !== job.id) return;
          g.notification = state;
          return "Organiser notification " + state;
        });
      });
    }
  } finally {
    await pool.query(
      "DELETE FROM fp_limit WHERE bucket='notice-worker' AND expires=$1",
      [lease],
    );
  }
}
const priority = {
  accepted: 0,
  sent: 1,
  delayed: 2,
  delivered: 3,
  read: 4,
  failed: 5,
  bounced: 6,
  complained: 7,
  suppressed: 8,
};
export async function receive(pool, r) {
  await pool.query(
    "INSERT INTO fp_receipt(id,message,status,created) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    [r.id, r.message, r.status, Date.now()],
  );
  await applyReceipt(pool, r.id);
}
async function applyReceipt(pool, id) {
  await transaction(pool, async (c) => {
    const r = (
      await c.query(
        "SELECT * FROM fp_receipt WHERE id=$1 AND NOT applied FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!r) return;
    const m = (
      await c.query("SELECT * FROM fp_message WHERE id=$1 FOR UPDATE", [
        r.message,
      ])
    ).rows[0];
    if (!m) return; // Callback arrived before the sender committed. The sync worker retries.
    await c.query("UPDATE fp_receipt SET applied=true WHERE id=$1", [id]);
    if (priority[r.status] <= priority[m.status]) return;
    await c.query("UPDATE fp_message SET status=$2 WHERE id=$1", [
      m.id,
      r.status,
    ]);
    if (m.notice)
      await c.query("UPDATE fp_notice SET state=$2 WHERE id=$1", [
        m.notice,
        r.status,
      ]);
    await changeStatus(c, m.guest, (g) => {
      if (m.notice) {
        if (g.notificationId !== m.notice) return;
        g.notification = r.status;
        return "Organiser notification " + r.status;
      }
      if (g.channel + ":" + g.messageId !== m.id) return;
      g.receipt = r.status;
      if (priority[r.status] >= 5) {
        g.failedAt = Date.now();
        g.delivery = "failed";
        if (g.pendingOtp) g.pendingOtp.delivery = "failed";
      }
      return "Verification message " + r.status;
    });
  });
}
export async function reconcile(pool) {
  const { rows } = await pool.query(
    "SELECT r.id FROM fp_receipt r JOIN fp_message m ON m.id=r.message WHERE NOT r.applied LIMIT 50",
  );
  for (const row of rows) await applyReceipt(pool, row.id);
  await pool.query("DELETE FROM fp_receipt WHERE created<$1", [
    Date.now() - 30 * 86400000,
  ]);
  // Remove abandoned registration details even if nobody reopens that link.
  if (
    (await pool.query("SELECT to_regclass('fp_shared') IS NOT NULL AS ready"))
      .rows[0].ready
  ) {
    await pool.query(
      `UPDATE fp_shared SET body=jsonb_set(body,'{drafts}',
      COALESCE((SELECT jsonb_object_agg(key,value) FROM jsonb_each(body->'drafts')
       WHERE (value->'pendingOtp'->>'end')::bigint>$1),'{}'::jsonb))
      WHERE EXISTS(SELECT 1 FROM jsonb_each(body->'drafts')
       WHERE (value->'pendingOtp'->>'end')::bigint<=$1)`,
      [Date.now()],
    );
  }
  await pool.query(
    "UPDATE fp_guest SET body=body-'pendingOtp' WHERE (body->'pendingOtp'->>'end')::bigint<=$1",
    [Date.now()],
  );
}
