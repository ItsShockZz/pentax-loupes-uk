// Customer orders on smoothoptics.com/order and /order/<token>.
//
// The pages are this site's own (order.html + js/order.js, order-status.html
// + js/order-status.js). The form, the agreement and the orders live in the
// CRM, which this site's server reaches through /api/order-form, /api/order,
// /api/order-status and /api/order-paid (lib/order.js), signing each POST with
// the shared CRM secret. Nothing here reaches a real CRM: fetch is a stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import vm from "node:vm";
import {
  ORDER_FIELDS,
  USER_AGENT_MAX,
  fetchOrderForm,
  fetchOrderStatus,
  forwardOrder,
  markOrderPaid,
  pickOrder,
  signOrder,
} from "../lib/order.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const ENV = { CRM_WEBHOOK_URL: "https://crm.example/api/ingest/webhook", CRM_WEBHOOK_SECRET: "shared-secret" };
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";

// The order fields of the CRM's contract, in its order. Fixed: the CRM is
// built against exactly these keys.
const CONTRACT_FIELDS = [
  "title", "full_name", "profession", "register", "register_name", "register_number", "practice_name", "email", "phone",
  "billing_line1", "billing_line2", "billing_city", "billing_postcode", "billing_country",
  "delivery_same_as_billing", "delivery_line1", "delivery_line2", "delivery_city", "delivery_postcode", "delivery_country",
  "invoice_to", "company_name", "company_number",
  "magnification", "frame_colour", "led_light", "protective_glasses", "notes",
  "agreement_version", "agreement_sha256", "ticks", "signature_name",
  "website", "fill_ms",
];

function fakeCrm(reply = { status: 200, body: { ok: true } }) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

function assertSigned(call, secret = "shared-secret") {
  const body = String(call.init.body);
  const ts = call.init.headers["X-Pentax-Timestamp"];
  assert.match(ts, /^\d+$/);
  const expected = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  assert.equal(call.init.headers["X-Pentax-Signature"], expected);
  return JSON.parse(body);
}

/** Runs an api/ handler on a fake request, as Vercel and the dev server do. */
function callRoute(route, { body, headers = {} }) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(req, {
    method: "POST", url: "/api/order", query: {}, socket: { remoteAddress: "127.0.0.1" },
    headers: { host: "smoothoptics.com", "content-type": "application/json", ...headers },
  });
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      setHeader() {},
      end(text) { resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null }); },
    };
    route(req, res).catch(reject);
  });
}

/* ---- the pages ----------------------------------------------------------- */

test("/order and /order/<token> are this site's own pages, rewritten in vercel.json and the dev server", () => {
  const config = JSON.parse(read("vercel.json"));
  assert.ok(config.rewrites.some((r) => r.source === "/order" && r.destination === "/order.html"));
  assert.ok(config.rewrites.some((r) => r.source === "/order/:token" && r.destination === "/order-status.html"));
  assert.equal((config.redirects ?? []).some((r) => r.source.startsWith("/order")), false);
  const dev = read("scripts/dev-server.mjs");
  assert.match(dev, /\/order\.html/);
  assert.match(dev, /\/order-status\.html/);
});

test("the order pages are kept out of search engines and never cached", () => {
  const config = JSON.parse(read("vercel.json"));
  const headersFor = (source) => {
    const rule = config.headers.find((h) => h.source === source);
    assert.ok(rule, `a headers rule for ${source}`);
    return Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));
  };
  for (const source of ["/order", "/order/(.*)"]) {
    assert.match(headersFor(source)["X-Robots-Tag"], /noindex/);
    assert.equal(headersFor(source)["Cache-Control"], "no-store");
  }
  for (const source of ["/order.html", "/order-status.html"]) assert.match(headersFor(source)["X-Robots-Tag"], /noindex/);

  for (const page of ["order.html", "order-status.html"]) {
    assert.match(read(page), /<meta name="robots" content="noindex, nofollow" \/>/);
  }
  assert.match(read("robots.txt"), /^Disallow: \/order$/m);
  assert.doesNotMatch(read("sitemap.xml"), /\/order/);
  // Not in the menu or anywhere on the public pages: the link is sent privately.
  assert.doesNotMatch(read("index.html"), /href="\/order/);
});

test("the page scripts are valid JavaScript (a syntax error would leave the page blank)", () => {
  for (const file of ["js/order.js", "js/order-status.js"]) {
    assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }), `${file} parses`);
  }
});

