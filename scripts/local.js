import { randomBytes } from "node:crypto";
import { vendorTransition, vendorError } from "../server/vendor-state.js";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";

import { sharedTransition, groupSummary } from "../server/shared.js";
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
    const list = structuredClone(state.guests);
    if (cmd.action === "exportAttendance") {
      const families = new Map(list.map((g) => [g.no, { ...g, history: [] }]));
      for (const event of state.events)
        if (!event.x && !event.kind)
          families.get(event.no)?.history.push(event);
      return [...families.values()];
    }
    const { data, guest, event, group } = cmd.groupCode
      ? sharedTransition(
          structuredClone(state.groups?.[cmd.groupCode]),
          list,
          cmd,
          Date.now(),
          limit,
        )
      : transition(list, state.events, cmd, Date.now(), limit);
    if (cmd.action === "family")
      data.groups = Object.values(state.groups || {}).map(groupSummary);
    if (group) (state.groups ??= {})[group.code] = group;
    if (event) {
      if (guest) {
        const i = state.guests.findIndex((g) => g.id === guest.id);
        if (i < 0) state.guests.push(guest);
        else state.guests[i] = guest;
      }
      state.events.push(event);
    }
    if (event || group) {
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

export function memoryVendors() {
  const uid = () => randomBytes(16).toString("hex");
  let companies = [];
  const limits = new Map();
  return (cmd) => {
    const copy = structuredClone(companies);
    const out = vendorTransition(
      copy,
      cmd,
      Date.now(),
      uid,
      (key, max, seconds) => {
        let c = limits.get(key);
        if (!c || c.end < Date.now())
          limits.set(key, (c = { end: Date.now() + seconds * 1000, count: 0 }));
        if (++c.count > max)
          vendorError("Please wait before trying again.", 429);
      },
    );
    companies = copy;
    return structuredClone(out);
  };
}
