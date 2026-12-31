import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  readdirSync,
  mkdtempSync,
  cpSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { parseEnv } from "node:util";

test("Staff login settings do not require Google Sheets or Redis", async () => {
  const { staffMissingSettings } = await import("../server/config.js");
  const env = {
    SESSION_SECRET: "x".repeat(32),
    DATABASE_URL: "postgres://example.invalid/fairy",
    FAMILY_KEY: "family-key-long",
  };
  assert.deepEqual(staffMissingSettings(env, "family", "login"), []);
  assert.deepEqual(
    staffMissingSettings({ ...env, GATE_PIN: "123456" }, "gate", "login"),
    [],
  );
});

test("Fresh setup generates independent credentials and production builds enforce both offline checks", () => {
  const cwd = mkdtempSync(join(tmpdir(), "fairy-release-"));
  try {
    cpSync("environment.example", join(cwd, "environment.example"));
    execFileSync(process.execPath, [join(process.cwd(), "scripts/setup.js")], {
      cwd,
    });
    const settings = parseEnv(readFileSync(join(cwd, ".env.local"), "utf8"));
    const keys = [
      "PLANNER_KEY",
      "SESSION_SECRET",
      "BRIDGE_SECRET",
      "OTP_HASH_SECRET",
      "FAMILY_KEY",
    ].map((k) => settings[k]);
    assert.ok(keys.every((k) => k.length >= 16));
    assert.equal(new Set(keys).size, keys.length);
    const build = (overrides, now = "2026-12-25T12:00:00Z") =>
      spawnSync(
        process.execPath,
        [
          "--import",
          `data:text/javascript,Date.now%3D()%3D%3EDate.parse('${now}')`,
          join(process.cwd(), "scripts/build.js"),
        ],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...settings,
            VERCEL: "1",
            VERCEL_ENV: "production",
            EMAIL_VERIFICATION_ENABLED: "true",
            DATABASE_URL: "postgresql://test.invalid/test",
            GOOGLE_SCRIPT_URL: "https://script.google.com/macros/s/mock/exec",
            UPSTASH_REDIS_REST_URL: "https://test.upstash.io",
            UPSTASH_REDIS_REST_TOKEN: "mock",
            APP_BASE_URL: "https://test.invalid",
            RESEND_API_KEY: "mock",
            EMAIL_FROM_ADDRESS: "sender@test.invalid",
            INVITE_EXPIRES_AT: "2026-12-28T23:00:00Z",
            VENDOR_RULES: "Test only",
            ...overrides,
          },
        },
      );
    for (const field of ["VENDOR_RULES", "PLANNER_KEY", "OTP_HASH_SECRET"]) {
      const failed = build({ [field]: "" });
      assert.equal(failed.status, 1);
      assert.match(failed.stderr, new RegExp(field));
      assert.ok(
        !keys.some((key) => (failed.stdout + failed.stderr).includes(key)),
      );
      assert.ok(!existsSync(join(cwd, "dist")));
    }
    for (const path of [
      "src",
      "google",
      "server/vendor-state.js",
      "node_modules/@fontsource",
    ])
      cpSync(path, join(cwd, path), { recursive: true });
    const success = build({ PLANNER_KEY: "Pl@n#123" });
    assert.equal(success.status, 0, success.stderr);
    assert.ok(existsSync(join(cwd, "dist/vendor/index.html")));
    const afterEvent = (overrides) =>
      build(
        {
          PLANNER_KEY: "Pl@n#123",
          INVITE_EXPIRES_AT: "2027-01-02T23:00:00Z",
          ...overrides,
        },
        "2026-12-31T12:00:00Z",
      );
    const closed = afterEvent({});
    assert.equal(closed.status, 0, closed.stderr);
    assert.match(closed.stderr, /VENDOR_GATE_END has passed/);
    assert.ok(existsSync(join(cwd, "dist/app.js")));
    for (const VENDOR_GATE_END of [
      "2026-12-28T23:00",
      "2026-12-27T23:00:00Z",
      "2027-01-05T00:00:00Z",
    ]) {
      const failed = afterEvent({ VENDOR_GATE_END });
      assert.equal(failed.status, 1);
      assert.match(failed.stderr, /VENDOR_GATE_END/);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("Public story is isolated from private entry points and uses original artwork", () => {
  const cwd = mkdtempSync(join(tmpdir(), "fairy-site-"));
  try {
    for (const dir of [
      "src",
      "server",
      "scripts",
      "google",
      "package.json",
      "node_modules/@fontsource",
    ])
      cpSync(dir, join(cwd, dir), { recursive: true });
    execFileSync(process.execPath, ["scripts/build.js"], { cwd });
    const read = (file) => readFileSync(join(cwd, "dist", file), "utf8");
    const home = read("index.html");
    assert.match(home, /Every celebration/);
    assert.ok(home.includes('href="/guest"'));
    assert.match(home, /connect-src 'none'/);
    assert.match(home, /form-action 'none'/);
    assert.match(home, /entry\.js/);
    assert.doesNotMatch(home, /href="\/(?:gate|family)|app\.js|live\.html/);
    assert.doesNotMatch(read("live.html"), /story\.(js|css)/);
    assert.doesNotMatch(
      read("story.js"),
      /fetch\s*\(|XMLHttpRequest|sendBeacon|getUserMedia|\/api\/|document\.cookie|sessionStorage|localStorage|FP2\./,
    );
    const pages = readdirSync(join(cwd, "dist"))
      .filter((f) => /\.(html|css|js)$/.test(f))
      .map(read)
      .join("\n");
    assert.doesNotMatch(
      pages,
      /FAIRY_EVENT_JSON|Overview|tryBar|Reset demo|Open as |\/preview|localStorage|data-v=|type="file"|GATE_PIN|SESSION_SECRET|META_WHATSAPP_|META_APP_SECRET|UPSTASH_|RESEND_WEBHOOK_SECRET|OTP_HASH_SECRET|RESEND_API_KEY|DATABASE_URL|BRIDGE_SECRET|FAMILY_KEY|terminalOtp|data-guest/i,
    );
    assert.ok(!existsSync(join(cwd, "dist/a/thumb.jpg")));
    for (const file of readdirSync(join(cwd, "dist/a")))
      assert.deepEqual(
        readFileSync(join(cwd, "dist/a", file)),
        readFileSync(join("src/a", file)),
      );
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
    for (const route of [
      "/vendors",
      "/vendors/manage",
      "/vendors/pass",
      "/planner",
    ])
      assert.ok(
        vercel.rewrites.some(
          (r) => r.source === route && r.destination === "/vendor/index.html",
        ),
      );
    assert.ok(!existsSync(join(cwd, "dist/vendor-integration")));
    assert.equal(
      readFileSync(join(cwd, "google/Vendors.gs"), "utf8").replaceAll(
        "\r\n",
        "\n",
      ),
      readFileSync("google/Vendors.gs", "utf8").replaceAll("\r\n", "\n"),
    );
    const vendor = readdirSync(join(cwd, "dist/vendor"))
      .map((file) => read("vendor/" + file))
      .join("\n");
    assert.doesNotMatch(
      vendor,
      /PLANNER_KEY|FAMILY_KEY|GATE_PIN|RESEND_API_KEY|SESSION_SECRET|BRIDGE_SECRET|localStorage|sessionStorage/,
    );
    for (const route of ["/invite/:path*", "/gate", "/family", "/guest"])
      assert.ok(
        vercel.rewrites.some(
          (r) => r.source === route && r.destination === "/live.html",
        ),
      );
    assert.doesNotMatch(readFileSync("scripts/dev.js", "utf8"), /\/preview/);
    assert.doesNotMatch(
      readFileSync("api/fairy.js", "utf8"),
      /localStore|terminalOtp|scripts\/local/,
    );
    assert.equal(
      readFileSync(join(cwd, "google/Code.gs"), "utf8").replaceAll(
        "\r\n",
        "\n",
      ),
      readFileSync("google/Code.gs", "utf8").replaceAll("\r\n", "\n"),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("Private event configuration is validated and kept out of the public build", async () => {
  const { eventSettings } = await import("../server/event.js");
  const config = {
    invitation: {
      name: "Private Name",
      title: "Private title",
      occasion: "Private date",
    },
    directions: "Private directions",
    messages: [["Day", "Private note"]],
  };
  assert.deepEqual(
    eventSettings({ FAIRY_EVENT_JSON: JSON.stringify(config) }),
    config,
  );
  assert.equal(eventSettings({}).directions, "");
  assert.throws(
    () => eventSettings({ FAIRY_EVENT_JSON: "invalid" }),
    /FAIRY_EVENT_JSON/,
  );
  if (existsSync(".local/event.json")) {
    const { invitation, directions } = eventSettings({
      FAIRY_EVENT_JSON: readFileSync(".local/event.json", "utf8"),
    });
    for (const filename of [
      "index.html",
      "live.html",
      "app.js",
      "entry.js",
      "site.css",
      "dust.js",
    ]) {
      const src = readFileSync(join("dist", filename), "utf8");
      for (const value of [invitation.occasion, directions])
        if (value.length > 10)
          assert.ok(
            !src.includes(value),
            "Private event details in " + filename,
          );
    }
  }
});
