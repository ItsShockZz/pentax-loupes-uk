/**
 * /api/order-preview — the buyer has given their details at /order/<token>.
 *   POST { token, details: { full_name, purchase_purpose, ... } }
 *                                                (api/_lib/order.js DETAIL_FIELDS)
 *
 * Forwarded, signed, to the CRM with the visitor's IP address (api/_lib/order.js).
 * The CRM answers with the exact text they will sign, filled in with them,
 * and its SHA-256, or the fields to put right; passed back as it is.
 */
import { assertMethod, assertSameOrigin, clientIp, handler, readJsonBody, sendJson } from "./_lib/passport/http.js";
import { previewOrder } from "./_lib/order.js";

export default handler(async (req, res) => {
  assertMethod(req, "POST");
  assertSameOrigin(req);
  const data = await readJsonBody(req);
  const answer = await previewOrder(data, clientIp(req));
  return sendJson(res, answer.status, answer.body);
});
