import { makeVendors } from "../server/vendors.js";
export default { fetch: makeVendors(process.env) };
