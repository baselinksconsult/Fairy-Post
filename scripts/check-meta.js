// Optional operator check. Read only. Never send codes or print identifiers or responses.
import { existsSync } from "node:fs";
import { channels } from "../server/delivery.js";

export async function inspectMeta(env, request = fetch) {
  if (!channels({ ...env, WHATSAPP_VERIFICATION_ENABLED: "true" }).whatsapp)
    throw Error("Complete the sender, account, version and template settings.");
  const base = "https://graph.facebook.com/" + env.META_GRAPH_API_VERSION + "/";
  async function find(edge, params, test) {
    const url = new URL(
      base + env.META_WHATSAPP_BUSINESS_ACCOUNT_ID + "/" + edge,
    );
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("limit", "100");
    for (let i = 0; i < 20; i++) {
      const response = await request(url, {
        headers: { Authorization: "Bearer " + env.META_WHATSAPP_ACCESS_TOKEN },
        redirect: "error",
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok)
        throw Error(
          "Check the app version, WABA assets and management permissions.",
        );
      const body = await response.json();
      const item = body.data.find(test);
      if (item) return item;
      if (!body.paging?.next || !body.paging?.cursors?.after) return;
      url.searchParams.set("after", body.paging.cursors.after);
    }
  }
  const sender = await find(
    "phone_numbers",
    { fields: "id,code_verification_status,status" },
    (r) => r.id === env.META_WHATSAPP_PHONE_NUMBER_ID,
  );
  const template = await find(
    "message_templates",
    {
      fields: "name,language,status,category,components",
      name: env.META_WHATSAPP_AUTH_TEMPLATE,
    },
    (r) =>
      r.name === env.META_WHATSAPP_AUTH_TEMPLATE &&
      r.language === env.META_WHATSAPP_TEMPLATE_LANGUAGE,
  );
  const button = template?.components?.find((c) => c.type === "BUTTONS")
    ?.buttons?.[0];
  return {
    senderListed: !!sender,
    numberVerified: sender?.code_verification_status === "VERIFIED",
    connected: sender?.status === "CONNECTED",
    authenticationApproved:
      template?.category === "AUTHENTICATION" &&
      template?.status === "APPROVED",
    copyCode:
      button?.otp_type === "COPY_CODE" ||
      !!(button?.type === "URL" && button.url?.includes("/otp/code/")),
  };
}
import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (existsSync(".env.local")) process.loadEnvFile(".env.local");
    const result = await inspectMeta(process.env);
    console.table(result);
    console.log(
      "Confirm billing, eligibility, security text and ten-minute warning in WhatsApp Manager.",
    );
    if (!Object.values(result).every(Boolean)) process.exitCode = 1;
  } catch {
    console.error(
      "Sender and template could not be confirmed. Check the configuration, Graph permissions and WhatsApp Manager.",
    );
    process.exitCode = 1;
  }
}
