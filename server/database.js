import pg from "pg";
import { randomUUID } from "node:crypto";
import { transition, issue } from "./state.js";
let shared;
export function database(env) {
  if (!env.DATABASE_URL)
    issue("The guest list is temporarily unavailable.", 503);
  return (shared ??= new pg.Pool({
    connectionString: env.DATABASE_URL,
    max: 8,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 8000,
    allowExitOnIdle: true,
  }));
}
export const schema = `
CREATE TABLE IF NOT EXISTS fp_guest (
 id text PRIMARY KEY, body jsonb NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS fp_code ON fp_guest ((body->>'code'));
CREATE UNIQUE INDEX IF NOT EXISTS fp_no ON fp_guest (((body->>'no')::integer));
CREATE UNIQUE INDEX IF NOT EXISTS fp_phone ON fp_guest ((nullif(body->>'phone','')));
CREATE UNIQUE INDEX IF NOT EXISTS fp_email ON fp_guest ((lower(nullif(body->>'email',''))));
CREATE TABLE IF NOT EXISTS fp_event (
 seq bigserial PRIMARY KEY, record text UNIQUE NOT NULL, event jsonb NOT NULL,
 snapshot jsonb, synced boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS fp_pending ON fp_event(seq) WHERE NOT synced;
CREATE TABLE IF NOT EXISTS fp_notice(
 id text PRIMARY KEY, guest text NOT NULL, payload jsonb NOT NULL, state text NOT NULL DEFAULT 'queued',
 due bigint NOT NULL, tries integer NOT NULL DEFAULT 0, created bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS fp_mail_due ON fp_notice(due) WHERE state='queued';
CREATE TABLE IF NOT EXISTS fp_message(
 id text PRIMARY KEY, guest text NOT NULL, notice text, status text NOT NULL DEFAULT 'accepted'
);
CREATE TABLE IF NOT EXISTS fp_receipt(
 id text PRIMARY KEY, message text NOT NULL, status text NOT NULL, created bigint NOT NULL, applied boolean DEFAULT false
);
CREATE INDEX IF NOT EXISTS fp_receipt_pending ON fp_receipt(message) WHERE NOT applied;
CREATE TABLE IF NOT EXISTS fp_limit(bucket text PRIMARY KEY, hits integer NOT NULL, expires bigint NOT NULL);
`;
export async function transaction(pool, action) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await action(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23505")
      issue("That contact or invitation already exists.", 409);
    throw e;
  } finally {
    client.release();
  }
}
// Only public workflow status and guest records are mirrored. Never mirror challenge data or keys.
export function snapshot(g) {
  if (!g) return null;
  // Allow-list sync fields so previous provider data can never leave the database.
  const keys = [
    "id",
    "no",
    "name",
    "phone",
    "email",
    "allowA",
    "allowK",
    "status",
    "rsvp",
    "inA",
    "inK",
    "at",
    "version",
    "openedAt",
    "verifiedAt",
    "verifiedVia",
    "requestedAt",
    "delivery",
    "receipt",
    "channel",
    "failedAt",
    "notification",
  ];
  const clean = Object.fromEntries(
    keys.filter((k) => Object.hasOwn(g, k)).map((k) => [k, g[k]]),
  );
  return { ...clean, verified: !!g.device, recordFormat: 2 };
}
export function postgres(cmd, env, pool = database(env)) {
  return transaction(pool, async (client) => {
    const { action } = cmd;
    const query = (sql, params) => client.query(sql, params);
    const all = ["create", "contact", "gate", "find", "family"].includes(
      action,
    );
    if (["create", "contact"].includes(action))
      await query("SELECT pg_advisory_xact_lock(711302)");
    const canWrite = !["gate", "find", "family"].includes(action);
    let list = [],
      events = [];
    if (all) {
      // Only edits need to lock the selected guest. No provider calls occur in a transaction.
      if (action === "contact")
        await query("SELECT id FROM fp_guest WHERE id=$1 FOR UPDATE", [cmd.id]);
      list = (
        await query("SELECT body FROM fp_guest ORDER BY (body->>'no')::integer")
      ).rows.map((r) => r.body);
    } else if (cmd.id || cmd.code) {
      const where = cmd.id ? "id=$1" : "body->>'code'=$1";
      list = (
        await query(
          "SELECT body FROM fp_guest WHERE " +
            where +
            (canWrite ? " FOR UPDATE" : ""),
          [cmd.id || cmd.code],
        )
      ).rows.map((r) => r.body);
    }
    if (action === "family")
      events = (
        await query("SELECT event FROM fp_event ORDER BY seq")
      ).rows.map((r) => r.event);
    const limits = [],
      now = Date.now();
    const result = transition(list, events, cmd, now, (...args) =>
      limits.push(args),
    );
    for (const [key, max, seconds] of limits) {
      const { rows } = await query(
        `INSERT INTO fp_limit AS b VALUES ($1,1,$2)
 ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN b.expires<=$3 THEN 1 ELSE b.hits+1 END,
 expires=CASE WHEN b.expires<=$3 THEN excluded.expires ELSE b.expires END RETURNING hits`,
        [key, now + seconds * 1000, now],
      );
      if (rows[0].hits > max)
        issue("Too many attempts. Please wait and try again.", 429);
    }
    const { data, event, guest } = result;
    if (event) {
      if (guest && action === "rsvp" && cmd.notify) {
        const id = guest.id + "-" + guest.version;
        guest.notificationId = id;
        const payload = {
          type: guest.replyType,
          name: guest.name,
          no: guest.no,
          adults: guest.rsvp.adults,
          children: guest.rsvp.kids.length,
          method: guest.verifiedVia || "whatsapp",
          at: now,
        };
        await query(
          "INSERT INTO fp_notice(id,guest,payload,due,created) VALUES($1,$2,$3,$4,$4)",
          [id, guest.id, payload, now],
        );
      }
      if (guest && action === "delivered" && cmd.messageId)
        await query("INSERT INTO fp_message(id,guest) VALUES($1,$2)", [
          guest.channel + ":" + cmd.messageId,
          guest.id,
        ]);
      if (guest)
        await query(
          action === "create"
            ? "INSERT INTO fp_guest(id,body) VALUES ($1,$2)"
            : "UPDATE fp_guest SET body=$2 WHERE id=$1",
          [guest.id, guest],
        );
      await query(
        "INSERT INTO fp_event(record,event,snapshot) VALUES($1,$2,$3)",
        [randomUUID(), event, snapshot(guest)],
      );
    }
    return data;
  });
}

// Reserve a delivery start across all instances. No database connection is held while waiting.
export async function reserveDelivery(
  pool,
  channel,
  perSecond,
  lowPriority = false,
) {
  const spacing = Math.ceil(1000 / perSecond);
  const { rows } = await pool.query(
    `
 INSERT INTO fp_limit AS prior(bucket,hits,expires)
 VALUES($1,0,floor(extract(epoch FROM clock_timestamp())*1000)::bigint + $2::bigint)
 ON CONFLICT(bucket) DO UPDATE SET expires=greatest(excluded.expires,prior.expires+$2::bigint)
 WHERE prior.expires < excluded.expires + $3::bigint
 RETURNING expires-$2::bigint-floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS delay`,
    ["pace:" + channel, spacing, lowPriority ? spacing + 1 : 30000],
  );
  if (!rows.length)
    throw Object.assign(Error("Delivery queue full"), { busy: true });
  return Math.max(0, Number(rows[0].delay));
}
