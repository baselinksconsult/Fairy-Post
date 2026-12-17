import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { missingSettings, missingSenderSettings } from "../server/config.js";
import { enabled } from "../server/delivery.js";
import { eventSettings } from "../server/event.js";

// Offline validation only. No credentials or submitted values go to stdout.
export function emailIssues(env) {
  const issues = new Set([
    ...missingSettings(env),
    ...missingSenderSettings(env),
  ]);
  if (!enabled(env, "EMAIL_VERIFICATION_ENABLED"))
    issues.add("EMAIL_VERIFICATION_ENABLED");
  if (!/^postgres(ql)?:\/\/\S+$/i.test(env.DATABASE_URL || ""))
    issues.add("DATABASE_URL");
  if (
    !/^https:\/\/[a-z0-9.-]+\.upstash\.io\/?$/i.test(
      env.UPSTASH_REDIS_REST_URL || "",
    )
  )
    issues.add("UPSTASH_REDIS_REST_URL");
  if (
    !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(
      env.GOOGLE_SCRIPT_URL || "",
    )
  )
    issues.add("GOOGLE_SCRIPT_URL");
  if (!(Date.parse(env.INVITE_EXPIRES_AT) > Date.now()))
    issues.add("INVITE_EXPIRES_AT");
  try {
    eventSettings(env);
  } catch {
    issues.add("FAIRY_EVENT_JSON");
  }
  return [...issues];
}

export function checkEmail(env) {
  const names = emailIssues(env);
  if (names.length)
    console.warn(
      "Email verification needs attention. Check these settings:",
      names.join(", "),
    );
  else
    console.log(
      "Email configuration format passed. Service access and inbox delivery still require a live test.",
    );
  return names.length === 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = {};
  if (!process.env.VERCEL) {
    for (const path of [".env", ".env.local"]) {
      if (existsSync(path))
        Object.assign(env, parseEnv(readFileSync(path, "utf8")));
    }
  }
  if (!checkEmail({ ...env, ...process.env })) process.exitCode = 1;
}
