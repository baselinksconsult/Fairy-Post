import { Redis } from "@upstash/redis";

type RedisEnv = {
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
};

// One client per server environment. The offline preview never needs Redis.
const clients = new WeakMap<RedisEnv, Redis>();

export function getRedis(env: RedisEnv): Redis {
  const cached = clients.get(env);
  if (cached) return cached;
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (
    !url ||
    !/^https:\/\/[a-z0-9.-]+\.upstash\.io\/?$/i.test(url) ||
    !token ||
    /\s/.test(token)
  ) {
    throw Object.assign(new Error("Verification is temporarily unavailable."), {
      status: 503,
    });
  }
  const client = new Redis({
    url,
    token,
    // Avoid repeating an increment or a conditional write after a lost response.
    retry: false,
    signal: () => AbortSignal.timeout(3000),
    enableAutoPipelining: false,
    automaticDeserialization: false,
    responseEncoding: false,
  });
  clients.set(env, client);
  return client;
}
