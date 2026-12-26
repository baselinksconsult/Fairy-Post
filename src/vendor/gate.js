// Shares the existing gate session. The server checks the signed cookie on each request.
export async function vendorGate(
  op,
  params,
  { host, esc, vendorLookup, report },
) {
  if (!host.isConnected) return;
  const $ = (selector) => host.querySelector(selector);
  function paint(html) {
    if (!host.isConnected) return;
    host.innerHTML =
      html +
      '<button type="button" id="closeVendor" class="back">Clear result</button>';
    host.querySelector("#closeVendor").onclick = () => {
      document.querySelector("#vq").value = "";
      host.innerHTML = "";
    };
  }
  try {
    const response = await fetch("/api/vendors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, ...params }),
      signal: AbortSignal.timeout(45000),
    });
    const v = await response.json();
    if (!host.isConnected) return;
    if (!response.ok) {
      if (response.status === 401) {
        report({ status: 401, message: v.error });
        return;
      }
      if (response.status >= 500) throw new Error("Unavailable");
      paint(
        `<div class="card res bad"><h3>Call the planner</h3><p>${esc(v.error === "Call the planner" ? "No approved match. Hold entry until confirmed." : v.error)}</p></div>`,
      );
      return;
    }
    if (op === "find") {
      paint(
        `<div class="card res"><h3>Vendor matches</h3>${v.matches.map((p, i) => `<button class="btn ghost" style="width:100%;margin-top:10px" data-m="${i}">${esc(p.name + " · " + p.company + " · " + p.role)}</button>`).join("")}</div>`,
      );
      host.querySelectorAll("[data-m]").forEach(
        (b) =>
          (b.onclick = () => {
            const { id, person } = v.matches[b.dataset.m];
            vendorLookup("scan", { id, person });
          }),
      );
      return;
    }
    const inside = v.inAt && !v.outAt;
    const action = v.reentry
      ? "Re-entry authorized"
      : v.outAt
        ? "Checked out"
        : inside
          ? op === "in"
            ? "Checked in"
            : "Already inside"
          : "Approved for entry";
    const time = (t) =>
      new Date(t).toLocaleTimeString("en-GB", {
        timeZone: "Africa/Lagos",
        hour: "2-digit",
        minute: "2-digit",
      });
    paint(`<div class="card res ${v.inAt && op === "scan" ? "warn" : "ok"}">
 <div class="row"><strong class="famno">VENDOR</strong> <b>${esc(v.role)}</b></div>
 <h3>${esc(v.name)}</h3><p>${esc(v.company)}</p>
 ${v.photo ? `<img width="120" height="120" style="border-radius:12px" src="${esc(v.photo)}" alt="Roster portrait">` : ""}
 <p><strong>${action}</strong> ${v.inAt ? "· In " + time(v.inAt) : ""} ${v.outAt ? "· Out " + time(v.outAt) : ""}</p>
 ${v.role === "Driver" ? `<p><b>${esc(v.driverInstructions)}</b> ${esc(v.vehicles.map((a) => a.plate + " " + a.colour).join(", "))}</p>` : ""}
 ${v.outAt && !v.reentry ? "<p>Call the planner for re-entry.</p>" : inside && op !== "in" ? '<button class="btn" id="vendorOut">Confirm check-out</button>' : !inside ? '<label class="tick"><input type="checkbox" id="band"> Identity checked and wristband issued</label><button class="btn" id="vendorIn" disabled>Confirm check-in</button>' : "<p>Entry saved. Scan again at departure.</p>"}
 </div>`);
    const body = { id: v.id, person: v.person, visit: v.visit };
    if ($("#vendorIn")) {
      $("#band").onchange = () =>
        ($("#vendorIn").disabled = !$("#band").checked);
      $("#vendorIn").onclick = () =>
        vendorLookup("in", { ...body, band: true });
    }
    if ($("#vendorOut"))
      $("#vendorOut").onclick = () => vendorLookup("out", body);
  } catch {
    paint(
      '<div class="card res warn"><h3>Connection unavailable</h3><p>Check the printed roster and call the planner. Recheck the last action before retrying.</p></div>',
    );
  }
}
