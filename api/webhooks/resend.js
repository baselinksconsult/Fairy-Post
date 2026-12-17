import { webhook } from "../../server/webhooks.js";
export default { fetch: (request) => webhook("resend", request) };
