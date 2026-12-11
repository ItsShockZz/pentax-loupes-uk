/**
 * /api/order-paid — the customer presses "I've paid" on /order/<token>.
 *   POST { token }
 *
 * Forwarded, signed, to the CRM with the visitor's IP address (api/_lib/order.js).
 * The CRM answers with the order's status as it now stands, which the page
 * shows in place of the old one.
 */
import { assertMethod, assertSameOrigin, clientIp, handler, readJsonBody, sendJson } from "./_lib/passport/http.js";
import { markOrderPaid } from "./_lib/order.js";

export default handler(async (req, res) => {
  assertMethod(req, "POST");
  assertSameOrigin(req);
  const data = await readJsonBody(req);
  const answer = await markOrderPaid(data, clientIp(req));
  return sendJson(res, answer.status, answer.body);
});
