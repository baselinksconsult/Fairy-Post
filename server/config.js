// Return names only. Never include the values in a response or build log.
function guestChecks(env, action) {
  const checks = {
    SESSION_SECRET: env.SESSION_SECRET?.length >= 32,
    DATABASE_URL: env.DATABASE_URL,
    INVITE_EXPIRES_AT: Date.parse(env.INVITE_EXPIRES_AT),
  };
  if (action === "send" || action === "verify") {
    Object.assign(checks, {
      UPSTASH_REDIS_REST_URL: env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: env.UPSTASH_REDIS_REST_TOKEN,
      OTP_HASH_SECRET:
        env.OTP_HASH_SECRET?.length >= 32 &&
        env.OTP_HASH_SECRET !== env.SESSION_SECRET,
    });
  }
  return checks;
}
const missing = (checks) => Object.keys(checks).filter((name) => !checks[name]);

export function guestMissingSettings(env, action) {
  return missing(guestChecks(env, action));
}

// The deployment checklist also covers staff and sync. Never gate a guest request on it.
export function missingSettings(env) {
  return missing({
    ...guestChecks(env, "send"),
    FAMILY_KEY: env.FAMILY_KEY?.length >= 12,
    GATE_PIN: /^\d{6}$/.test(env.GATE_PIN),
    BRIDGE_SECRET: env.BRIDGE_SECRET?.length >= 32,
    GOOGLE_SCRIPT_URL: env.GOOGLE_SCRIPT_URL,
  });
}

export function missingSenderSettings(env) {
  const required = {
    RESEND_API_KEY: !!env.RESEND_API_KEY && !/\s/.test(env.RESEND_API_KEY),
    EMAIL_FROM_ADDRESS: /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(
      env.EMAIL_FROM_ADDRESS || "",
    ),
    EMAIL_FROM_NAME:
      !env.EMAIL_FROM_NAME ||
      (!!env.EMAIL_FROM_NAME.trim() && !/[\r\n<>]/.test(env.EMAIL_FROM_NAME)),
    APP_BASE_URL: /^https:\/\/[a-z0-9.-]+\/?$/i.test(env.APP_BASE_URL || ""),
  };
  return Object.keys(required).filter((name) => !required[name]);
}

export function staffMissingSettings(env, role, action) {
  const familyActions = new Set([
    "family",
    "exportAttendance",
    "createGroup",
    "closeGroup",
    "create",
    "contact",
    "reset",
    "note",
  ]);
  const gateActions = new Set([
    "gate",
    "find",
    "scan",
    "check",
    "admit",
    "late",
  ]);
  const missing = [];
  if (!(env.SESSION_SECRET?.length >= 32)) missing.push("SESSION_SECRET");
  if (!env.DATABASE_URL) missing.push("DATABASE_URL");
  if (
    role === "family" ||
    familyActions.has(action) ||
    (action === "login" && role === "family")
  ) {
    if (!(env.FAMILY_KEY?.length >= 12)) missing.push("FAMILY_KEY");
  }
  if (
    role === "gate" ||
    gateActions.has(action) ||
    (action === "login" && role === "gate")
  ) {
    if (!/^\d{6}$/.test(env.GATE_PIN || "")) missing.push("GATE_PIN");
  }
  return missing;
}
