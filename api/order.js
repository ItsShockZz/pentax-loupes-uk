/**
 * /api/order — a customer's order and signed trial agreement from
 * smoothoptics.com/order.
 *   POST { title, full_name, ..., agreement_version, agreement_sha256, ticks,
 *          signature_name, website, fill_ms }   (lib/order.js ORDER_FIELDS)
 *
 * Checked to come from this site, then forwarded, signed, to the CRM with the
 * visitor's IP address and browser user agent, which it keeps with the
 * signature as evidence of the agreement. The CRM validates every field,
 * checks the signature matches the name and that the agreement is the current
 * version, and applies the spam checks and the rate limit. Its answer is
 * passed back as it is, so the page shows the CRM's own messages.
 */
import { assertMethod, assertSameOrigin, clientIp, handler, readJsonBody, sendJson } from "../lib/passport/http.js";
import { forwardOrder } from "../lib/order.js";

export default handler(async (req, res) => {
  assertMethod(req, "POST");
  assertSameOrigin(req);
  const data = await readJsonBody(req);
  const answer = await forwardOrder(data, { clientIp: clientIp(req), userAgent: req.headers["user-agent"] });
  return sendJson(res, answer.status, answer.body);
});