test("the pages load their scripts, which fetch nothing from another site and never write HTML", () => {
  assert.match(read("order.html"), /<script src="\/js\/order\.js[^"]*" defer><\/script>/);
  assert.match(read("order.html"), /id="order"/);
  assert.match(read("order-status.html"), /<script src="\/js\/order-status\.js[^"]*" defer><\/script>/);
  assert.match(read("order-status.html"), /id="order-status"/);
  for (const file of ["js/order.js", "js/order-status.js"]) {
    const js = read(file);
    assert.doesNotMatch(js, /https?:\/\//, `${file} has no absolute URLs`);
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, `${file} never writes HTML`);
  }
});

test("no amount appears on the order pages: the invoice carries it", () => {
  for (const file of ["order.html", "js/order.js", "order-status.html", "js/order-status.js"]) {
    assert.doesNotMatch(read(file), /£|€|\bprices?\b|\bcost\b/i, file);
  }
});

test("the order page sends every field of the CRM's contract", () => {
  const js = read("js/order.js");
  for (const key of CONTRACT_FIELDS) assert.match(js, new RegExp(`\\b${key}: `), `js/order.js sends ${key}`);
  assert.match(js, /location\.assign\("\/order\/"/);
  assert.match(js, /"agreement_changed"/);
});

test("the agreement sits in a box that scrolls on its own and can be reached by keyboard", () => {
  const js = read("js/order.js");
  assert.match(js, /className: "od-agreement", tabindex: "0", role: "region", "aria-label": /);
  const css = read("css/main.css");
  assert.match(css, /\.od-agreement \{[^}]*max-height: 18rem;[^}]*white-space: pre-wrap;/);
});

test("the status page checks the token's shape and sends it in the body, never the address", () => {
  const js = read("js/order-status.js");
  assert.match(js, /\/\^\[A-Za-z0-9_-\]\{43\}\$\//);
  assert.match(js, /This link isn't valid/);
  assert.match(js, /JSON\.stringify\(\{ token: token \}\)/);
  assert.doesNotMatch(js, /\?token=|[?&]email=/);
});

test("every page loads the same version of main.css", () => {
  const pages = fs.readdirSync(new URL("../", import.meta.url)).filter((f) => f.endsWith(".html"));
  const versions = new Set();
  for (const page of pages) {
    const m = /main\.css\?v=([\w.-]+)/.exec(read(page));
    if (m) versions.add(m[1]);
  }
  assert.ok(pages.includes("order.html") && pages.includes("order-status.html"));
  assert.equal(versions.size, 1, `one main.css version, found ${[...versions].join(", ")}`);
});

/* ---- the proxies --------------------------------------------------------- */

test("the fields forwarded are exactly the CRM's order fields", () => {
  assert.deepEqual(ORDER_FIELDS, CONTRACT_FIELDS);
});

test("only the order form's own fields are forwarded; false, zero and empty answers survive", () => {
  assert.deepEqual(
    pickOrder({
      full_name: "Ada Lovelace", delivery_same_as_billing: false, protective_glasses: false, fill_ms: 0, notes: "",
      ticks: ["trial"], admin: true, status: "dispatched", client_ip: "6.6.6.6",
    }),
    { full_name: "Ada Lovelace", delivery_same_as_billing: false, protective_glasses: false, fill_ms: 0, notes: "", ticks: ["trial"] },
  );
  assert.deepEqual(pickOrder(null), {});
  assert.deepEqual(pickOrder(Object.create({ full_name: "inherited" })), {});
});

test("an order is forwarded signed over timestamp and body, with the visitor's IP and browser", async () => {
  const crm = fakeCrm({ status: 200, body: { ok: true, reference: "SO-0001", token: TOKEN } });
  const answer = await forwardOrder(
    { full_name: "Ada Lovelace", ticks: ["trial", "returns"], fill_ms: 61000, sneaky: "x" },
    { clientIp: "203.0.113.7", userAgent: "Mozilla/5.0 (iPhone)" },
    { fetchImpl: crm.fetchImpl, env: ENV, now: () => 1_800_000_000_000 },
  );
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, { ok: true, reference: "SO-0001", token: TOKEN });

  const [call] = crm.calls;
  assert.equal(call.url, "https://crm.example/api/order");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["X-Pentax-Timestamp"], "1800000000000");
  const sent = assertSigned(call);
  assert.deepEqual(sent, {
    order: { full_name: "Ada Lovelace", ticks: ["trial", "returns"], fill_ms: 61000 },
    client_ip: "203.0.113.7",
    user_agent: "Mozilla/5.0 (iPhone)",
  });
  // The exact string sent is the one that was signed.
  assert.equal(String(call.init.body), JSON.stringify(sent));
  assert.equal(call.init.headers["X-Pentax-Signature"], signOrder(String(call.init.body), "shared-secret", "1800000000000"));
});

