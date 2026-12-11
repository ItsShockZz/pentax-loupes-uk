/**
 * /api/order-status — one order, for its private page at /order/<token>.
 *   POST { token }
 *
 * The token travels in the body, not the URL, so it stays out of logs.
 * Forwarded, signed, to the CRM with the visitor's IP address (api/_lib/order.js);
 * its answer is passed back as it is.
 */
import { assertMethod, assertSameOrigin, clientIp, handler, readJsonBody, sendJson } from "./_lib/passport/http.js";
import { fetchOrderStatus } from "./_lib/order.js";

export default handler(async (req, res) => {
  assertMethod(req, "POST");
  assertSameOrigin(req);
  const data = await readJsonBody(req);
  const answer = await fetchOrderStatus(data, clientIp(req));
  return sendJson(res, answer.status, answer.body);
});
