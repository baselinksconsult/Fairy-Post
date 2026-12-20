// Event details stay in private server configuration, outside the public repository.
export function eventSettings(env) {
  if (!env.FAIRY_EVENT_JSON) {
    return {
      invitation: {
        name: "The Fairy Post",
        title: "Private invitation",
        occasion: "",
      },
      directions: "",
      messages: [],
    };
  }
  try {
    const { invitation, directions, messages, showOnGuestLogin } = JSON.parse(
      env.FAIRY_EVENT_JSON,
    );
    const { name, title, occasion } = invitation;
    if (
      [name, title, occasion, directions].every((v) => typeof v === "string") &&
      Array.isArray(messages) &&
      messages.every(
        (m) =>
          Array.isArray(m) &&
          m.length === 2 &&
          m.every((v) => typeof v === "string"),
      )
    )
      return {
        invitation: { name, title, occasion },
        directions,
        messages,
        ...(showOnGuestLogin === true ? { showOnGuestLogin: true } : {}),
      };
  } catch {
    // Avoid including any private content from the parser in deployment logs.
  }
  throw new Error("Check the private FAIRY_EVENT_JSON setting.");
}

// Read one event for all invitation types. No public writes or guest data here.
export function eventReader(env, pool) {
  const fallback = {
    ...eventSettings(env),
    invitationLetter: env.INVITATION_LETTER?.replaceAll("\\n", "\n").trim(),
  };
  if (env.FAIRY_EVENT_JSON || !pool) return async () => fallback;

  let pending,
    expires = 0;
  async function read() {
    try {
      const { rows } = await pool().query(
        "SELECT body FROM fp_invitation_settings WHERE id = 1",
      );
      const body = rows[0]?.body;
      if (!body) return fallback;
      return {
        ...eventSettings({ FAIRY_EVENT_JSON: JSON.stringify(body) }),
        invitationLetter:
          typeof body.invitationLetter === "string"
            ? body.invitationLetter.trim()
            : fallback.invitationLetter,
      };
    } catch (err) {
      // Existing installations without this optional table keep their original settings.
      if (err.code !== "42P01")
        console.warn("[fairy-api] event configuration unavailable");
      return fallback;
    }
  }
  return () => {
    if (!pending || Date.now() >= expires) {
      expires = Date.now() + 60000;
      pending = read();
    }
    return pending;
  };
}
