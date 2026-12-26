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

test("Family polling refreshes full totals during a note draft without rebuilding the form", async () => {
  const src = readFileSync("src/app.js", "utf8");
  const note = { value: "Unsent note" };
  const cards = {},
    detail = {};
  const context = {
    epoch: 1,
    active: () => "family",
    G: { tab: "over" },
    S: { totals: { registered: 61, replied: 61 } },
    document: { activeElement: note },
    $: (selector) =>
      ({ "#tt": note, ".kpis": cards, ".kpis + p": detail })[selector],
    family: () => assert.fail("Replaced a form being edited"),
    api: async () => ({
      guests: [{ id: "one visible result" }],
      totals: {
        registered: 62,
        opened: 62,
        replied: 62,
        confirmed: 61,
        declined: 1,
        adults: 80,
        children: 62,
        attendees: 142,
        checkedIn: 1,
      },
    }),
  };
  const load = vm.runInNewContext(
    src.slice(
      src.indexOf("async function loadStaff("),
      src.indexOf("function logout("),
    ) +
      src.slice(
        src.indexOf("function paintFamilyTotals("),
        src.indexOf("function family()"),
      ) +
      "\nloadStaff",
    context,
  );
  await load("family");
  assert.match(cards.innerHTML, /<b>62<small[^>]*> \/ 62</);
  assert.match(detail.textContent, /61 accepted · 1 declined · 0 awaiting/);
  assert.equal(context.S.totals.attendees, 142);
  assert.equal(note.value, "Unsent note");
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

test("Guest login shows only opted-in party details before expiry", async () => {
  const invitation = {
    name: "A",
    title: "Garden Party",
    occasion: "Birthday\nSunday at 2pm",
  };
  const heading = async (
    showOnGuestLogin,
    expires = "2099-01-01T00:00:00Z",
  ) => {
    const handler = makeHandler(
      {
        INVITE_EXPIRES_AT: expires,
        INVITATION_LETTER: "Private link {link}",
        VENUE_ADDRESS: "Private address",
        VENUE_MAP: "https://example.org/location",
        FAIRY_EVENT_JSON: JSON.stringify({
          invitation: { ...invitation, extra: "hidden" },
          directions: "Private directions",
          messages: [["Note", "Family only"]],
          showOnGuestLogin,
        }),
      },
      () => assert.fail("No guest list access needed"),
    );
    const response = await handler(
      new Request("https://example.test/api/fairy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "guestEvent" }),
      }),
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await heading(true), { invitation });
  assert.deepEqual(await heading(undefined), { invitation: null });
  assert.deepEqual(await heading("true"), { invitation: null });
  assert.deepEqual(await heading(true, "2020-01-01T00:00:00Z"), {
    invitation: null,
  });
});

test("The stored event and its family letter load together and respect configured overrides", async () => {
  const { eventReader } = await import("../server/event.js");
  const invitation = { name: "A", title: "Tea Party", occasion: "Birthday" };
  const body = {
    invitation,
    directions: "",
    messages: [],
    invitationLetter: "Garden {link}",
    showOnGuestLogin: true,
  };
  let calls = 0;
  const pool = () => ({
    query: async () => {
      calls++;
      return { rows: [{ body }] };
    },
  });
  const read = eventReader({ INVITATION_LETTER: "Previous" }, pool);
  const [a, b] = await Promise.all([read(), read()]);
  assert.equal(calls, 1);
  assert.deepEqual(a, body);
  assert.deepEqual(b, body);
  const override = eventReader(
    {
      FAIRY_EVENT_JSON: JSON.stringify({
        ...body,
        invitation: { ...invitation, name: "B" },
      }),
    },
    pool,
  );
  assert.equal((await override()).invitation.name, "B");
  assert.equal(calls, 1);
});
