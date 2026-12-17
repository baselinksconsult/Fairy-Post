// Event details stay in private server configuration, outside the public repository.
export function eventSettings(env) {
  if (!env.FAIRY_EVENT_JSON) {
    return {
      invitation: { name: "The Fairy Post", title: "Private invitation", occasion: "" },
      directions: "",
      messages: [],
    };
  }
  try {
    const { invitation, directions, messages } = JSON.parse(env.FAIRY_EVENT_JSON);
    const { name, title, occasion } = invitation;
    if (
      [name, title, occasion, directions].every((v) => typeof v === "string") &&
      Array.isArray(messages) &&
      messages.every((m) => Array.isArray(m) && m.length === 2 && m.every((v) => typeof v === "string"))
    ) return { invitation: {name, title, occasion}, directions, messages };
  } catch {
    // Avoid including any private content from the parser in deployment logs.
  }
  throw new Error("Check the private FAIRY_EVENT_JSON setting.");
}
