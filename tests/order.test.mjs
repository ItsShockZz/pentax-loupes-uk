// Customer orders at smoothoptics.com/order/<token>, the private link staff
// send once they have prepared the order in the CRM.
//
// The page is this site's own (order-status.html + js/order-status.js); /order
// (order.html) only explains how ordering works. The terms, the orders and
// their pages live in the CRM, which this site's server reaches through
// /api/order-status, /api/order-preview, /api/order and /api/order-paid
// (api/_lib/order.js), signing each POST with the shared CRM secret. Nothing here
// reaches a real CRM: fetch is a stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import vm from "node:vm";
import { PRIVATE_RE } from "./private-terms.mjs";
import {
  DETAIL_FIELDS,
  SIGN_FIELDS,
  USER_AGENT_MAX,
  fetchOrderStatus,
  forwardOrder,
  markOrderPaid,
  pickDetails,
  pickSign,
  previewOrder,
  signOrder,
} from "../api/_lib/order.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const ENV = { CRM_WEBHOOK_URL: "https://crm.example/api/ingest/webhook", CRM_WEBHOOK_SECRET: "shared-secret" };
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";

// The buyer's details of the CRM's contract (src/lib/orders/form.ts
// detailsSchema), in its order. Fixed: the CRM is built against exactly these.
const CONTRACT_DETAILS = [
  "full_name", "purchase_purpose", "invoice_addressed_to", "email", "phone",
  "home_line1", "home_line2", "home_city", "home_postcode",
  "delivery_same_as_home", "delivery_line1", "delivery_line2", "delivery_city", "delivery_postcode",
];

const DETAILS = {
  full_name: "Ada Lovelace", purchase_purpose: "work", invoice_addressed_to: "", email: "ada@example.com", phone: "07700 900123",
  home_line1: "1 High Street", home_line2: "", home_city: "Leeds", home_postcode: "LS1 1AA", delivery_same_as_home: true,
  delivery_line1: "", delivery_line2: "", delivery_city: "", delivery_postcode: "",
};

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

test("the order pages and the terms PDF are kept out of search engines, and the pages never cached", () => {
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
  for (const source of ["/order.html", "/order-status.html", "/legal/(.*)"]) assert.match(headersFor(source)["X-Robots-Tag"], /noindex/);

  for (const page of ["order.html", "order-status.html"]) {
    assert.match(read(page), /<meta name="robots" content="noindex, nofollow" \/>/);
  }
  assert.match(read("order-status.html"), /<meta name="referrer" content="no-referrer" \/>/);
  assert.match(read("robots.txt"), /^Disallow: \/order$/m);
  assert.doesNotMatch(read("sitemap.xml"), /\/order|\/legal/);
  // Not in the menu or anywhere on the public pages: the link is sent privately.
  assert.doesNotMatch(read("index.html"), /href="\/order|href="\/legal/);
});

test("the public /order page has no form, no prices and no script: orders come by private link", () => {
  const html = read("order.html");
  assert.doesNotMatch(html, /<script|<form|<input/);
  assert.doesNotMatch(html, /[£€]\s?\d|\d\s?(GBP|pounds)/i);
  assert.match(html, /email you a private\s+link/);
  assert.match(html, /Terms and Conditions of Sale\s+\(14-day trial\)/);
  assert.doesNotMatch(html, /agreement|contract/i);
  assert.equal(fs.existsSync(new URL("../js/order.js", import.meta.url)), false);
  assert.equal(fs.existsSync(new URL("../api/order-form.js", import.meta.url)), false);
});

test("the page script is valid JavaScript (a syntax error would leave the page blank)", () => {
  assert.doesNotThrow(() => new vm.Script(read("js/order-status.js"), { filename: "js/order-status.js" }));
});

