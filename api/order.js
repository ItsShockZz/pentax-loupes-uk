/**
 * /api/order — the buyer signs their order at smoothoptics.com/order/<token>.
 *   POST { token, sign: { details, version, sha256, ticks, signature_name } }
 *                                     (api/_lib/order.js DETAIL_FIELDS, SIGN_FIELDS)
 *
 * Checked to come from this site, then forwarded, signed, to the CRM with the
 * visitor's IP address and browser user agent, which it keeps with the
 * signature as its evidence. The CRM checks the details, that the text is the
 * one it gave for them (409 text_changed with the text as it now is), the
 * four ticks and that the typed name is the buyer's, and applies the rate
 * limit. Its answer is passed back as it is, so the page shows the CRM's own
 * messages, which are the terms' own words.
 */
import { assertMethod, assertSameOrigin, clientIp, handler, readJsonBody, sendJson } from "./_lib/passport/http.js";
import { forwardOrder } from "./_lib/order.js";

export default handler(async (req, res) => {
  assertMethod(req, "POST");
  assertSameOrigin(req);
  const data = await readJsonBody(req);
  const answer = await forwardOrder(data, { clientIp: clientIp(req), userAgent: req.headers["user-agent"] });
  return sendJson(res, answer.status, answer.body);
});
