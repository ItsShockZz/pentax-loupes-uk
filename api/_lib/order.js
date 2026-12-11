/**
 * Customer orders at smoothoptics.com/order/<token>, the private link staff
 * send once they have prepared the order in the CRM (the loupes, the price,
 * the estimated delivery). The terms, the order and its page live in the CRM.
 * This site's own server talks to it, so the pages stay same-origin (the
 * CSP's connect-src 'self' holds) and the CRM's address never reaches the
 * browser:
 *
 *   POST /api/order-status  -> CRM POST /api/order/status   { token, client_ip }:
 *                              the order to sign, or the signed order's page
 *   POST /api/order-preview -> CRM POST /api/order/preview  { token, details,
 *                              client_ip }: the exact text to sign, filled in
 *   POST /api/order         -> CRM POST /api/order          { token, sign,
 *                              client_ip, user_agent }: the signature
 *   POST /api/order-paid    -> CRM POST /api/order/paid     { token, client_ip }
 *
 * All signed as the booking page's are (api/_lib/booking.js): HMAC-SHA256 over
 * `<timestamp>.<body>` with the shared CRM secret, sent as X-Pentax-Timestamp
 * and X-Pentax-Signature. The token always travels in a body, never a URL.
 */
import { crmSecret } from "./passport/service.js";
import { crmOrigin, signBooking } from "./booking.js";

const PREVIEW_TIMEOUT_MS = 15_000;
// Signing sends the buyer's confirmation, with its PDF, before it answers.
const ORDER_TIMEOUT_MS = 45_000;
const STATUS_TIMEOUT_MS = 15_000;

/** What the CRM records as the browser that signed, at most. */
export const USER_AGENT_MAX = 400;

/** An order link's token: 32 random bytes, base64url. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The buyer's details the CRM takes (src/lib/orders/form.ts detailsSchema). Anything else is dropped here. */
export const DETAIL_FIELDS = [
  "full_name",
  "purchase_purpose",
  "invoice_addressed_to",
  "email",
  "phone",
  "home_line1",
  "home_line2",
  "home_city",
  "home_postcode",
  "delivery_same_as_home",
  "delivery_line1",
  "delivery_line2",
  "delivery_city",
  "delivery_postcode",
];

/** What a signature carries besides the details: the text it was given, its ticks and the typed name. */
export const SIGN_FIELDS = ["version", "sha256", "ticks", "signature_name"];

export { crmOrigin, signBooking as signOrder };

function pick(data, keys) {
  const out = {};
  if (!data || typeof data !== "object") return out;
  for (const key of keys) if (Object.hasOwn(data, key) && data[key] !== undefined) out[key] = data[key];
  return out;
}

const inner = (data, key) => (data && typeof data === "object" ? data[key] : null);

export function pickDetails(data) {
  return pick(data, DETAIL_FIELDS);
}

export function pickSign(data) {
  return { ...pick(data, SIGN_FIELDS), details: pickDetails(inner(data, "details")) };
}

export function userAgent(value) {
  return String(value || "").slice(0, USER_AGENT_MAX);
}

function secretFor(env) {
  return env === process.env ? crmSecret() : env.CRM_WEBHOOK_SECRET || env.WEBSITE_WEBHOOK_SECRET || "";
}

const UNCONFIGURED = {
  status: 503,
  body: {
    error: "Online ordering isn't available just now. Please email hello@smoothoptics.com and we'll help you with your order.",
    unconfigured: true,
  },
};

const NOT_FOUND = {
  status: 404,
  body: { error: "We couldn't find this order. Please check the link we sent you." },
};

async function relay(res) {
  const data = await res.json().catch(() => null);
  if (data && typeof data === "object") return { status: res.status, body: data };
  return { status: 502, body: { error: "Our order system didn't answer properly. Please try again." } };
}

async function postSigned(path, payload, { fetchImpl, env, now, timeoutMs }) {
  const origin = crmOrigin(env);
  const secret = secretFor(env);
  if (!origin || !secret) return UNCONFIGURED;

  // One serialisation: the exact string that is signed is the one that is sent.
  const body = JSON.stringify(payload);
  const timestamp = String(now());
  const res = await fetchImpl(`${origin}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Pentax-Timestamp": timestamp,
      "X-Pentax-Signature": signBooking(body, secret, timestamp),
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return relay(res);
}

function tokenFrom(data) {
  const token = inner(data, "token");
  return typeof token === "string" && TOKEN_PATTERN.test(token) ? token : null;
}

const UNREACHABLE = "We couldn't reach our order system just now. Please try again in a minute.";

async function forwardToken(
  path,
  data,
  extra,
  { fetchImpl = fetch, env = process.env, now = Date.now } = {},
  { timeoutMs = STATUS_TIMEOUT_MS, failure = UNREACHABLE } = {},
) {
  const token = tokenFrom(data);
  if (!token) return NOT_FOUND;
  try {
    return await postSigned(path, { token, ...extra }, { fetchImpl, env, now, timeoutMs });
  } catch (err) {
    console.error(`[order] ${path} failed:`, err.message);
    return { status: 502, body: { error: failure } };
  }
}

const ip = (clientIp) => String(clientIp || "");

/** What an order's private link shows: the order to sign, or the signed order's page. */
export function fetchOrderStatus(data, clientIp, options) {
  return forwardToken("/api/order/status", data, { client_ip: ip(clientIp) }, options);
}

/** The buyer's details, for the exact text they will sign. */
export function previewOrder(data, clientIp, options) {
  const details = pickDetails(inner(data, "details"));
  return forwardToken("/api/order/preview", data, { details, client_ip: ip(clientIp) }, options, {
    timeoutMs: PREVIEW_TIMEOUT_MS,
  });
}

/** The signature, with the visitor's IP address and browser, which the CRM keeps as its evidence. */
export function forwardOrder(data, { clientIp = "", userAgent: agent = "" } = {}, options) {
  const sign = pickSign(inner(data, "sign"));
  return forwardToken("/api/order", data, { sign, client_ip: ip(clientIp), user_agent: userAgent(agent) }, options, {
    timeoutMs: ORDER_TIMEOUT_MS,
    failure: "We couldn't reach our order system. Please try again, or email hello@smoothoptics.com.",
  });
}

/** The customer says they have paid; the answer is the order's page as it now stands. */
export function markOrderPaid(data, clientIp, options) {
  return forwardToken("/api/order/paid", data, { client_ip: ip(clientIp) }, options);
}