test("a long user agent is cut to 400 characters, and a missing one is sent empty", async () => {
  const crm = fakeCrm();
  await forwardOrder({}, { clientIp: "1.2.3.4", userAgent: "x".repeat(1000) }, { fetchImpl: crm.fetchImpl, env: ENV });
  await forwardOrder({}, { clientIp: "1.2.3.4" }, { fetchImpl: crm.fetchImpl, env: ENV });
  assert.equal(USER_AGENT_MAX, 400);
  assert.equal(JSON.parse(crm.calls[0].init.body).user_agent, "x".repeat(400));
  assert.equal(JSON.parse(crm.calls[1].init.body).user_agent, "");
});

test("the CRM's own answers are passed back as they are: field errors and a changed agreement", async () => {
  const invalid = fakeCrm({ status: 400, body: { error: "Please check the form.", fields: { email: "Enter a valid email" } } });
  const a = await forwardOrder({}, { clientIp: "1.2.3.4" }, { fetchImpl: invalid.fetchImpl, env: ENV });
  assert.equal(a.status, 400);
  assert.equal(a.body.fields.email, "Enter a valid email");

  const changed = {
    error: "The agreement has changed.",
    code: "agreement_changed",
    agreement: { version: "2", title: "Trial agreement", text: "New text", sha256: "abc" },
    ticks: [{ key: "trial", label: "I agree" }],
  };
  const b = await forwardOrder({}, { clientIp: "1.2.3.4" }, { fetchImpl: fakeCrm({ status: 409, body: changed }).fetchImpl, env: ENV });
  assert.equal(b.status, 409);
  assert.deepEqual(b.body, changed);
});

test("the form comes from the CRM's form endpoint, relayed as it is", async () => {
  const form = { titles: ["Dr"], agreement: { version: "1", title: "T", text: "x", sha256: "s" }, ticks: [] };
  const crm = fakeCrm({ status: 200, body: form });
  const answer = await fetchOrderForm({ fetchImpl: crm.fetchImpl, env: ENV });
  assert.equal(crm.calls[0].url, "https://crm.example/api/order/form");
  assert.equal(crm.calls[0].init.method, undefined);
  assert.deepEqual(answer, { status: 200, body: form });
});

test("status and paid forward { token, client_ip } to their own CRM endpoints, signed", async () => {
  const order = { reference: "SO-0001", status: "submitted", status_label: "Submitted" };
  for (const [fn, path] of [[fetchOrderStatus, "/api/order/status"], [markOrderPaid, "/api/order/paid"]]) {
    const crm = fakeCrm({ status: 200, body: order });
    const answer = await fn({ token: TOKEN, extra: "dropped" }, "203.0.113.9", { fetchImpl: crm.fetchImpl, env: ENV });
    assert.deepEqual(answer, { status: 200, body: order });
    assert.equal(crm.calls[0].url, `https://crm.example${path}`);
    assert.deepEqual(assertSigned(crm.calls[0]), { token: TOKEN, client_ip: "203.0.113.9" });
  }
});

test("an unknown order's 404 from the CRM is passed back", async () => {
  const crm = fakeCrm({ status: 404, body: { error: "We couldn't find that order." } });
  const answer = await fetchOrderStatus({ token: TOKEN }, "1.2.3.4", { fetchImpl: crm.fetchImpl, env: ENV });
  assert.equal(answer.status, 404);
});

test("a token that isn't the shape of an order link never reaches the CRM", async () => {
  for (const data of [{}, { token: "short" }, { token: `${TOKEN}x` }, { token: "a".repeat(42) + "/" }, { token: [TOKEN] }]) {
    const crm = fakeCrm();
    const answer = await markOrderPaid(data, "1.2.3.4", { fetchImpl: crm.fetchImpl, env: ENV });
    assert.equal(answer.status, 404);
    assert.equal(crm.calls.length, 0);
  }
});

