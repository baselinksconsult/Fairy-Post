import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";

import { transition, issue } from "../server/state.js";
export function localStore(path) {
  const state =
    path && existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { guests: [], events: [] };
  const limits = new Map(Object.entries(state.limits || {}));
  function limit(key, max, seconds) {
    let c = limits.get(key);
    if (!c || c.until <= Date.now())
      limits.set(key, (c = { n: 0, until: Date.now() + 1000 * seconds }));
    if (++c.n > max)
      issue("Too many attempts. Please wait and try again.", 429);
  }
  return (cmd) => {
    const { data, guest, event } = transition(
      structuredClone(state.guests),
      state.events,
      cmd,
      Date.now(),
      limit,
    );
    if (event) {
      if (guest) {
        const i = state.guests.findIndex((g) => g.id === guest.id);
        if (i < 0) state.guests.push(guest);
        else state.guests[i] = guest;
      }
      state.events.push(event);
      if (path) {
        writeFileSync(
          path + ".tmp",
          JSON.stringify({ ...state, limits: Object.fromEntries(limits) }),
          { mode: 0o600 },
        );
        renameSync(path + ".tmp", path);
      }
    }
    return data;
  };
}
export const terminalOtp = {
  terminal(target, code) {
    console.log(
      "LOCAL TEST ONLY · Family " +
        target.id.slice(-5) +
        " · " +
        target.channel +
        " · code " +
        code,
    );
  },
};
