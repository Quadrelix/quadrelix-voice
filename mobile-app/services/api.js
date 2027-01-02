import axios from "axios";
import { getActiveShop } from "./shop";

// TODO: change this to your backend's actual address.
// - Android emulator talking to a backend on your laptop -> "http://10.0.2.2:3000"
// - Physical phone on same wifi as your laptop           -> "http://<your-laptop-ip>:3000"
// - Deployed backend (Render/Railway/etc.)                -> "https://your-backend-url.com"
//
// Exported because screens need it to build image URLs — keep it defined here
// only. The pilot backend runs on Render, so the phone does not depend on a laptop.
// Developers can point the app at their own laptop WITHOUT editing this file: set
// EXPO_PUBLIC_API_URL (see mobile-app/.env.example and docs/TEAM_WORKFLOW.md). Production
// builds and OTA updates never have it set, so they always use the Render URL.
export const BASE_URL =
  (process.env.EXPO_PUBLIC_API_URL || "").trim().replace(/\/+$/, "") ||
  "https://quadrelix-voice-backend.onrender.com";

// A default deadline on every call: without one a stalled connection leaves the
// shopkeeper staring at a spinner forever. Generous on purpose — Render's free
// tier can need ~a minute to wake after idling (see warmUpServer below).
const api = axios.create({ baseURL: BASE_URL, timeout: 45000 });

// Fire-and-forget ping at app start so a sleeping Render instance is already
// awake by the time the first sale is spoken. Never throws, never blocks.
export function warmUpServer() {
  axios.get(`${BASE_URL}/health`, { timeout: 70000 }).catch(() => {});
}

// Every shop-scoped call carries the shop code. The backend resolves it to a
// shop id; without it a request would land in the wrong shop (or in the
// legacy demo shop), which is exactly the bug multi-shop exists to prevent.
api.interceptors.request.use(async (config) => {
  // An explicit header on the call wins. This matters on the code screen:
  // it validates a code BEFORE any shop is stored, and the interceptor used
  // to overwrite that header with the previously stored shop — so every
  // attempt to switch landed back on the old shop ("Demo (legacy data)").
  config.headers = config.headers || {};
  if (config.headers["X-Shop-Code"]) return config;

  const shop = await getActiveShop();
  if (shop?.shop_code) config.headers["X-Shop-Code"] = shop.shop_code;
  return config;
});

export async function transcribeAudio(fileUri) {
  const formData = new FormData();
  formData.append("audio", {
    uri: fileUri,
    name: "recording.m4a",
    type: "audio/m4a",
  });

  const res = await api.post("/api/transcribe", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data; // { text }
}

export async function updateItemPrice(transactionId, itemIndex, price) {
  const res = await api.post("/api/update-item-price", {
    transaction_id: transactionId,
    item_index: itemIndex,
    price,
  });
  return res.data;
}

export async function parseItem(text, transactionId) {
  const res = await api.post("/api/parse-item", {
    text,
    transaction_id: transactionId,
  });
  return res.data;
}

export async function confirmContact(transactionId, phone) {
  const res = await api.post("/api/confirm-contact", {
    transaction_id: transactionId,
    phone,
  });
  return res.data;
}

export async function generateBill(transactionId) {
  const res = await api.post("/api/generate-bill", {
    transaction_id: transactionId,
  });
  return res.data;
}

export async function sendBill(transactionId) {
  const res = await api.post("/api/send-bill", {
    transaction_id: transactionId,
  });
  return res.data;
}

export async function getTransaction(transactionId) {
  const res = await api.get(`/api/transaction/${transactionId}`);
  return res.data;
}

// --- Hands-free flow -------------------------------------------------------
// One sentence the app overheard, whatever was in it. The backend pulls out a
// phone number if there is one, parses the rest as sale items, and tells us in
// `ready_to_send` whether this bill can go out. See backend/README.md.
// utteranceId: send the same one again to retry, and the server will not add the
// item twice. knownPhone: the number already heard for this bill.
export async function sendUtterance(text, transactionId, { utteranceId, knownPhone } = {}) {
  const res = await api.post("/api/utterance", {
    text,
    transaction_id: transactionId,
    utterance_id: utteranceId,
    known_phone: knownPhone || undefined,
  });
  return res.data; // { transaction, parsed_items, filled_price_count, missing_price_count, detected_phone, ready_to_send, parse_error? }
}

// The shopkeeper corrects a line by hand. `seen` is the line as it is on screen:
// if the bill changed since, the server answers 409 instead of editing another line.
// patch: only what changed, of { name, quantity, price, line_total }.
export async function updateBillItem(transactionId, itemIndex, seen, patch) {
  const res = await api.post("/api/update-item", {
    transaction_id: transactionId,
    item_index: itemIndex,
    seen,
    ...patch,
  });
  return res.data; // { transaction, message }
}

export async function deleteBillItem(transactionId, itemIndex, seen) {
  const res = await api.post("/api/delete-item", {
    transaction_id: transactionId,
    item_index: itemIndex,
    seen,
  });
  return res.data; // { transaction, message }
}

// Attach the phone, render the bill and send it in a single request. Three
// separate calls would leave the sale half-finished if the wifi drops between
// them — phone saved, bill never sent, and nobody watching the screen.
// payment_status 'credit' marks an udaar sale (counted in the daily report's
// outstanding total instead of assumed paid).
export async function finalizeBill(transactionId, phone, paymentStatus) {
  const res = await api.post("/api/finalize", {
    transaction_id: transactionId,
    phone,
    payment_status: paymentStatus,
  });
  return res.data; // { transaction, bill_filename, send_result, delivery_status: 'sent'|'simulated'|'failed', send_error? }
}

// --- Product catalog & daily report -----------------------------------------
// The catalog is what lets a sale skip the "Price?" step (unpriced items get
// the catalog's selling price) and what makes the profit report possible.

export async function listProducts() {
  const res = await api.get("/api/products");
  return res.data; // { products }
}

export async function createProduct(product) {
  const res = await api.post("/api/products", product);
  return res.data; // { product }
}

export async function updateProduct(productId, product) {
  const res = await api.put(`/api/products/${productId}`, product);
  return res.data; // { product }
}

export async function deleteProduct(productId) {
  const res = await api.delete(`/api/products/${productId}`);
  return res.data; // { deleted: true }
}

export async function dailyReport(date) {
  const res = await api.get("/api/report/daily", {
    params: date ? { date } : undefined,
  });
  return res.data;
}

// --- Voice Lock (speaker verification) --------------------------------------
// The gate runs on the backend (it calls the Python service on localhost), so
// the app just uses this instead of transcribeAudio for the billing flow.
// A rejected clip comes back as { text: "", speaker_verified: false, reason } —
// the same shape as "nobody said anything", which is how a customer's voice
// should feel.

export async function verifyAndTranscribeAudio(fileUri) {
  const formData = new FormData();
  formData.append("audio", {
    uri: fileUri,
    name: "recording.m4a",
    type: "audio/m4a",
  });

  const res = await api.post("/api/verify-and-transcribe", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 30000, // verify (~0.9s) + Sarvam (~1-2s); the backend's own deadlines are shorter
  });
  return res.data; // { text, allowed, speaker_verified, reason, lock_state }
}

