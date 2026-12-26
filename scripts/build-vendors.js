import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
export function buildVendors() {
  mkdirSync("dist/vendor", { recursive: true });
  for (const file of ["index.html", "main.js", "gate.js", "vendor.css"])
    cpSync("src/vendor/" + file, "dist/vendor/" + file);
  const logic = readFileSync("server/vendor-state.js", "utf8").replace(
    /export\s*\{[^}]*\};?\s*$/,
    "",
  );
  writeFileSync(
    "google/Vendors.gs",
    logic + "\n" + readFileSync("google/vendor-adapter.gs", "utf8"),
  );
}
