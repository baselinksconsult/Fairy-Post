import { getRedis } from "../lib/redis.js";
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
// Ephemeral proofs only. The locked guest row decides which challenge can be consumed.
export const proofKey = (cid) => "fp:v2:proof:" + cid;
export async function throttle(env, bucket, kind) {
  // Preserve the original ten-minute window from the first hit, including active buckets.
  const n = await getRedis(env).eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],600) end; return n",
    ["fp:v2:" + kind + ":" + bucket],
    [],
  );
  if (!Number.isInteger(n) || n < 1) throw Error("Storage unavailable");
  if (n > (kind === "send" ? 30 : 60))
    issue("Too many attempts. Please wait and try again.", 429);
}
