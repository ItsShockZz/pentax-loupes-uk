/**
 * /api/order-form — what smoothoptics.com/order needs to draw the form: the
 * lists to choose from, the agreement and its ticks, and the notice, fetched
 * from the CRM on each request (lib/order.js) and relayed as they are. Never
 * cached: a new version of the agreement must reach the next customer.
 */
import { assertMethod, handler, sendJson } from "../lib/passport/http.js";
import { fetchOrderForm } from "../lib/order.js";

export default handler(async (req, res) => {
  assertMethod(req, "GET");
  const answer = await fetchOrderForm();
  return sendJson(res, answer.status, answer.body);
});
