import { waitUntil } from "@vercel/functions";
import { makeHandler } from "../server/handler.js";
export default {
  fetch: makeHandler(process.env, undefined, undefined, false, waitUntil),
};
