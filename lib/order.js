/**
 * Customer orders on smoothoptics.com/order and /order/<token>.
 *
 * We send a customer a private link to /order. The form's wording, the
 * agreement and the orders themselves live in the CRM. This site's own server
 * talks to it, so the pages stay same-origin (the CSP's connect-src 'self'
 * holds) and the CRM's address never reaches the browser:
 *
 *   GET  /api/order-form   -> CRM GET  /api/order/form    the lists, the
 *                             agreement and its ticks, relayed as they are
 *   POST /api/order        -> CRM POST /api/order         { order, client_ip,
 *                             user_agent }, signed
 *   POST /api/order-status -> CRM POST /api/order/status  { token, client_ip },
 *                             signed
 *   POST /api/order-paid   -> CRM POST /api/order/paid    { token, client_ip },
 *                             signed
 *
 * The signing, the CRM's address and the configuration are the booking page's
 * (lib/booking.js): HMAC-SHA256 over `<timestamp>.<body>` with the shared CRM
 * secret, sent as X-Pentax-Timestamp and X-Pentax-Signature.
 */
import { crmSecret } from "./passport/service.js";
import { crmOrigin, signBooking } from "./booking.js";

const FORM_TIMEOUT_MS = 8_000;
const ORDER_TIMEOUT_MS = 25_000;
const STATUS_TIMEOUT_MS = 15_000;

/** What the CRM records as the browser that signed the agreement, at most. */
export const USER_AGENT_MAX = 400;

/** An order link's token: 32 random bytes, base64url. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The fields the CRM's order form takes. Anything else is dropped here. */
export const ORDER_FIELDS = [
  "title",
  "full_name",
  "profession",
  "register",
  "register_name",
  "register_number",
  "practice_name",
  "email",
  "phone",
  "billing_line1",
  "billing_line2",
  "billing_city",
  "billing_postcode",
  "billing_country",
  "delivery_same_as_billing",
  "delivery_line1",
  "delivery_line2",
  "delivery_city",
  "delivery_postcode",
  "delivery_country",
  "invoice_to",
  "company_name",
  "company_number",
  "magnification",
  "frame_colour",
  "led_light",
  "protective_glasses",
  "notes",
  "agreement_version",
  "agreement_sha256",
  "ticks",
  "signature_name",
  "website",
  "fill_ms",
];

export { crmOrigin, signBooking as signOrder };

export function pickOrder(data) {
  const out = {};
  if (!data || typeof data !== "object") return out;
  for (const key of ORDER_FIELDS) if (Object.hasOwn(data, key) && data[key] !== undefined) out[key] = data[key];
  return out;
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

/** The form's lists, the agreement and its ticks, from the CRM. */
export async function fetchOrderForm({ fetchImpl = fetch, env = process.env } = {}) {
  const origin = crmOrigin(env);
  if (!origin) return UNCONFIGURED;
  try {
    const res = await fetchImpl(`${origin}/api/order/form`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FORM_TIMEOUT_MS),
    });
    return relay(res);
  } catch (err) {
    console.error("[order] form failed:", err.message);
    return { status: 502, body: { error: "The order form couldn't be loaded just now. Please try again in a minute." } };
  }
}

/** Forwards one order, signed, and hands back the CRM's answer as it is. */
export async function forwardOrder(
  data,
  { clientIp = "", userAgent: agent = "" } = {},
  { fetchImpl = fetch, env = process.env, now = Date.now } = {},
) {
  const payload = { order: pickOrder(data), client_ip: String(clientIp || ""), user_agent: userAgent(agent) };
  try {
    return await postSigned("/api/order", payload, { fetchImpl, env, now, timeoutMs: ORDER_TIMEOUT_MS });
  } catch (err) {
    console.error("[order] forwarding failed:", err.message);
    return {
      status: 502,
      body: { error: "We couldn't reach our order system. Please try again, or email hello@smoothoptics.com." },
    };
  }
}

function tokenFrom(data) {
  const token = data && typeof data === "object" ? data.token : undefined;
  return typeof token === "string" && TOKEN_PATTERN.test(token) ? token : null;
}

async function forwardToken(path, data, clientIp, { fetchImpl = fetch, env = process.env, now = Date.now } = {}) {
  const token = tokenFrom(data);
  if (!token) return NOT_FOUND;
  try {
    return await postSigned(path, { token, client_ip: String(clientIp || "") }, {
      fetchImpl,
      env,
      now,
      timeoutMs: STATUS_TIMEOUT_MS,
    });
  } catch (err) {
    console.error(`[order] ${path} failed:`, err.message);
    return {
      status: 502,
      body: { error: "We couldn't reach our order system just now. Please try again in a minute." },
    };
  }
}

/** An order's status, for its private page. */
export function fetchOrderStatus(data, clientIp, options) {
  return forwardToken("/api/order/status", data, clientIp, options);
}

/** The customer says they have paid; the answer is the order's new status. */
export function markOrderPaid(data, clientIp, options) {
  return forwardToken("/api/order/paid", data, clientIp, options);
}
