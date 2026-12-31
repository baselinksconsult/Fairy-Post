import { cpSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVendors } from "./build-vendors.js";
export function build() {
  rmSync("dist", { recursive: true, force: true });
  // Publish only the artwork and libraries used by the private site.
  mkdirSync("dist/a", { recursive: true });
  for (const file of [
    "bg-d.jpg",
    "bg-m.jpg",
    "crest.webp",
    "icon.png",
    "m.svg",
    "jsqr.js",
    "qrcode.js",
  ])
    cpSync("src/a/" + file, "dist/a/" + file);
  mkdirSync("dist/fonts", { recursive: true });
  let fonts = "";
  for (const [family, styles] of Object.entries({
    "Cormorant Garamond": ["500-normal", "600-normal", "500-italic"],
    Montserrat: ["400-normal", "500-normal", "600-normal"],
    "Pinyon Script": ["400-normal"],
  })) {
    const slug = family.toLowerCase().replace(" ", "-"),
      base = "node_modules/@fontsource/" + slug;
    cpSync(base + "/LICENSE", "dist/fonts/" + slug + ".txt");
    for (const style of styles) {
      const [weight, variant] = style.split("-");
      for (const subset of ["latin-ext", "latin"]) {
        const filename = slug + "-" + subset + "-" + style + ".woff2";
        cpSync(base + "/files/" + filename, "dist/fonts/" + filename);
        const range =
          subset === "latin"
            ? "U+0000-00FF,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+FEFF,U+FFFD"
            : "U+0100-02FF,U+0300-036F,U+1E00-1EFF,U+20A0-20AB,U+20AD-20C0";
        fonts +=
          '@font-face{font-family:"' +
          family +
          '";font-weight:' +
          weight +
          ";font-style:" +
          variant +
          ";font-display:swap;src:url(" +
          filename +
          ') format("woff2");unicode-range:' +
          range +
          "}\n";
      }
    }
  }
  writeFileSync("dist/fonts/site.css", fonts);
  for (const file of [
    "index.html",
    "story.css",
    "story.js",
    "live.html",
    "site.css",
    "entry.js",
    "app.js",
    "dust.js",
  ])
    cpSync("src/" + file, "dist/" + file);
  cpSync("google/adapter.gs", "google/Code.gs");
  buildVendors();
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.VERCEL_ENV === "production") {
    const { checkEmail } = await import("./check-email.js");
    const { checkVendors } = await import("./check-vendors.js");
    const emailReady = checkEmail(process.env);
    // Post-event reports still need deployments after the vendor gate closes.
    const vendorsReady = checkVendors(process.env, { allowClosedGate: true });
    if (!emailReady || !vendorsReady) {
      throw Error(
        "Production settings incomplete. Run check:email and check:vendors.",
      );
    }
  }
  build();
}