test("without the CRM settings, every order endpoint answers 503 and offers the email address", async () => {
  const fetchImpl = fakeCrm().fetchImpl;
  const answers = [
    await fetchOrderForm({ fetchImpl, env: {} }),
    await forwardOrder({}, { clientIp: "1.2.3.4" }, { fetchImpl, env: {} }),
    await forwardOrder({}, { clientIp: "1.2.3.4" }, { fetchImpl, env: { CRM_WEBHOOK_URL: "https://crm.example" } }),
    await fetchOrderStatus({ token: TOKEN }, "1.2.3.4", { fetchImpl, env: {} }),
    await markOrderPaid({ token: TOKEN }, "1.2.3.4", { fetchImpl, env: {} }),
  ];
  for (const answer of answers) {
    assert.equal(answer.status, 503);
    assert.match(answer.body.error, /hello@smoothoptics\.com/);
  }
});

test("a CRM that cannot be reached is a clear error, not a crash", async () => {
  const failing = async () => { throw new Error("connect ECONNREFUSED"); };
  assert.equal((await fetchOrderForm({ fetchImpl: failing, env: ENV })).status, 502);
  assert.equal((await forwardOrder({}, {}, { fetchImpl: failing, env: ENV })).status, 502);
  assert.equal((await fetchOrderStatus({ token: TOKEN }, "1.2.3.4", { fetchImpl: failing, env: ENV })).status, 502);
  const garbled = async () => new Response("<html>oops</html>", { status: 500 });
  assert.equal((await markOrderPaid({ token: TOKEN }, "1.2.3.4", { fetchImpl: garbled, env: ENV })).status, 502);
});

test("the order endpoints refuse a post from another site before forwarding anything", async () => {
  for (const name of ["order", "order-status", "order-paid"]) {
    const route = (await import(`../api/${name}.js`)).default;
    const answer = await callRoute(route, { body: { token: TOKEN }, headers: { origin: "https://evil.example" } });
    assert.equal(answer.status, 403, `/api/${name}`);
  }
});

test("/api/order puts the visitor's IP and user agent in the signed envelope", async () => {
  const saved = { fetch: globalThis.fetch, url: process.env.CRM_BOOKING_URL, secret: process.env.CRM_WEBHOOK_SECRET };
  const crm = fakeCrm({ status: 200, body: { ok: true, reference: "SO-0002", token: TOKEN } });
  process.env.CRM_BOOKING_URL = "https://crm.example";
  process.env.CRM_WEBHOOK_SECRET = "route-secret";
  globalThis.fetch = crm.fetchImpl;
  try {
    const route = (await import("../api/order.js")).default;
    const answer = await callRoute(route, {
      body: { full_name: "Ada Lovelace", admin: true },
      headers: {
        origin: "https://smoothoptics.com",
        "x-forwarded-for": "198.51.100.4, 10.0.0.1",
        "user-agent": `Mozilla/5.0 ${"y".repeat(500)}`,
      },
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.token, TOKEN);
    const sent = assertSigned(crm.calls[0], "route-secret");
    assert.deepEqual(sent.order, { full_name: "Ada Lovelace" });
    assert.equal(sent.client_ip, "198.51.100.4");
    assert.equal(sent.user_agent.length, 400);
    assert.ok(sent.user_agent.startsWith("Mozilla/5.0 "));
  } finally {
    globalThis.fetch = saved.fetch;
    for (const [key, value] of [["CRM_BOOKING_URL", saved.url], ["CRM_WEBHOOK_SECRET", saved.secret]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("the privacy notice covers orders, the registration check and the signature record", () => {
  const privacy = read("privacy.html");
  assert.match(privacy, /<h2>Ordering your loupes<\/h2>/);
  assert.match(privacy, /registration number/);
  assert.match(privacy, /registered clinician/);
  assert.match(privacy, /delivery address/);
  assert.match(privacy, /company number/);
  assert.match(privacy, /IP address and your browser's user agent/);
  assert.match(privacy, /exact version of the agreement/);
  assert.match(privacy, /fingerprint of its text/);
  assert.match(privacy, /lawful basis for all of this is the contract/);
  assert.match(privacy, /Last updated: 10 December 2026/);
});
