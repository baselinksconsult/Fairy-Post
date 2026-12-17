import { database, schema, transaction } from "../server/database.js";
import { google } from "../server/handler.js";
import { existsSync } from "node:fs";
const envFile = existsSync(".env.local") ? ".env.local" : ".env";
if (existsSync(envFile)) process.loadEnvFile(envFile);
const pool = database(process.env);
try {
  await pool.query(schema);
  if (process.argv.includes("--fresh"))
    console.log("Schema ready. Existing records retained.");
  else {
    const guests = new Map(),
      events = [];
    for (;;) {
      const { rows } = await google(
        { action: "export", offset: events.length },
        process.env,
      );
      if (!Array.isArray(rows))
        throw Error("Deploy the updated Google script first.");
      for (const { event, record, snapshot: g } of rows) {
        if (!event || !record)
          throw Error(
            "Missing event or record ID. Check History before importing.",
          );
        events.push({ event, record });
        if (g) {
          if (g.recordFormat === 2 || !g.id || !g.code)
            throw Error(
              "History contains mirrored or incomplete records. Use your database backup instead of re-importing.",
            );
          delete g.challenge;
          delete g.challenges;
          delete g.pendingOtp;
          g.email ??= "";
          if (g.device) g.verifiedVia ??= "whatsapp";
          guests.set(g.id, g);
        }
      }
      if (rows.length < 100) break;
    }
    await transaction(pool, async (client) => {
      await client.query("LOCK TABLE fp_guest,fp_event IN EXCLUSIVE MODE");
      const count = await client.query(
        "SELECT 1 FROM fp_guest UNION ALL SELECT 1 FROM fp_event LIMIT 1",
      );
      if (count.rowCount)
        throw Error("Import requires an empty database. No data changed.");
      for (const g of guests.values())
        await client.query("INSERT INTO fp_guest(id,body) VALUES($1,$2)", [
          g.id,
          g,
        ]);
      for (const { record, event } of events)
        await client.query(
          "INSERT INTO fp_event(record,event,synced) VALUES($1,$2,true)",
          [record, event],
        );
    });
    console.log("Imported", guests.size, "guests and", events.length, "events");
  }
} finally {
  await pool.end();
}
