import { createServer } from "node:http";
import {
  existsSync,
  readFileSync,
  statSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { randomBytes, randomInt } from "node:crypto";
import { extname, resolve, sep } from "node:path";
import { build } from "./build.js";
import { localStore, memoryVendors, terminalOtp } from "./local.js";
import { makeHandler } from "../server/handler.js";
import { makeVendors } from "../server/vendors.js";
if (process.env.NODE_ENV === "production" || process.env.VERCEL)
  throw new Error("Use the deployed API in production.");
const live = process.argv.includes("--connected");
if (live === process.argv.includes("--local-test"))
  throw new Error("Choose npm run dev or npm run connected.");
const security = JSON.parse(readFileSync("vercel.json", "utf8")).headers[0]
  .headers;
build();
const port = Number(process.env.PORT || 3000);
const dir = resolve("dist");
const base = "http://localhost:" + port;
if (live) process.loadEnvFile(existsSync(".env.local") ? ".env.local" : ".env");
if (!live) mkdirSync(".local", { recursive: true });
if (!live && !existsSync(".local/dev.json"))
  writeFileSync(
    ".local/dev.json",
    JSON.stringify({
      SESSION_SECRET: randomBytes(32).toString("hex"),
      GATE_PIN: String(randomInt(100000, 1000000)),
      FAMILY_KEY: randomBytes(9).toString("base64url"),
    }),
    { mode: 0o600 },
  );
const dev = live ? null : JSON.parse(readFileSync(".local/dev.json", "utf8"));
const settings = live ? process.env : dev;
if (!live) {
  if (!dev.PLANNER_KEY) {
    dev.PLANNER_KEY = randomBytes(24).toString("base64url");
    writeFileSync(".local/dev.json", JSON.stringify(dev), { mode: 0o600 });
  }
  dev.OTP_HASH_SECRET ??= dev.SESSION_SECRET;
  dev.VENDOR_RULES =
    "Local test only. List everyone including drivers. Arrive from 10 am to noon. Drivers must drop off and wait where directed. Wear a wristband and check out on departure.";
  dev.EXPECTED_VENDORS = "Baselinks|Garden Studio|Petal Kitchen";
}
if (!settings.FAIRY_EVENT_JSON && existsSync(".local/event.json"))
  settings.FAIRY_EVENT_JSON = readFileSync(".local/event.json", "utf8");
const vendors = live
  ? makeVendors(settings)
  : makeVendors(dev, memoryVendors(), true);
const background = (promise) => {
  void promise;
};
const handle = live
  ? makeHandler(process.env, undefined, undefined, true, background)
  : makeHandler(
      dev,
      localStore(".local/data.json"),
      terminalOtp,
      true,
      background,
    );
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};
createServer(async (req, res) => {
  try {
    let path = new URL(req.url, base).pathname;
    if (
      !["localhost:" + port, "127.0.0.1:" + port].includes(req.headers.host)
    ) {
      res.writeHead(403);
      return res.end();
    }
    for (const { key, value } of security) res.setHeader(key, value);
    res.setHeader("Cache-Control", "no-store");
    if (/^\/(?:planner|vendors(?:\/(?:manage|pass))?)\/?$/.test(path))
      path = "/vendor/index.html";
    if (
      path === "/api/vendors" ||
      path === "/api/fairy" ||
      /^\/api\/auth\/(send-otp|verify-otp|resend-otp|switch-channel)$/.test(
        path,
      )
    ) {
      const request = new Request("http://" + req.headers.host + path, {
        method: req.method,
        headers: req.headers,
        ...(req.method === "POST" ? { body: req, duplex: "half" } : {}),
      });
      const response = await (path === "/api/vendors" ? vendors : handle)(
        request,
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const direct = /^\/(?:gate|family|guest)\/?$|^\/invite(?:\/.*)?$/.test(
      path,
    );
    const file = resolve(
      dir,
      "." + (direct ? "/live.html" : path === "/" ? "/index.html" : path),
    );
    if (
      !file.startsWith(dir + sep) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader(
      "Content-Type",
      types[extname(file)] || "application/octet-stream",
    );
    res.end(readFileSync(file));
  } catch {
    res.writeHead(500);
    res.end();
  }
}).listen(port, "127.0.0.1", () => {
  console.log(
    base +
      " · " +
      (live
        ? "CONNECTED · real data and messages"
        : "LOCAL TEST\nFamily key\n" +
          dev.FAMILY_KEY +
          "\nGate PIN\n" +
          dev.GATE_PIN),
  );
  console.log("Family " + base + "/family · Ushers " + base + "/gate");
  if (!live)
    console.log(
      base + "/vendors · " + base + "/planner · Planner key in .local/dev.json",
    );
});
