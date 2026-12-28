// Sends the bill image to the customer's WhatsApp via Twilio's WhatsApp API.
//
// SETUP NEEDED (see backend/README.md for full steps):
//   1. npm install twilio
//   2. .env: WHATSAPP_PROVIDER=twilio, TWILIO_SID=..., TWILIO_AUTH_TOKEN=...,
//      TWILIO_WHATSAPP_NUMBER=+14155238886 (or your sandbox number)
//   3. .env: PUBLIC_BASE_URL=<your ngrok https URL>  <-- REQUIRED, see below
//
// WHY PUBLIC_BASE_URL: Twilio's servers fetch the image from a URL you give
// them — they cannot reach "localhost" or your private 192.168.x.x address.
// Run `ngrok http 3000` in a separate terminal, copy the https:// URL it
// gives you, and put it in .env as PUBLIC_BASE_URL (no trailing slash).

async function sendBillOnWhatsApp({ phone, billImagePath, totalAmount, shopName }) {
  const provider = process.env.WHATSAPP_PROVIDER;

  if (!provider) {
    console.log(
      `[WHATSAPP STUB] Would send bill (₹${totalAmount}) from "${shopName}" to ${phone}.\n` +
        `Image at: ${billImagePath}\n` +
        `Set WHATSAPP_PROVIDER + credentials in .env to actually send.`
    );
    return { status: "simulated", provider: null };
  }

  if (provider === "twilio") {
    return sendViaTwilio({ phone, billImagePath, totalAmount, shopName });
  }

  if (provider === "gupshup") {
    throw new Error("Gupshup integration not implemented yet — see TODO in whatsapp.js");
  }

  if (provider === "meta") {
    return sendViaMeta({ phone, billImagePath, totalAmount, shopName });
  }

  throw new Error(`Unknown WHATSAPP_PROVIDER: ${provider}`);
}

async function sendViaTwilio({ phone, billImagePath, totalAmount, shopName }) {
  const { TWILIO_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_NUMBER, PUBLIC_BASE_URL } = process.env;

  if (!TWILIO_SID || !TWILIO_AUTH_TOKEN || !TWILIO_WHATSAPP_NUMBER) {
    throw new Error("Missing TWILIO_SID / TWILIO_AUTH_TOKEN / TWILIO_WHATSAPP_NUMBER in .env");
  }
  if (!PUBLIC_BASE_URL) {
    throw new Error(
      "Missing PUBLIC_BASE_URL in .env — run `ngrok http 3000` and paste the https:// URL it gives you"
    );
  }

  const twilio = require("twilio")(TWILIO_SID, TWILIO_AUTH_TOKEN);

  // billImagePath is a local filesystem path — convert it to the public URL
  // served by the /bills static route in server.js
  const filename = billImagePath.split(/[\\/]/).pop(); // handles both Windows \ and Unix /
  const publicImageUrl = `${PUBLIC_BASE_URL}/bills/${filename}`;

  // India requires the customer's number in "whatsapp:+91XXXXXXXXXX" format
  let toNumber = phone.replace(/\D/g, "");
  if (toNumber.length === 10) {
    toNumber = "91" + toNumber; // national number -> add India's country code
  }

  console.log(`[TWILIO] Sending to whatsapp:+${toNumber} from whatsapp:${TWILIO_WHATSAPP_NUMBER}`);
  console.log(`[TWILIO] Image URL: ${publicImageUrl}`);

  let message;
  try {
    message = await twilio.messages.create({
      from: `whatsapp:${TWILIO_WHATSAPP_NUMBER}`,
      to: `whatsapp:+${toNumber}`,
      body: `${shopName} — Your bill total: ₹${totalAmount}. Scan the QR in the image to pay.`,
      mediaUrl: [publicImageUrl],
    });
  } catch (twilioErr) {
    console.error('[TWILIO ERROR] Code:', twilioErr.code);
    console.error('[TWILIO ERROR] Message:', twilioErr.message);
    console.error('[TWILIO ERROR] More info:', twilioErr.moreInfo);
    console.error('[TWILIO ERROR] Status:', twilioErr.status);
    throw twilioErr;
  }

  console.log(`[TWILIO] Message SID: ${message.sid}`);
  return { status: "sent", provider: "twilio", sid: message.sid };
}

// ---------------------------------------------------------------------------
// Meta WhatsApp Cloud API (the official API, no middleman).
//
// WHY A TEMPLATE: the bill goes to a customer who never messaged us. WhatsApp
// only allows free-form messages inside 24 hours of the customer's last message;
// anything else must be a pre-approved TEMPLATE. So the bill is sent as a
// UTILITY template with the bill image in its header and the shop name and total
// in its body. See docs/WHATSAPP_AUTOMATIC.md for the exact template to submit.
//
// Env: META_WA_TOKEN (permanent system-user token), META_WA_PHONE_ID,
//      META_WA_TEMPLATE (approved template name), META_WA_LANG (its language
//      code, default "hi"), PUBLIC_BASE_URL (https, so Meta can fetch the image),
//      META_WA_API_VERSION (optional).
//
// "sent" here means Meta ACCEPTED the message. It does not mean delivered or
// read; that needs the status webhook, which is not built.
// ---------------------------------------------------------------------------
const META_TIMEOUT_MS = 15000;

function indianNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

// The two body variables. Meta rejects a variable that contains a newline, a tab
// or 4+ spaces in a row, and a shop name is typed by a person.
function templateText(value) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
}

function buildMetaPayload({ phone, imageUrl, totalAmount, shopName, template, lang }) {
  return {
    messaging_product: "whatsapp",
    to: indianNumber(phone),
    type: "template",
    template: {
      name: template,
      language: { code: lang },
      components: [
        { type: "header", parameters: [{ type: "image", image: { link: imageUrl } }] },
        {
          type: "body",
          parameters: [
            { type: "text", text: templateText(shopName) || "Dukaan" },
            { type: "text", text: templateText(totalAmount) },
          ],
        },
      ],
    },
  };
}

async function sendViaMeta({ phone, billImagePath, totalAmount, shopName }) {
  const { META_WA_TOKEN, META_WA_PHONE_ID, META_WA_TEMPLATE, PUBLIC_BASE_URL } = process.env;
  const lang = process.env.META_WA_LANG || "hi";
  const version = process.env.META_WA_API_VERSION || "v21.0";

  if (!META_WA_TOKEN || !META_WA_PHONE_ID || !META_WA_TEMPLATE || !PUBLIC_BASE_URL) {
    throw new Error("WhatsApp is not set up on the server (Meta settings missing)");
  }

  const filename = billImagePath.split(/[\\/]/).pop();
  const imageUrl = `${PUBLIC_BASE_URL.replace(/\/+$/, "")}/bills/${encodeURIComponent(filename)}`;
  const body = buildMetaPayload({
    phone, imageUrl, totalAmount, shopName, template: META_WA_TEMPLATE, lang,
  });

  let res;
  try {
    res = await fetch(`https://graph.facebook.com/${version}/${META_WA_PHONE_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${META_WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    });
  } catch (err) {
    // Network failure or timeout. The sale is already saved; the app falls back
    // to the manual share, so say what happened without leaking internals.
    throw new Error(`WhatsApp did not respond (${err.name === "TimeoutError" ? "timeout" : "network"})`);
  }

  let json = null;
  try { json = await res.json(); } catch { /* non-JSON error body */ }

  if (!res.ok) {
    const e = json && json.error ? json.error : {};
    // Never log the token; the code + message is what Meta's error table needs.
    console.error(`[META WA] ${res.status} code=${e.code} subcode=${e.error_subcode} ${e.message || ""}`);
    throw new Error(`WhatsApp send failed (${e.code || res.status}): ${e.message || "unknown error"}`);
  }

  const id = json && json.messages && json.messages[0] && json.messages[0].id;
  if (!id) throw new Error("WhatsApp send failed: no message id returned");
  console.log(`[META WA] accepted ${id}`);
  return { status: "sent", provider: "meta", id };
}

/**
 * Validates the WhatsApp env config without sending anything, so a
 * misconfiguration surfaces when the server boots rather than after a
 * shopkeeper has recorded a sale and is waiting on "WhatsApp par Bhejein".
 * Returns an array of human-readable problems — empty means good to go.
 */
function checkWhatsAppConfig() {
  const provider = process.env.WHATSAPP_PROVIDER;
  if (!provider) return []; // stub mode is a deliberate, valid state

  if (provider === "gupshup") {
    return ["WHATSAPP_PROVIDER=gupshup is not implemented yet — sending will fail"];
  }
  if (provider === "meta") {
    const missing = ["META_WA_TOKEN", "META_WA_PHONE_ID", "META_WA_TEMPLATE", "PUBLIC_BASE_URL"]
      .filter((key) => !process.env[key]);
    const problems = [];
    if (missing.length) {
      problems.push(`WHATSAPP_PROVIDER=meta but these are unset: ${missing.join(", ")}`);
    }
    if (process.env.PUBLIC_BASE_URL && !/^https:\/\//i.test(process.env.PUBLIC_BASE_URL)) {
      problems.push("PUBLIC_BASE_URL must be https:// so Meta can fetch the bill image");
    }
    return problems;
  }
  if (provider !== "twilio") {
    return [`Unknown WHATSAPP_PROVIDER: ${provider}`];
  }

  const problems = [];
  const missing = [
    "TWILIO_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_WHATSAPP_NUMBER",
    "PUBLIC_BASE_URL",
  ].filter((key) => !process.env[key]);
  if (missing.length) {
    problems.push(`WHATSAPP_PROVIDER=twilio but these are unset in .env: ${missing.join(", ")}`);
  }
  try {
    require.resolve("twilio");
  } catch {
    problems.push("WHATSAPP_PROVIDER=twilio but the 'twilio' package is not installed — run: npm install twilio");
  }
  return problems;
}

module.exports = { sendBillOnWhatsApp, checkWhatsAppConfig, buildMetaPayload, indianNumber };
