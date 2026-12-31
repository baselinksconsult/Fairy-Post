import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { missingSenderSettings } from "../server/config.js";
import { validPlannerKey, vendorConfig } from "../server/vendors.js";

function timestamp(value) {
  const m =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!m || !Number.isFinite(Date.parse(value))) return false;
  return new Date(m[1]).toISOString().slice(0, 10) === m[1];
}
export function vendorIssues(env, { allowClosedGate = false } = {}) {
  const issues = new Map();
  const invalid = (key, message) => issues.set(key, key + " — " + message);
  if (!validPlannerKey(env))
    invalid(
      "PLANNER_KEY",
      "use a separate key of at least 8 characters. Whitespace alone is invalid.",
    );
  const secrets = ["SESSION_SECRET", "BRIDGE_SECRET", "FAMILY_KEY"];
  const minimum = [32, 32, 12];
  for (const [i, key] of secrets.entries()) {
    const value = env[key] || "";
    if (
      value.length < minimum[i] ||
      value.trim() !== value ||
      [
        ...secrets,
        "PLANNER_KEY",
        "OTP_HASH_SECRET",
        "GATE_PIN",
        "RESEND_API_KEY",
      ].some((k) => k !== key && value === env[k])
    )
      invalid(
        key,
        "use a distinct private credential of at least " +
          minimum[i] +
          " characters without surrounding spaces.",
      );
  }
  if (!env.VENDOR_RULES?.trim())
    invalid("VENDOR_RULES", "supply the approved event rules.");
  if (!/^\d{6}$/.test(env.GATE_PIN || ""))
    invalid("GATE_PIN", "set a six-digit gate PIN.");
  if (!/^postgres(ql)?:\/\/\S+$/i.test(env.DATABASE_URL || ""))
    invalid(
      "DATABASE_URL",
      "provide the PostgreSQL connection for gate login.",
    );
  const script = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  for (const key of ["GOOGLE_SCRIPT_URL", "VENDOR_SCRIPT_URL"]) {
    if (
      (env[key] || (key === "GOOGLE_SCRIPT_URL" && !env.VENDOR_SCRIPT_URL)) &&
      !script.test(env[key] || "")
    )
      invalid(key, "use a deployed Google Apps Script HTTPS /exec URL.");
  }
  for (const key of missingSenderSettings(env))
    invalid(key, "check the verified Resend sender, API key and HTTPS origin.");
  if (
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\/?$/i.test(
      env.APP_BASE_URL || "",
    )
  )
    invalid(
      "APP_BASE_URL",
      "set the public HTTPS origin without a path or query.",
    );
  for (const key of ["VENDOR_CUTOFF", "VENDOR_GATE_START", "VENDOR_GATE_END"])
    if (env[key] && !timestamp(env[key]))
      invalid(key, "use an ISO date and time including the timezone.");
  try {
    const cfg = vendorConfig(env);
    if (!allowClosedGate && Date.now() >= cfg.end)
      invalid(
        "VENDOR_GATE_END",
        "the gate window has ended. Review the event dates.",
      );
  } catch (error) {
    if (error.status !== 503) throw error;
    issues.set("Vendor dates", error.message);
  }
  return [...issues.values()];
}
export function checkVendors(env, options) {
  const errors = vendorIssues(env, options);
  for (const message of errors) console.error(message);
  if (errors.length) return false;
  const cfg = vendorConfig(env);
  if (Date.now() >= cfg.end)
    console.warn("VENDOR_GATE_END has passed. Vendor gate access remains closed.");
  if (Date.now() >= cfg.cutoff)
    console.warn(
      "VENDOR_CUTOFF has passed. Public registration and edits are closed.",
    );
  if (!cfg.expected.length)
    console.warn(
      "EXPECTED_VENDORS is empty. Missing company reporting is unavailable.",
    );
  if (!env.VENDOR_DRIVER_INSTRUCTIONS?.trim())
    console.warn(
      "VENDOR_DRIVER_INSTRUCTIONS is empty. Default driver instructions will be shown.",
    );
  console.log(
    "Vendor settings passed offline checks. Verify the Google bridge and actual email receipt separately.",
  );
  return true;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = {};
  if (!process.env.VERCEL)
    for (const filename of [".env", ".env.local"])
      if (existsSync(filename))
        Object.assign(env, parseEnv(readFileSync(filename, "utf8")));
  if (!checkVendors({ ...env, ...process.env })) process.exitCode = 1;
}
