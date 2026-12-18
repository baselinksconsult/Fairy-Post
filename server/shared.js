import { transition, issue } from "./state.js";
import { contacts } from "./contact.js";

// Only the family sees the shareable code. Never include drafts or personal tokens.
export function groupSummary(g) {
  const { code, capacity, allowA, allowK, closed, created } = g;
  return {
    code,
    capacity,
    allowA,
    allowK,
    closed,
    created,
    used: g.members.length,
  };
}
function groupEvent(data, group, t, now) {
  return {
    data,
    group,
    event: { at: now, t, x: 0, kind: "", value: "", n: "", no: 0 },
  };
}
export function sharedTransition(group, list, cmd, now, limit) {
  const { action, code, groupCode } = cmd;
  if (action === "createGroup") {
    const { capacity, allowA, allowK } = cmd;
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 500 ||
      !Number.isInteger(allowA) ||
      allowA < 1 ||
      allowA > 6 ||
      !Number.isInteger(allowK) ||
      allowK < 0 ||
      allowK > 6
    )
      issue("Check the registration and party limits.");
    group = {
      code: groupCode,
      capacity,
      allowA,
      allowK,
      created: now,
      closed: false,
      members: [],
      drafts: {},
    };
    return groupEvent(
      { group: groupSummary(group) },
      group,
      "Shared link created for " + capacity + " registrations",
      now,
    );
  }
  if (!group) return { data: { locked: true } };
  if (action === "closeGroup") {
    group.closed = true;
    group.drafts = {};
    return groupEvent(
      { group: groupSummary(group) },
      group,
      "Shared registration closed",
      now,
    );
  }
  if (!cmd.device || (cmd.until && now >= cmd.until))
    return { data: { locked: true } };
  if (group.members.includes(code)) {
    // A retired personal letter must never be re-created through its group.
    if (action !== "open")
      issue("This invitation has already been claimed.", 409);
    const guest = list.find((g) => g.code === code && g.device === cmd.device);
    if (!guest) return { data: { locked: true } };
    const result = transition([guest], [], cmd, now, limit);
    result.data.personalCode = code;
    return result;
  }
  if (group.closed || group.members.length >= group.capacity)
    return { data: { locked: true, registrationClosed: true } };
  let pruned = false;
  for (const [key, draft] of Object.entries(group.drafts)) {
    if (draft.pendingOtp.end <= now) {
      delete group.drafts[key];
      pruned = true;
    }
  }
  let draft = group.drafts[code];
  if (action === "open") {
    const data = draft
      ? transition([draft], [], cmd, now, limit).data
      : {
          guest: {
            name: "Guest",
            device: false,
            methods: {},
            status: 0,
            canEnterEmail: !!cmd.channels?.email,
          },
        };
    data.guest.shared = true;
    data.guest.methods = {};
    return { data, group: pruned ? group : undefined };
  }
  if (!["send", "dispatch", "delivered", "verify"].includes(action))
    issue("Verify your email to continue.", 403);
  if (action === "send") {
    if (cmd.channel !== "email" || cmd.switchFrom)
      issue("Please verify by email.");
    if (!cmd.resend) {
      if (
        !draft &&
        Object.keys(group.drafts).length >= Math.max(100, group.capacity * 3)
      )
        issue("Please try again in a few minutes.", 429);
      if (typeof cmd.phone !== "string" || !cmd.phone.trim())
        issue("Enter your phone number.");
      let phone;
      try {
        phone = contacts({ phone: cmd.phone }).phone;
      } catch {
        issue(
          "Enter a valid mobile number, including the country code if outside Nigeria.",
        );
      }
      if (typeof cmd.name !== "string" || /^[=+@-]/.test(cmd.name.trim()))
        issue("Enter your full name.");
      const created = transition(
        [],
        [],
        {
          action: "create",
          code,
          id: cmd.registrationId,
          name: cmd.name,
          allowA: group.allowA,
          allowK: group.allowK,
        },
        now,
        limit,
      ).guest;
      draft = {
        ...created,
        phone,
        openedAt: now,
        requests: draft?.requests,
        pendingOtp: draft?.pendingOtp,
      };
    }
  }
  if (!draft) issue("Please request a new code.", 403);
  // Use the individual-letter OTP lifecycle without publishing unverified guests.
  const result = transition(
    [draft],
    [],
    { ...cmd, channels: { email: cmd.channels?.email } },
    now,
    limit,
  );
  if (action === "verify" && result.data.guest?.device) {
    if (list.some((g) => g.phone === draft.phone || g.email === draft.email))
      issue(
        "This email or phone number is already registered. Check your details or contact the family.",
        409,
      );
    draft.no = list.length + 1;
    result.data.guest.no = draft.no;
    result.data.personalCode = code;
    result.event.no = draft.no;
    result.insert = true;
    group.members.push(code);
    delete group.drafts[code];
    if (group.members.length >= group.capacity) group.drafts = {};
    return { ...result, group };
  }
  group.drafts[code] = draft;
  return { data: result.data, group };
}