// Calibration (team testing the voice lock): score a clip and log it with a label
// ("owner", "other", "tv", ...). No transcript, no bill, no audio kept.
export async function calibrateVoice(fileUri, label) {
  const formData = new FormData();
  formData.append("label", label);
  formData.append("audio", {
    uri: fileUri,
    name: "calibrate.m4a",
    type: "audio/m4a",
  });

  const res = await api.post("/api/calibrate-voice", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 30000,
  });
  return res.data; // { status: 'ok'|'not_enrolled', label, score, threshold, is_speaker, reason }
}

export async function enrollVoice(fileUri) {
  const formData = new FormData();
  formData.append("audio", {
    uri: fileUri,
    name: "enroll.m4a",
    type: "audio/m4a",
  });

  const res = await api.post("/api/enroll-voice", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 40000,
  });
  return res.data; // { speaker_id, embedding_stored, samples, similarity_mean }
}

export async function getVoiceStatus() {
  const res = await api.get("/api/voice-status");
  return res.data; // { enrolled, samples, mode, service_up }
}

export async function resetVoice(pin) {
  const res = await api.post("/api/voice-reset", { pin });
  return res.data;
}

// Temporary on/off switch for a bad day (in-memory on the server).
export async function setVoiceOverride(mode, pin) {
  const res = await api.post("/api/voice-override", { mode, pin });
  return res.data;
}

// --- Home dashboard ---------------------------------------------------------
// The home screen answers "aaj kaisa chal raha hai?" in one glance, so it
// needs the shop's name, the last few bills and the customer list — all
// derived server-side so the phone never has to hold the whole sales history.

export async function getShop() {
  const res = await api.get("/api/shop");
  return res.data; // { shop: { shop_id, shop_name, upi_id, owner_phone } }
}

// Validate a shop code the owner just typed, BEFORE it is stored. Sends the
// code explicitly rather than relying on the interceptor, because at this
// moment no shop is active yet.
// The owner edits their own shop after logging in with the shop code: the name and
// phone printed on the bill, the UPI id, and a 1-2 line note under the bill.
// Throws with response.data.code = 'bad_name' | 'bad_phone' | 'bad_upi' | 'bad_footer'.
export async function updateShopDetails({ shop_name, owner_phone, upi_id, bill_footer }) {
  const res = await api.patch("/api/shop", { shop_name, owner_phone, upi_id, bill_footer });
  return res.data.shop; // { shop_id, shop_name, shop_type, upi_id, owner_phone, bill_footer }
}

// First screen of a new phone: the shop is not stored yet, so the code goes in
// explicitly (the interceptor would otherwise send no code at all).
export async function setupShop(shopCode, { shop_name, owner_phone }) {
  const res = await api.patch("/api/shop", { shop_name, owner_phone }, {
    headers: { "X-Shop-Code": shopCode },
  });
  return res.data.shop;
}

export async function lookupShopByCode(shopCode) {
  const res = await api.get("/api/shop", {
    headers: { "X-Shop-Code": shopCode },
  });
  return res.data.shop;
}

export async function recentTransactions(limit = 5) {
  const res = await api.get("/api/transactions", { params: { limit } });
  return res.data; // { transactions: [{ ...transaction }] } newest first
}

export async function listCustomers() {
  const res = await api.get("/api/customers");
  return res.data; // { customers: [{ phone, total_spent, credit_outstanding, purchases, last_purchase }] }
}

export default api;
