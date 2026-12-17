// Return names only. Never include the values in a response or build log.
export function missingSettings(env, persistent = true) {
  const required = {
    SESSION_SECRET: env.SESSION_SECRET?.length >= 32,
    FAMILY_KEY: env.FAMILY_KEY?.length >= 12,
    GATE_PIN: /^\d{6}$/.test(env.GATE_PIN),
  };
  if (persistent)
    Object.assign(required, {
      DATABASE_URL: env.DATABASE_URL,
      UPSTASH_REDIS_REST_URL: env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: env.UPSTASH_REDIS_REST_TOKEN,
      OTP_HASH_SECRET:
        env.OTP_HASH_SECRET?.length >= 32 &&
        env.OTP_HASH_SECRET !== env.SESSION_SECRET,
      BRIDGE_SECRET: env.BRIDGE_SECRET?.length >= 32,
      GOOGLE_SCRIPT_URL: env.GOOGLE_SCRIPT_URL,
      VENUE_ADDRESS: env.VENUE_ADDRESS?.trim(),
      VENUE_MAP: /^https:\/\/[^\s]+$/i.test(env.VENUE_MAP || ""),
      INVITE_EXPIRES_AT: Date.parse(env.INVITE_EXPIRES_AT),
    });
  return Object.keys(required).filter((name) => !required[name]);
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
