import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeHandler } from "../server/handler.js";
import { localStore } from "../scripts/local.js";

test("Only the family response includes the private sharing letter", async () => {
  const env = {
    FAMILY_KEY: "family-test-only",
    GATE_PIN: "123456",
    SESSION_SECRET: "test-only".repeat(5),
    INVITATION_LETTER: "✨ Hello!\\n\\n{link}\\n\\nKeep this private.",
  };
  const handler = makeHandler(env, localStore());
  const post = (action, args = {}, cookie = "") =>
    handler(
      new Request("https://example.test/api/fairy", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ action, ...args }),
      }),
    );
  assert.equal((await post("family")).status, 401);
  for (const role of ["gate", "family"]) {
    const login = await post("login", {
      role,
      key: role === "family" ? env.FAMILY_KEY : env.GATE_PIN,
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const response = await post(role, {}, cookie);
    assert.equal(response.status, 200);
    const data = await response.json();
    if (role === "gate") {
      assert.equal(data.invitationLetter, undefined);
      continue;
    }
    assert.equal(
      data.invitationLetter,
      "✨ Hello!\n\n{link}\n\nKeep this private.",
    );
    const group = await post(
      "createGroup",
      { capacity: 5, allowA: 2, allowK: 1 },
      cookie,
    );
    const { code } = (await group.json()).group;
    const guest = await post("open", { code });
    assert.equal(guest.status, 200);
    assert.equal((await guest.json()).invitationLetter, undefined);
  }
});

test("Shared and personal letters use the selected URL and preserve paragraphs", () => {
  const src = readFileSync("src/app.js", "utf8");
  const S = { invitation: { name: "Sample", title: "Garden" } };
  const location = { origin: "https://example.test" };
  const format = vm.runInNewContext(
    src.slice(
      src.indexOf("const invitationURL ="),
      src.indexOf("function attendees("),
    ) + "\ninvitationText",
    { S, location },
  );
  const guest = { name: "Alex River", code: "individual" };
  const group = { code: "shared" };
  assert.match(format(guest), /^Hello Alex,/);
  assert.match(format(group), /invite\/shared$/);
  S.invitationLetter = "✨ Hello\n\n{link}\n\nPrivate.";
  for (const entry of [guest, group])
    assert.equal(
      format(entry),
      "✨ Hello\n\nhttps://example.test/invite/" + entry.code + "\n\nPrivate.",
    );
  S.invitationLetter = "A special letter";
  assert.equal(
    format(group),
    "A special letter\n\nhttps://example.test/invite/shared",
  );
});
