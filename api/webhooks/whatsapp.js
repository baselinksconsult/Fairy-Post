import { webhook } from "../../server/webhooks.js";
export default { fetch: (request) => webhook("whatsapp", request) };
