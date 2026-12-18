import { parsePhoneNumberFromString } from "libphonenumber-js/max";
function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}
function normalPhone(value) {
  if (typeof value !== "string" || value.length > 40)
    invalid("Please check the WhatsApp number.");
  let n = value.trim();
  if (!n) return "";
  if (!/^\+?[\d()\s.-]+$/.test(n))
    invalid("Please enter a valid WhatsApp number.");
  n = n
    .replace(/[()\s.-]/g, "")
    .replace(/^00/, "+")
    .replace(/^234(?=\d{10}$)/, "+234");
  if (!n.startsWith("+") && !/^0[789]\d{9}$/.test(n))
    invalid("Use a Nigerian mobile number or include the country code.");
  const phone = parsePhoneNumberFromString(n, {
    defaultCountry: "NG",
    extract: false,
  });
  if (
    !phone?.isValid() ||
    (phone.country === "NG" &&
      !["MOBILE", "FIXED_LINE_OR_MOBILE"].includes(phone.getType()))
  )
    invalid("Please check the WhatsApp number and country code.");
  return phone.number;
}
export function normalEmail(value) {
  if (typeof value !== "string" || /[\r\n]/.test(value))
    invalid("Please check the email address.");
  const email = value.trim().toLowerCase();
  if (!email) return "";
  const [local, domain, ...extra] = email.split("@");
  if (
    email.length > 254 ||
    !local ||
    local.length > 64 ||
    !domain ||
    extra.length ||
    !/^[a-z0-9.!#$%&'*+/=?^_{|}~-]+$/i.test(local) ||
    /(^\.)|(\.$)|\.\./.test(local) ||
    !domain
      .split(".")
      .every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)) ||
    !/\.[a-z]{2,63}$/i.test(domain)
  )
    invalid("Please enter a valid email address.");
  return email;
}
export function contacts(input, old = {}) {
  const phone =
    input.phone === undefined ? old.phone || "" : normalPhone(input.phone);
  const email =
    input.email === undefined ? old.email || "" : normalEmail(input.email);
  if (!phone && !email) invalid("Add a WhatsApp number or an email address.");
  return { phone, email };
}
export function masked(g) {
  const result = {};
  if (g.phone) {
    const p = parsePhoneNumberFromString(g.phone);
    const prefix = p?.countryCallingCode || "";
    const n = g.phone.slice(1 + prefix.length);
    const visible = Math.max(
      0,
      Math.min(n.length - 7, prefix === "234" ? 3 : 2),
    );
    result.whatsapp = [
      "+" + prefix,
      n.slice(0, visible),
      "***",
      n.slice(-Math.min(4, Math.max(1, n.length - 3))),
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (g.email) {
    const [name, domain] = g.email.split("@");
    result.email =
      name.slice(0, Math.min(2, Math.max(1, name.length - 1))) +
      "***@" +
      domain;
  }
  return result;
}