test("the page loads its script, which fetches nothing from another site and never writes HTML", () => {
  assert.match(read("order-status.html"), /<script src="\/js\/order-status\.js[^"]*" defer><\/script>/);
  assert.match(read("order-status.html"), /id="order-status"/);
  const js = read("js/order-status.js");
  assert.doesNotMatch(js, /https?:\/\//);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  // cookies.html promises the site writes no browser storage.
  assert.doesNotMatch(js, /sessionStorage|localStorage|document\.cookie/);
});

test("no amount is written into a page: every one is the CRM's, for this order", () => {
  for (const file of ["order.html", "order-status.html", "js/order-status.js"]) assert.doesNotMatch(read(file), /[£€]\s?\d/, file);
});

test("the page checks the token's shape and sends it in the body, never the address", () => {
  const js = read("js/order-status.js");
  assert.match(js, /\/\^\[A-Za-z0-9_-\]\{43\}\$\//);
  assert.match(js, /This link isn't valid/);
  assert.match(js, /post\("\/api\/order-status", \{ token: token \}\)/);
  assert.match(js, /post\("\/api\/order-preview", \{ token: token, details: given \}\)/);
  assert.match(js, /post\("\/api\/order", \{\s+token: token,\s+sign: \{/);
  assert.match(js, /post\("\/api\/order-paid", \{ token: token \}\)/);
  assert.doesNotMatch(js, /\?token=|[?&]email=/);
});

test("the details asked for are the order summary's, with the CEO's labels, and nothing pre-chosen", () => {
  const js = read("js/order-status.js");
  for (const key of CONTRACT_DETAILS) assert.match(js, new RegExp(`\\b${key}: `), `js/order-status.js sends ${key}`);
  for (const text of [
    '"Invoice addressed to (practice or company, for your records)"',
    "You remain the buyer and personally owe the price.",
    '"Buying for"',
    '"My work as a dental professional"',
    '"Personal use"',
    "For courier updates only.",
    "Required for legal notices and court papers (clause 12.3).",
    "Someone aged 18 or over must sign. Reception staff count.",
    '"Delivery address (UK)"',
  ]) assert.ok(js.includes(text), text);
  // No buyer type, company, register, billing address or light (changes 5, 7, 8, 10).
  assert.doesNotMatch(js, /\bregister(_|\b)|billing|company_number|light_interest|led_light|guarantee|title: valueOf/);
  // The radio buttons start unchosen: none is checked when drawn.
  assert.doesNotMatch(js, /type: "radio"[^}]*checked: true/);
});

test("the text to sign is shown in the terms' order, with the PDF, the Edit link and the privacy link", () => {
  const js = read("js/order-status.js");
  const at = (s) => { const i = js.indexOf(s); assert.ok(i >= 0, s); return i; };
  const order = [
    "markup(doc.summary, 2)",
    "markup(doc.terms, 3)",
    "markup(doc.annex, 2)",
    "markup(doc.key_terms, 2)",
    "doc.ticks_heading",
    "doc.signature_heading",
    "doc.field_label",
    "doc.above_button",
    "signButton,",
  ].map(at);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(js, /"Edit your details"/);
  assert.match(js, /"Download PDF"/);
  // Every version anyone signed keeps its PDF; SO-TCS-1.1 (11 December 2026) is the one offered now.
  for (const version of ["1.0", "1.1"]) {
    assert.match(js, new RegExp(`"SO-TCS-${version.replace(".", "\\.")}": "/legal/terms-of-sale-SO-TCS-${version.replace(".", "\\.")}\\.pdf"`));
    assert.ok(fs.statSync(new URL(`../legal/terms-of-sale-SO-TCS-${version}.pdf`, import.meta.url)).size > 10_000);
    assert.match(read(`legal/terms-of-sale-SO-TCS-${version}.pdf`).slice(0, 5), /^%PDF-/);
  }
  assert.match(js, /PRIVACY_URL = "\/privacy\.html"/);
  // The terms scroll in their own box, reachable by keyboard; the annex and the key terms sit outside it.
  assert.match(js, /className: "od-agreement od-doc", tabindex: "0", role: "region"/);
  assert.match(read("css/main.css"), /\.od-agreement\.od-doc \{ white-space: normal; max-height: 24rem; \}/);
});

test("the button is inactive until every box is ticked and a name typed, and says what is missing in the terms' words", () => {
  const js = read("js/order-status.js");
  assert.match(js, /tickInputs\.every\(function \(input\) \{ return input\.checked; \}\) && String\(nameInput\.value \|\| ""\)\.trim\(\) !== ""/);
  assert.match(js, /signButton\.setAttribute\("aria-disabled", ready && !state\.busy \? "false" : "true"\)/);
  assert.match(js, /errors\.missingTick/);
  assert.match(js, /errors\.nameMismatch/);
  assert.match(js, /sameName\(typed, state\.details\.full_name\)/);
  // The ticks are drawn unticked, every time.
  assert.doesNotMatch(js, /name: "ticks"[^}]*checked/);
});

test("signing sends back the text's version and SHA-256, and shows the new text if it changed", () => {
  const js = read("js/order-status.js");
  assert.match(js, /version: doc\.version,\s+sha256: doc\.sha256,/);
  assert.match(js, /data\.code === "text_changed" && data\.document/);
  assert.match(js, /showSign\(data\.document, typed\)/);
  assert.match(js, /data\.code === "already_signed"/);
});

test("the order page shows states 1, 2, 3 and 13 in the CEO's words, with Copy buttons and I've paid", () => {
  const js = read("js/order-status.js");
  for (const text of [
    "Thank you. Your order is in.",
    "If you didn't sign them, or anything is wrong, reply to that email and don't pay.",
    "Next: we email you the deposit invoice. Please pay the deposit within 7 days of the invoice date.",
    '"Deposit invoice sent: "',
    "Type the account name exactly as shown. Our bank details will not change during your order.",
    "It isn't proof of payment: your payment counts when it reaches our account.",
    "You can cancel free of charge at any time before we send your loupes. Just email ",
    "We'll check our account and email you when the money has reached us. If we can't find it, we'll email you.",
    " reached us on ",
    "This is an estimate, and we'll tell you if it changes.",
    "This order has been cancelled.",
    "If this is a surprise, email ",
    '"I\'ve paid"',
  ]) assert.ok(js.includes(text), text);
  for (const what of ['"Account name"', '"Sort code"', '"Account number"', '"Payment reference"']) assert.ok(js.includes(what), what);
  assert.match(js, /String\(v\.footer \|\| ""\)/);
  assert.match(js, /SUPPORT_EMAIL = "support@smoothoptics\.com"/);
  // No phone number and no "call us" anywhere on the page (D14).
  assert.doesNotMatch(js + read("order-status.html"), /call us|\+44|\b0\d{3,4}\s?\d{3}\s?\d{3,4}\b/i);
  // The only mention of interest is state 11's "We don't claim interest." (status.md).
  assert.doesNotMatch(js.replace("We don't claim interest.", ""), /interest/i);
});

test("the order page draws states 4 to 12 in status.md's words", () => {
  const js = read("js/order-status.js");
  for (const [n, label] of [
    [4, "On the way"], [5, "In your trial"], [6, "Return notice received"], [7, "Return label sent"], [8, "Return received"],
    [9, "Returned and refunded"], [10, "Trial ended"], [11, "Payment overdue"], [12, "Paid in full"],
  ]) assert.match(js, new RegExp(`${n}: "${label}"`), `state ${n}`);
  for (const text of [
    "Your loupes are on their way. Track them: ",
    "Someone aged 18 or over must sign for them (reception staff count).",
    "Your trial ends at midnight (UK time) at the end of ",
    "If the delivery date looks wrong, tell us within 2 working days of our delivery email.",
    "Keeping them? Do nothing. The balance of ",
    "saying you're returning them. Please include your order reference, ",
    "Not sure? Send a return notice to be safe. If you then decide to keep them, email us before you post them.",
    "A fault? Email us with photos before your trial ends. Your trial pauses while we look into it.",
    "Your trial is paused while we deal with the fault you reported on ",
    "We received your return notice, sent on ",
    "We'll email you a prepaid return label within 2 working days.",
    "We emailed your prepaid label on ",
    "If you are a consumer, you have until at least 14 days after the day you told us you were cancelling.",
    "Use only our label, and don't send the loupes to our registered office.",
    "(clauses 7.1(c), 8.4 and 14.2(b) of your terms)",
    "We'll check them and email you the result within 5 working days.",
    "If we need to make a deduction, we'll email you our photos and the costs first.",
    "Thank you for trying PENTAX loupes.",
    "If you sent us a return notice before then, you don't need to do anything: we'll update this page within 1 working day.",
    "We email you the balance invoice by the end of the next working day.",
    "Pay to the same account, with the same reference, ",
    "Thank you. We'll email you when the payment reaches us.",
    "and we haven't received it yet.",
    "Clause 11 of your terms explains what happens if a payment stays unpaid.",
    "Paid in full. Thank you: the loupes are yours.",
    "please don't post anything until we reply.",
  ]) assert.ok(js.includes(text), text);
  // Links the CRM gives (tracking, the return label) open only if https, apart from this page.
  assert.match(js, /\/\^https:\\\/\\\/\//);
  assert.match(js, /rel: "noopener noreferrer"/);
  // The balance is paid the same way as the deposit, with "I've paid" until it is pressed.
  assert.match(js, /payBlock\(v, due\)/);
  assert.match(js, /if \(v\.balance_marked_paid\)/);
});

test("the order page words a consumer's value claim (clause 14.2(b)) as a claim, never as a keep day or a balance", () => {
  const js = read("js/order-status.js");
  assert.match(js, /VALUE_CLAIM_LABELS = \{ 10: "Loupes not returned", 11: "Payment overdue", 12: "Paid" \}/);
  const start = js.indexOf("if (v.value_claim && v.state === 10)");
  assert.ok(start > 0);
  const claim = js.slice(start, js.indexOf("} else if (v.state === 11)", start));
  assert.ok(claim.includes("Under clause 14.2(b) of your terms, we are claiming their value"));
  assert.ok(claim.includes("we drop this claim and deal with them under clause 9"));
  assert.doesNotMatch(claim, /balance|keep day|loupes are yours/i);
  const paid = js.slice(js.indexOf("case 12:"), js.indexOf("Paid in full. Thank you: the loupes are yours."));
  assert.ok(paid.includes("settles our claim for the value of the loupes (clause 14.2(b) of your terms)"));
  assert.doesNotMatch(paid, /warranty|loupes are yours/i);
  // Paid the full price early and not returned in time: closed under 14.2(b), nothing more owed.
  assert.ok(paid.includes("if (v.value_settled_early)"));
  // ... with the consumer's 14.2(b) rights: a lower value, and a late return refunded under clause 9.
  assert.ok(paid.includes("Under clause 14.2(b) of your terms we may claim their value: the price, unless you show us it was lower."));
  assert.ok(paid.includes("If you think their value was lower, reply to our email. "));
  assert.ok(paid.includes("If the loupes still reach us, we drop the claim and refund under clause 9 of your terms."));
  assert.ok(paid.includes("refund the difference, \" + gbp(v.value_refund) + \", to the account your deposit came from within 14 days"));
  // Overdue: the claim is still dropped if the loupes come back first (clause 14.2(b)).
  const overdue = js.slice(js.indexOf("} else if (v.state === 11)"), js.indexOf("} else if (v.balance_received_date)"));
  assert.ok(overdue.includes("if (v.value_claim)"));
  assert.ok(overdue.includes("we drop this claim and deal with them under clause 9 of your terms (clause 14.2(b))"));
  // The amounts: the value claimed and the deposit kept towards it, never a balance.
  assert.ok(js.includes("Deposit (kept towards the claim) "));
  assert.ok(js.includes("Value claimed "));
  // The keep day may be today or later (routes (b) and (e) in the trial): never "was".
  assert.ok(js.includes("Your keep day is "));
  assert.ok(!js.includes("Your keep day was "));
  // From Reminder 1 the balance may be paid early (clause 7.2), with "I've paid".
  assert.match(js, /if \(v\.balance_payable && !v\.balance_received_date\)/);
  assert.ok(js.includes("Paying early doesn't end your trial"));
});

test("the order page never asks a buyer who paid in full early for the balance (states 7 and 10)", () => {
  const js = read("js/order-status.js");
  const seven = js.slice(js.indexOf("function state7(v)"), js.indexOf("function balanceState(v)"));
  assert.ok(seven.includes("v.balance_received_date"));
  assert.ok(seven.includes("you have already paid the full price (your balance reached us on "));
  // The business wording (7.1(c)) only for a business buyer; a consumer keeps their 14.2(b) rights.
  assert.ok(seven.includes("the loupes are yours: we keep what you paid and the order is closed (clauses 7.1(c) and 8.4 of your terms)."));
  assert.ok(seven.includes("v.consumer"));
  assert.ok(seven.includes("we may keep what you paid as their value (clause 14.2(b) of your terms): \" + PAID_CLAIM_RIGHTS"));
  assert.ok(js.includes('var PAID_CLAIM_RIGHTS = "the price, unless you show us it was lower. If you think it was, reply to our email. If the loupes still reach us, we drop the claim and refund under clause 9 of your terms.";'));
  // Every promise of a refund keeps the damage condition (clauses 9.4 to 9.6): states 5, 6, 7 and 10.
  assert.ok(js.includes('var REFUND_ALL = "we refund everything you paid, less any deduction for damage we email you about first (clauses 9.4 to 9.6 of your terms)";'));
  assert.doesNotMatch(js, /refund everything you paid(\.|"|\))/);
  assert.doesNotMatch(js, /we refund everything you paid \(clause 9\.4/);
  const ten = js.slice(js.indexOf("} else if (v.balance_received_date)"), js.indexOf("} else if (v.keep_day)"));
  assert.ok(ten.includes("the loupes are yours, and nothing more is owed."));
  assert.doesNotMatch(ten, /payBlock|paidPart|is due on/);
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

test("the details forwarded are exactly the CRM's", () => {
  assert.deepEqual(DETAIL_FIELDS, CONTRACT_DETAILS);
  assert.deepEqual(SIGN_FIELDS, ["version", "sha256", "ticks", "signature_name"]);
});

test("only the order's own fields are forwarded; false and empty answers survive", () => {
  assert.deepEqual(
    pickDetails({ ...DETAILS, delivery_same_as_home: false, admin: true, price: 1, status: "dispatched", client_ip: "6.6.6.6" }),
    { ...DETAILS, delivery_same_as_home: false },
  );
  assert.deepEqual(pickDetails(null), {});
  assert.deepEqual(pickDetails(Object.create({ full_name: "inherited" })), {});
  assert.deepEqual(
    pickSign({ version: "SO-TCS-1.0", sha256: "a".repeat(64), ticks: ["agree_terms"], signature_name: "Ada", price: 1, details: { full_name: "Ada", price: 1 } }),
    { version: "SO-TCS-1.0", sha256: "a".repeat(64), ticks: ["agree_terms"], signature_name: "Ada", details: { full_name: "Ada" } },
  );
  assert.deepEqual(pickSign(null), { details: {} });
});

test("a signature is forwarded signed over timestamp and body, with the visitor's IP and browser", async () => {
  const crm = fakeCrm({ status: 200, body: { ok: true, reference: "SO4KQ7ZM" } });
  const sign = { details: DETAILS, version: "SO-TCS-1.0", sha256: "b".repeat(64), ticks: ["agree_terms"], signature_name: "Ada Lovelace" };
  const answer = await forwardOrder(
    { token: TOKEN, sign: { ...sign, sneaky: "x" }, price: 1 },
    { clientIp: "203.0.113.7", userAgent: "Mozilla/5.0 (iPhone)" },
    { fetchImpl: crm.fetchImpl, env: ENV, now: () => 1_800_000_000_000 },
  );
  assert.deepEqual(answer, { status: 200, body: { ok: true, reference: "SO4KQ7ZM" } });

  const [call] = crm.calls;
  assert.equal(call.url, "https://crm.example/api/order");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["X-Pentax-Timestamp"], "1800000000000");
  const sent = assertSigned(call);
  assert.deepEqual(sent, { token: TOKEN, sign, client_ip: "203.0.113.7", user_agent: "Mozilla/5.0 (iPhone)" });
  // The exact string sent is the one that was signed.
  assert.equal(String(call.init.body), JSON.stringify(sent));
  assert.equal(call.init.headers["X-Pentax-Signature"], signOrder(String(call.init.body), "shared-secret", "1800000000000"));
});

test("a long user agent is cut to 400 characters, and a missing one is sent empty", async () => {
  const crm = fakeCrm();
  await forwardOrder({ token: TOKEN }, { clientIp: "1.2.3.4", userAgent: "x".repeat(1000) }, { fetchImpl: crm.fetchImpl, env: ENV });
  await forwardOrder({ token: TOKEN }, { clientIp: "1.2.3.4" }, { fetchImpl: crm.fetchImpl, env: ENV });
  assert.equal(USER_AGENT_MAX, 400);
  assert.equal(JSON.parse(crm.calls[0].init.body).user_agent, "x".repeat(400));
  assert.equal(JSON.parse(crm.calls[1].init.body).user_agent, "");
});

test("the preview forwards the token and the details only, signed, to the CRM's preview", async () => {
  const doc = { version: "SO-TCS-1.0", sha256: "c".repeat(64), summary: "## Your order summary" };
  const crm = fakeCrm({ status: 200, body: { ok: true, document: doc } });
  const answer = await previewOrder({ token: TOKEN, details: { ...DETAILS, price: 1 }, sign: {} }, "203.0.113.9", { fetchImpl: crm.fetchImpl, env: ENV });
  assert.deepEqual(answer, { status: 200, body: { ok: true, document: doc } });
  assert.equal(crm.calls[0].url, "https://crm.example/api/order/preview");
  assert.deepEqual(assertSigned(crm.calls[0]), { token: TOKEN, details: DETAILS, client_ip: "203.0.113.9" });
});

test("the CRM's own answers are passed back as they are: field errors, changed text, already signed", async () => {
  const invalid = fakeCrm({ status: 400, body: { error: "Please check the highlighted fields.", fields: { email: "Enter a valid email address" } } });
  const a = await previewOrder({ token: TOKEN, details: {} }, "1.2.3.4", { fetchImpl: invalid.fetchImpl, env: ENV });
  assert.equal(a.status, 400);
  assert.equal(a.body.fields.email, "Enter a valid email address");

  for (const body of [
    { error: "Changed", code: "text_changed", document: { version: "SO-TCS-1.0", sha256: "d".repeat(64) } },
    { error: "This order has already been signed.", code: "already_signed" },
  ]) {
    const answer = await forwardOrder({ token: TOKEN, sign: {} }, {}, { fetchImpl: fakeCrm({ status: 409, body }).fetchImpl, env: ENV });
    assert.deepEqual(answer, { status: 409, body });
  }
});

test("status and paid forward { token, client_ip } to their own CRM endpoints, signed", async () => {
  const view = { stage: "status", state: 1, reference: "SO4KQ7ZM" };
  for (const [fn, path] of [[fetchOrderStatus, "/api/order/status"], [markOrderPaid, "/api/order/paid"]]) {
    const crm = fakeCrm({ status: 200, body: view });
    const answer = await fn({ token: TOKEN, extra: "dropped" }, "203.0.113.9", { fetchImpl: crm.fetchImpl, env: ENV });
    assert.deepEqual(answer, { status: 200, body: view });
    assert.equal(crm.calls[0].url, `https://crm.example${path}`);
    assert.deepEqual(assertSigned(crm.calls[0]), { token: TOKEN, client_ip: "203.0.113.9" });
  }
});

test("an unknown order's 404 from the CRM is passed back", async () => {
  const crm = fakeCrm({ status: 404, body: { error: "We couldn't find this order." } });
  const answer = await fetchOrderStatus({ token: TOKEN }, "1.2.3.4", { fetchImpl: crm.fetchImpl, env: ENV });
  assert.equal(answer.status, 404);
});

test("a token that isn't the shape of an order link never reaches the CRM", async () => {
  for (const fn of [markOrderPaid, fetchOrderStatus, previewOrder, (d, ip, o) => forwardOrder(d, { clientIp: ip }, o)]) {
    for (const data of [{}, { token: "short" }, { token: `${TOKEN}x` }, { token: "a".repeat(42) + "/" }, { token: [TOKEN] }]) {
      const crm = fakeCrm();
      const answer = await fn(data, "1.2.3.4", { fetchImpl: crm.fetchImpl, env: ENV });
      assert.equal(answer.status, 404);
      assert.equal(crm.calls.length, 0);
    }
  }
});

test("without the CRM settings, every order endpoint answers 503 and offers the email address", async () => {
  const fetchImpl = fakeCrm().fetchImpl;
  const answers = [
    await forwardOrder({ token: TOKEN }, { clientIp: "1.2.3.4" }, { fetchImpl, env: {} }),
    await forwardOrder({ token: TOKEN }, { clientIp: "1.2.3.4" }, { fetchImpl, env: { CRM_WEBHOOK_URL: "https://crm.example" } }),
    await previewOrder({ token: TOKEN }, "1.2.3.4", { fetchImpl, env: {} }),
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
  assert.equal((await forwardOrder({ token: TOKEN }, {}, { fetchImpl: failing, env: ENV })).status, 502);
  assert.equal((await previewOrder({ token: TOKEN }, "1.2.3.4", { fetchImpl: failing, env: ENV })).status, 502);
  assert.equal((await fetchOrderStatus({ token: TOKEN }, "1.2.3.4", { fetchImpl: failing, env: ENV })).status, 502);
  const garbled = async () => new Response("<html>oops</html>", { status: 500 });
  assert.equal((await markOrderPaid({ token: TOKEN }, "1.2.3.4", { fetchImpl: garbled, env: ENV })).status, 502);
});

test("the order endpoints refuse a post from another site before forwarding anything", async () => {
  for (const name of ["order", "order-preview", "order-status", "order-paid"]) {
    const route = (await import(`../api/${name}.js`)).default;
    const answer = await callRoute(route, { body: { token: TOKEN }, headers: { origin: "https://evil.example" } });
    assert.equal(answer.status, 403, `/api/${name}`);
  }
});

test("/api/order puts the visitor's IP and user agent in the signed envelope", async () => {
  const saved = { fetch: globalThis.fetch, url: process.env.CRM_BOOKING_URL, secret: process.env.CRM_WEBHOOK_SECRET };
  const crm = fakeCrm({ status: 200, body: { ok: true, reference: "SO4KQ7ZM" } });
  process.env.CRM_BOOKING_URL = "https://crm.example";
  process.env.CRM_WEBHOOK_SECRET = "route-secret";
  globalThis.fetch = crm.fetchImpl;
  try {
    const route = (await import("../api/order.js")).default;
    const answer = await callRoute(route, {
      body: { token: TOKEN, sign: { signature_name: "Ada Lovelace", admin: true }, admin: true },
      headers: {
        origin: "https://smoothoptics.com",
        "x-forwarded-for": "198.51.100.4, 10.0.0.1",
        "user-agent": `Mozilla/5.0 ${"y".repeat(500)}`,
      },
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.reference, "SO4KQ7ZM");
    const sent = assertSigned(crm.calls[0], "route-secret");
    assert.deepEqual(sent.sign, { signature_name: "Ada Lovelace", details: {} });
    assert.equal(sent.token, TOKEN);
    assert.equal(sent.admin, undefined);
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

test("the privacy notice covers orders, the signing record, who it is shared with and the 7 years it is kept", () => {
  const privacy = read("privacy.html");
  assert.match(privacy, /<h2>Ordering your loupes<\/h2>/);
  assert.match(privacy, /home address/);
  assert.match(privacy, /delivery address/);
  assert.match(privacy, /address the invoice to/);
  assert.match(privacy, /your work as a dental professional or for personal use/);
  assert.match(privacy, /signing record/);
  assert.match(privacy, /IP address and your browser's user agent/);
  assert.match(privacy, /order summary you signed, with the price, the deposit and the balance/);
  assert.match(privacy, /exact version of the terms/);
  assert.match(privacy, /SHA-256/);
  assert.match(privacy, /debt collection agency, our solicitor and the court/);
  assert.match(privacy, /7 years after the end of the financial year in which your order, or any dispute about it, ends/);
  assert.match(privacy, /lawful basis for all of this is the contract/);
  const ordering = privacy.slice(privacy.indexOf("<h2>Ordering your loupes</h2>"), privacy.indexOf("<h2>Cookies and tracking</h2>"));
  assert.doesNotMatch(ordering, /registration number|LED light|billing address/);
  assert.match(privacy, /Last updated: 10 December 2026/);
});

test("the order page confirms a return notice withdrawn while the trial is paused: never 'post them'", () => {
  const js = read("js/order-status.js");
  const fn = js.slice(js.indexOf("function withdrawnState(v)"), js.indexOf("function state5(v)"));
  assert.ok(fn.includes("that you're keeping your loupes, so your return notice is withdrawn. Please don't post them back."));
  assert.ok(fn.includes("That is your keep day (clause 7.1(e) of your terms)"));
  assert.doesNotMatch(fn, /label|post them by|hand the parcel/i);
  // States 6 and 7 both show it.
  assert.ok(js.includes("case 6:\n        if (v.notice_withdrawn_date) return withdrawnState(v);"));
  assert.ok(js.includes("function state7(v) {\n    if (v.notice_withdrawn_date) return withdrawnState(v);"));
});

test("the order page loads the round-6 script", () => {
  assert.ok(read("order-status.html").includes("/js/order-status.js?v=20261211h"));
});

test("a consumer's label (state 7) gives their final return day and a value claim, never the balance or 7.1(c)", () => {
  const js = read("js/order-status.js");
  const fn = js.slice(js.indexOf("function state7(v)"), js.indexOf("function balanceState(v)"));
  assert.ok(fn.includes('"Your final return day is " + v.final_return_day + " (clauses 8.4 and 14.2(a) of your terms)."'));
  const consumer = fn.slice(fn.indexOf(": v.consumer"), fn.indexOf("you'll owe the balance of"));
  assert.ok(consumer.length > 100);
  assert.ok(consumer.includes("we may claim their value (clause 14.2(b) of your terms): the price"));
  // What the buyer reads (the code's comments aside).
  assert.doesNotMatch(consumer.replace(/\/\/.*$/gm, ""), /7\.1\(c\)|the balance/);
});

test("state 10 once kept at the trial's end: the loupes are theirs, and when the balance invoice went", () => {
  const js = read("js/order-status.js");
  const start = js.indexOf("} else if (v.kept_trial_end) {");
  const fn = js.slice(start, js.indexOf("} else {", start)).replace(/\/\/.*$/gm, "");
  assert.ok(fn.includes('"Your trial ended on " + v.kept_trial_end + " and the loupes are yours."'));
  assert.ok(fn.includes('"We emailed you the balance invoice on " + v.balance_invoice_sent_date + "; " + gbp(balance) + " is due on " + v.balance_due_date + "."'));
  assert.doesNotMatch(fn, /If you sent us a return notice/);
});

test("state 1 says \"Next: we email you the deposit invoice\" only until it has been sent", () => {
  const js = read("js/order-status.js");
  const start = js.indexOf("v.deposit_invoice_date && v.deposit_due_date");
  const branch = js.slice(start, js.indexOf("];", start));
  // The invoice's dates when it has gone; the "Next" line only otherwise.
  assert.ok(branch.indexOf('"Deposit invoice sent: "') < branch.indexOf('"Next: we email you the deposit invoice.'));
  assert.ok(branch.includes(': el("p", { className: "od-next", text: "Next: we email you the deposit invoice.'));
  assert.equal(js.split("Next: we email you the deposit invoice.").length - 1, 1);
});

test("the order page's badge: \"Kept\" for a keep day by another route, \"Keeping the loupes\" for a withdrawn notice", () => {
  const js = read("js/order-status.js");
  assert.ok(js.includes('if (!v.value_claim && v.state === 10 && v.keep_day) label = "Kept";'));
  assert.ok(js.includes('if ((v.state === 6 || v.state === 7) && v.notice_withdrawn_date) label = "Keeping the loupes";'));
});

test("round 9: returns go to support@ only, more days can be asked for, and the order page speaks of no court claim", () => {
  const js = read("js/order-status.js");
  assert.ok(!js.includes("HELLO_EMAIL"));
  assert.match(js, /"Before your trial ends, email ", mailLink\(SUPPORT_EMAIL\),\n\s+", or reply to one of our emails, saying you're returning them\./);
  assert.match(js, /"Need a few more days to decide\? Email ", mailLink\(SUPPORT_EMAIL\), " before your trial ends and ask for more time\. If we agree, we'll email you your new end date\."/);
  // The signing form's address hint (the contract) is the one place the page may say "court".
  assert.deepEqual(js.match(/[^"]*court[^"]*/g), ["Required for legal notices and court papers (clause 12.3)."]);
  assert.ok(!/collection|collector/i.test(js));
  const returns = read("returns.html");
  assert.match(returns, /<strong>If you don&rsquo;t want them,<\/strong> email <a href="mailto:support@smoothoptics\.com">support@smoothoptics\.com<\/a>, or reply to one of our emails, before the trial ends\./);
  assert.match(returns, /<strong>Need a few more days to decide\?<\/strong>/);
  assert.ok(!returns.includes("mailto:hello@smoothoptics.com\">hello@smoothoptics.com</a> or"));
  assert.doesNotMatch(read("privacy.html"), PRIVATE_RE);
});
