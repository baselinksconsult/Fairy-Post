import { randomBytes, randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const secret = () => randomBytes(32).toString("hex");
const content = readFileSync("environment.example", "utf8")
  .replace(
    /^(SESSION_SECRET|BRIDGE_SECRET|PLANNER_KEY|OTP_HASH_SECRET|META_WHATSAPP_WEBHOOK_VERIFY_TOKEN)=$/gm,
    (_, k) => k + "=" + secret(),
  )
  .replace("FAMILY_KEY=", "FAMILY_KEY=" + randomBytes(16).toString("base64url"))
  .replace("GATE_PIN=", "GATE_PIN=" + randomInt(100000, 1000000));
writeFileSync(".env.local", content, { flag: "wx", mode: 0o600 });
console.log(
  "Created private .env.local. See README.md for the remaining values.",
);
