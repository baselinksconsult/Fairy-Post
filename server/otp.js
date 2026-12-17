import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
function issue(message, status) {
  throw Object.assign(Error(message), { status });
}
export function makeCode() {
  return String(randomInt(0, 10000)).padStart(4, "0");
}
export function digest(env, token, cid, code) {
  return createHmac("sha256", env.OTP_HASH_SECRET)
    .update(["fp-otp-v2", token, cid, code].join(":"))
    .digest("hex");
}
export function matches(expected, actual) {
  return (
    /^[a-f0-9]{64}$/.test(expected || "") &&
    /^[a-f0-9]{64}$/.test(actual || "") &&
    timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(actual, "hex"))
  );
}
export async function redis(env, ...args) {
  const url = env.UPSTASH_REDIS_REST_URL;
  if (
    !/^https:\/\/[a-z0-9.-]+\.upstash\.io\/?$/i.test(url) ||
    !env.UPSTASH_REDIS_REST_TOKEN
  )
    issue("Verification is temporarily unavailable.", 503);
  const res = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + env.UPSTASH_REDIS_REST_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw Error("Storage unavailable");
  const body = await res.json();
  if (body.error || !("result" in body)) throw Error("Storage unavailable");
  return body.result;
}
// Ephemeral proofs only. The locked guest row decides which challenge can be consumed.
export const proofKey = (cid) => "fp:v2:proof:" + cid;
export async function throttle(env, bucket, kind) {
  const n = await redis(
    env,
    "EVAL",
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],600) end; return n",
    1,
    "fp:v2:" + kind + ":" + bucket,
  );
  if (!Number.isInteger(n) || n < 1) throw Error("Storage unavailable");
  if (n > (kind === "send" ? 30 : 60))
    issue("Too many attempts. Please wait and try again.", 429);
}
