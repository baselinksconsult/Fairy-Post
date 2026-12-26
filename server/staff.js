import { createHmac, timingSafeEqual } from "node:crypto";

export const signWith = (secret) => (value) =>
  createHmac("sha256", secret).update(value).digest("base64url").slice(0, 28);

export function equal(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function staffSession(env, role, expires) {
  const key = {
    family: env.FAMILY_KEY,
    gate: env.GATE_PIN,
    planner: env.PLANNER_KEY,
  }[role];
  if (!key) return "";
  const sig = signWith(env.SESSION_SECRET)(`staff:${role}:${expires}:${key}`);
  return expires + "." + sig;
}

export function validStaff(env, role, value) {
  const expires = value?.split(".")[0];
  return (
    Number(expires) > Date.now() &&
    equal(value, staffSession(env, role, expires))
  );
}
