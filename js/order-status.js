/**
 * A customer's order at its private link, /order/<token>: where they sign it,
 * and the page they come back to afterwards.
 *
 * Staff prepare the order in the CRM (the loupes, the price, the 50% deposit
 * and the balance, the estimated delivery) and send this link. The page posts
 * the token to /api/order-status (this site's own endpoint, which asks the
 * CRM: api/_lib/order.js), and the answer says which of two things to show:
 *
 * - stage "sign": the order to sign. The buyer gives their details; the CRM
 *   fills in the Terms and Conditions of Sale (14-day trial) with them
 *   (/api/order-preview) and the page shows that exact text, in its order:
 *   the order summary (with an Edit link back to the details), the terms in
 *   a box that scrolls with their version, date and a PDF, the consumer annex
 *   and model form in full, the key terms, the four ticks, the signature
 *   statement, the name field, the line above the button and the button. The
 *   button stays inactive until every box is ticked and a name is typed.
 *   Signing (/api/order) sends that text's SHA-256 back, so the CRM records
 *   only what was on screen; if the text changed meanwhile the page shows the
 *   new text to read and tick again. Nothing the buyer typed is lost on an
 *   error.
 * - stage "status": the signed order, in the words of the state it is in,
 *   with the account to pay as signed, Copy buttons and "I've paid"
 *   (/api/order-paid). Never the person: no name, address, email or phone.
 *
 * The token travels in the body of each request, and nothing personal is ever
 * put in the address. Every piece of text from the server goes in through
 * textContent, never as HTML; the terms' light markup ("#" headings, "- "
 * items, **bold**) is drawn as elements.
 */
(function () {
  "use strict";

  var root = document.getElementById("order-status");
  if (!root) return;
  document.documentElement.classList.remove("no-js");

  var TOKEN = /^[A-Za-z0-9_-]{43}$/;
  /** The terms on their own, by version, for "Download PDF" beside the box (made from the CRM's text). */
  var TERMS_PDFS = { "SO-TCS-1.0": "/legal/terms-of-sale-SO-TCS-1.0.pdf", "SO-TCS-1.1": "/legal/terms-of-sale-SO-TCS-1.1.pdf" };
  var PRIVACY_URL = "/privacy.html";
  var SUPPORT_EMAIL = "support@smoothoptics.com";
  var CHECK_FIELDS = "Please check the highlighted fields.";
  var TEXT_CHANGED =
    "Our terms or your order summary changed while you had this page open. Please read them again below and tick each box before you sign.";

  var match = /^\/order\/([^/]+)\/?$/.exec(window.location.pathname);
  var token = match && TOKEN.test(match[1]) ? match[1] : "";
  var heading = document.getElementById("os-title");
  var lede = document.getElementById("os-lede");

  var state = {
    view: null, // what /api/order-status answered
    doc: null, // the filled-in text to sign, while it is shown
    details: null, // the details that text was filled in with
    busy: false,
    paidError: "",
    notice: "",
  };

  var GBP = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
  function gbp(value) { return GBP.format(Number(value)); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === null || value === undefined || value === false) return;
      if (key === "text") node.textContent = value;
      else if (key === "className") node.className = value;
      else if (key.slice(0, 2) === "on") node.addEventListener(key.slice(2), value);
      else if (value === true) node.setAttribute(key, "");
      else node.setAttribute(key, String(value));
    });
    (children || []).forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function mailLink(email) {
    return el("a", { className: "bk-link", href: "mailto:" + email, text: email });
  }

  function contactLink() {
    return mailLink((state.view && state.view.contact_email) || "hello@smoothoptics.com");
  }

  function smoothScroll(node, block) {
    var smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: block || "start" });
  }

  function focusHeading(node) {
    if (!node) return;
    node.focus({ preventScroll: true });
    smoothScroll(node, "start");
  }

  function post(url, body) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data || {} }; });
    });
  }

  /** The signature must be the buyer's name: case and spacing don't count (the CRM's sameName). */
  function sameName(a, b) {
    var norm = function (s) { return String(s || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase(); };
    return norm(a) !== "" && norm(a) === norm(b);
  }

  function setHeading(text, intro) {
    heading.textContent = text;
    if (lede) {
      lede.textContent = intro || "";
      lede.hidden = !intro;
    }
  }

  function renderMessage(title, children) {
    setHeading(title, "");
    root.replaceChildren(el("div", { className: "bk-card" }, [el("p", { className: "bk-body", role: "alert" }, children)]));
    root.removeAttribute("aria-busy");
  }

  /* ---- the terms' light markup ----------------------------------------- */

  /** "**Deposit.** You pay" as text and <strong>. */
  function inline(text) {
    return String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(function (part) {
      return /^\*\*[^*]+\*\*$/.test(part) ? el("strong", { text: part.slice(2, -2) }) : document.createTextNode(part);
    });
  }

  /**
   * The text as elements: its first heading at level `base`, deeper ones
   * below it, "- " lines as a list, everything else a paragraph.
   */
  function markup(text, base) {
    var frag = document.createDocumentFragment();
    var list = null;
    var top = 0;
    String(text || "").split("\n").forEach(function (line) {
      var h = /^(#{1,4}) (.*)$/.exec(line);
      if (h) {
        list = null;
        if (!top) top = h[1].length;
        var level = Math.min(6, Math.max(base, base + h[1].length - top));
        frag.appendChild(el("h" + level, { className: "od-doc__h" + (level - base + 1) }, inline(h[2])));
        return;
      }
      if (line.slice(0, 2) === "- ") {
        if (!list) frag.appendChild((list = el("ul", { className: "od-doc__list" })));
        list.appendChild(el("li", null, inline(line.slice(2))));
        return;
      }
      if (line.trim() === "") return;
      list = null;
      frag.appendChild(el("p", null, inline(line)));
    });
    return frag;
  }

  /* ---- the details form ------------------------------------------------- */

  /* name -> { host, inputs, hint, label, radio, optional }: where each field's
     error goes, and what the error summary calls it. */
  var fields = {};
  var form = null;
  var errorSummary = null;
  var sameBox = null;
  var deliveryPart = null;
  var continueButton = null;
  var DELIVERY = ["delivery_line1", "delivery_line2", "delivery_city", "delivery_postcode"];

  function track(name, host, inputs, meta) {
    fields[name] = { host: host, inputs: inputs, hint: meta.hint || null, label: meta.label, radio: !!meta.radio, optional: !!meta.optional };
  }

  function textField(name, label, opts) {
    opts = opts || {};
    var id = "od-" + name;
    var hintId = opts.hint ? "od-hint-" + name : null;
    var control = el("input", {
      id: id, name: name, className: "bk-input", required: !opts.optional, type: opts.type || "text",
      inputmode: opts.inputmode, autocomplete: opts.autocomplete, autocapitalize: opts.autocapitalize,
      spellcheck: opts.spellcheck, maxlength: opts.maxlength || 200, "aria-describedby": hintId,
      oninput: function () { clearError(name); },
    });
    var wrap = el("div", { className: "bk-field" + (opts.span ? " od-span" : "") }, [
      el("label", { for: id, text: label + (opts.optional && !opts.optionalInHint ? " (optional)" : "") }),
      hintId ? el("span", { id: hintId, className: "od-hint", text: opts.hint }) : null,
      control,
    ]);
    track(name, wrap, [control], { hint: hintId, label: opts.summaryLabel || label, optional: opts.optional });
    return wrap;
  }

  /** Radio buttons drawn as the booking page's chips; none chosen to start with. */
  function radioGroup(name, legend, items, opts) {
    opts = opts || {};
    var inputs = [];
    var row = el("div", { className: "bk-times od-options" });
    items.forEach(function (c, i) {
      var input = el("input", {
        type: "radio", name: name, value: c.value, id: i === 0 ? "od-" + name : "od-" + name + "-" + i, required: true,
        onchange: function () { clearError(name); },
      });
      inputs.push(input);
      row.appendChild(el("label", { className: "bk-chip bk-time od-option" }, [input, el("span", { className: "bk-time__inner", text: c.label })]));
    });
    var fieldset = el("fieldset", { className: "bk-fieldset od-span" }, [el("legend", { className: "bk-legend", text: legend }), row]);
    track(name, fieldset, inputs, { label: opts.summaryLabel || legend, radio: true });
    return fieldset;
  }

  function valueOf(name) {
    var f = fields[name];
    if (!f) return "";
    if (f.radio) {
      for (var i = 0; i < f.inputs.length; i++) if (f.inputs[i].checked) return f.inputs[i].value;
      return "";
    }
    return String(f.inputs[0].value || "").trim();
  }

  function isShown(name) {
    var f = fields[name];
    return !!f && !f.host.closest("[hidden]");
  }

  function setError(name, message) {
    var f = fields[name];
    if (!f) return;
    clearError(name);
    var id = "od-err-" + name;
    f.host.appendChild(el("span", { id: id, className: "bk-error", text: message }));
    f.inputs.forEach(function (input) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", [f.hint, id].filter(Boolean).join(" "));
    });
  }

  function clearError(name) {
    var f = fields[name];
    if (!f) return;
    var message = document.getElementById("od-err-" + name);
    if (message) message.remove();
    f.inputs.forEach(function (input) {
      input.removeAttribute("aria-invalid");
      if (f.hint) input.setAttribute("aria-describedby", f.hint);
      else input.removeAttribute("aria-describedby");
    });
  }

  function clearAllErrors() {
    Object.keys(fields).forEach(clearError);
    errorSummary.hidden = true;
    errorSummary.replaceChildren();
  }

  /** The message at the top of the form, with a link to each field in error. */
  function showSummary(message, errors) {
    var order = Object.keys(fields);
    var rank = function (key) { var i = order.indexOf(key); return i === -1 ? order.length : i; };
    var items = Object.keys(errors || {}).sort(function (a, b) { return rank(a) - rank(b); }).map(function (key) {
      var f = fields[key];
      var text = (f ? f.label + ": " : "") + errors[key];
      if (!f || !isShown(key)) return el("li", { text: text });
      var target = f.inputs[0];
      return el("li", null, [el("a", {
        href: "#" + target.id, className: "od-summary__link", text: text,
        onclick: function (event) {
          event.preventDefault();
          target.focus({ preventScroll: true });
          smoothScroll(target, "center");
        },
      })]);
    });
    errorSummary.replaceChildren(el("p", { className: "od-summary__title", role: "alert", text: message }));
    if (items.length > 0) errorSummary.appendChild(el("ul", { className: "od-summary__list" }, items));
    errorSummary.hidden = false;
    errorSummary.focus({ preventScroll: true });
    smoothScroll(errorSummary, "start");
  }

  /** Checked here so mistakes show at once; the CRM checks them all again. */
  function validate() {
    var errors = {};
    var need = function (name, message) { if (isShown(name) && !valueOf(name)) errors[name] = message || "Required"; };
    if (valueOf("full_name").length < 3) errors.full_name = "Enter your full name";
    need("purchase_purpose", "Choose what you are buying for");
    need("email");
    if (!errors.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valueOf("email"))) errors.email = "Enter a valid email address";
    if (valueOf("phone").replace(/\D/g, "").length < 7) errors.phone = "Enter your mobile number";
    ["home_line1", "home_city"].forEach(function (name) { need(name); });
    need("home_postcode", "Enter the postcode");
    if (!sameBox.checked) {
      ["delivery_line1", "delivery_city"].forEach(function (name) { need(name); });
      need("delivery_postcode", "Enter a UK postcode: we deliver only in the UK");
    }
    return errors;
  }

  function details() {
    var same = sameBox.checked;
    return {
      full_name: valueOf("full_name"),
      purchase_purpose: valueOf("purchase_purpose"),
      invoice_addressed_to: valueOf("invoice_addressed_to"),
      email: valueOf("email"),
      phone: valueOf("phone"),
      home_line1: valueOf("home_line1"),
      home_line2: valueOf("home_line2"),
      home_city: valueOf("home_city"),
      home_postcode: valueOf("home_postcode"),
      delivery_same_as_home: same,
      delivery_line1: same ? "" : valueOf("delivery_line1"),
      delivery_line2: same ? "" : valueOf("delivery_line2"),
      delivery_city: same ? "" : valueOf("delivery_city"),
      delivery_postcode: same ? "" : valueOf("delivery_postcode"),
    };
  }

  function card(id, title, children, opts) {
    opts = opts || {};
    var headingId = id + "-title";
    return el("section", { className: "bk-card" + (opts.className ? " " + opts.className : ""), id: id, "aria-labelledby": headingId }, [
      el("h2", { id: headingId, className: "bk-step", tabindex: "-1" }, opts.number ? [el("span", { className: "bk-step__no", text: opts.number }), title] : [title]),
    ].concat(children));
  }

  /** What staff prepared: the loupes, the amounts and the estimated delivery. Fixed: the buyer cannot change them. */
  function preparedCard(v) {
    var a = v.amounts || {};
    return card("od-prepared", "Order " + v.reference, [
      el("dl", { className: "od-list" }, [
        el("dt", { text: "Items" }), el("dd", { text: String(v.items || "") }),
        el("dt", { text: "Price" }), el("dd", { text: gbp(a.price) + " (no VAT is charged)" }),
        el("dt", { text: "Deposit (50%)" }), el("dd", { text: gbp(a.deposit) }),
        el("dt", { text: "Balance (50%)" }), el("dd", { text: gbp(a.balance) }),
        el("dt", { text: "Estimated delivery" }), el("dd", { text: String(v.estimated_delivery || "") + " (an estimate)" }),
      ]),
      el("p", { className: "bk-note", text: "If any of this isn't what we agreed, don't sign: email us first." }),
    ]);
  }

  function detailsForm() {
    fields = {};
    errorSummary = el("div", { className: "od-summary", id: "od-summary", tabindex: "-1", hidden: true });
    sameBox = el("input", {
      type: "checkbox", id: "od-delivery_same_as_home", name: "delivery_same_as_home", checked: true, "aria-controls": "od-delivery-fields",
      onchange: function () { showDelivery(!sameBox.checked); },
    });
    deliveryPart = el("div", { className: "bk-grid od-reveal", id: "od-delivery-fields" }, [
      textField("delivery_line1", "Address line 1", { span: true, autocomplete: "shipping address-line1", maxlength: 120, summaryLabel: "Delivery address line 1" }),
      textField("delivery_line2", "Address line 2", { span: true, optional: true, autocomplete: "shipping address-line2", maxlength: 120, summaryLabel: "Delivery address line 2" }),
      textField("delivery_city", "Town or city", { autocomplete: "shipping address-level2", maxlength: 80, summaryLabel: "Delivery town or city" }),
      textField("delivery_postcode", "Postcode", { autocomplete: "shipping postal-code", autocapitalize: "characters", maxlength: 12, summaryLabel: "Delivery postcode" }),
    ]);
    continueButton = el("button", { type: "submit", className: "btn btn-primary bk-submit", text: "Continue to your order summary" });

    form = el("form", { className: "bk-flow od-flow", id: "od-details-form", novalidate: true, "aria-label": "Your details", onsubmit: preview }, [
      errorSummary,
      card("od-details", "Your details", [
        el("p", { className: "bk-body od-intro", text: "You are the buyer: the person who signs and personally owes the price." }),
        el("div", { className: "bk-grid" }, [
          textField("full_name", "Full name", { span: true, autocomplete: "name", autocapitalize: "words", maxlength: 120 }),
          radioGroup("purchase_purpose", "Buying for", [
            { value: "work", label: "My work as a dental professional" },
            { value: "personal", label: "Personal use" },
          ]),
          textField("invoice_addressed_to", "Invoice addressed to (practice or company, for your records)", {
            span: true, optional: true, optionalInHint: true, autocomplete: "organization", maxlength: 120,
            hint: "Optional. You remain the buyer and personally owe the price.", summaryLabel: "Invoice addressed to",
          }),
          textField("email", "Email", {
            type: "email", inputmode: "email", autocomplete: "email", spellcheck: "false", maxlength: 254,
            hint: "We send every notice about your order to this address (clause 12.2).",
          }),
          textField("phone", "Mobile", { type: "tel", inputmode: "tel", autocomplete: "tel", maxlength: 30, hint: "For courier updates only." }),
        ]),
      ], { number: "1" }),
      card("od-home", "Home address", [
        el("p", { className: "od-hint od-lead", text: "Required for legal notices and court papers (clause 12.3)." }),
        el("div", { className: "bk-grid" }, [
          textField("home_line1", "Address line 1", { span: true, autocomplete: "address-line1", maxlength: 120, summaryLabel: "Home address line 1" }),
          textField("home_line2", "Address line 2", { span: true, optional: true, autocomplete: "address-line2", maxlength: 120, summaryLabel: "Home address line 2" }),
          textField("home_city", "Town or city", { autocomplete: "address-level2", maxlength: 80, summaryLabel: "Home town or city" }),
          textField("home_postcode", "Postcode", { autocomplete: "postal-code", autocapitalize: "characters", maxlength: 12, summaryLabel: "Home postcode" }),
        ]),
      ], { number: "2" }),
      card("od-delivery", "Delivery address (UK)", [
        el("p", { className: "od-hint od-lead", text: "Someone aged 18 or over must sign. Reception staff count." }),
        el("label", { className: "bk-consent od-check" }, [sameBox, el("span", { className: "bk-consent__label", text: "Deliver to my home address" })]),
        deliveryPart,
      ], { number: "3" }),
      el("div", { className: "od-actions" }, [
        el("p", { className: "bk-note od-notice" }, [
          "We use these details to supply your order and to keep a record of the terms you sign, including the date, time, IP address and browser they were signed from. ",
          el("a", { className: "bk-link", href: PRIVACY_URL, text: "Privacy notice" }),
        ]),
        continueButton,
      ]),
    ]);
    showDelivery(false);
    return form;
  }

  function showDelivery(on) {
    deliveryPart.hidden = !on;
    DELIVERY.forEach(function (name) {
      var f = fields[name];
      f.inputs.forEach(function (input) { input.required = on && !f.optional; });
      if (!on) clearError(name);
    });
  }

  /* ---- the text to sign ------------------------------------------------- */

  var signPart = null;
  var tickInputs = [];
  var nameInput = null;
  var signButton = null;
  var signError = null;

  function termsPdf(version) {
    return TERMS_PDFS[version] || "";
  }

  /** Inactive until every box is ticked and a name is typed (ticks.md). */
  function refreshSignButton() {
    if (!signButton) return;
    var ready = tickInputs.every(function (input) { return input.checked; }) && String(nameInput.value || "").trim() !== "";
    signButton.setAttribute("aria-disabled", ready && !state.busy ? "false" : "true");
  }

  function signatureFieldError(message) {
    var host = nameInput.closest(".bk-field");
    var old = document.getElementById("od-err-signature_name");
    if (old) old.remove();
    nameInput.removeAttribute("aria-invalid");
    nameInput.setAttribute("aria-describedby", "od-above-button");
    if (!message) return;
    host.appendChild(el("span", { id: "od-err-signature_name", className: "bk-error", text: message }));
    nameInput.setAttribute("aria-invalid", "true");
    nameInput.setAttribute("aria-describedby", "od-err-signature_name od-above-button");
  }

  function ticksError(message) {
    var old = document.getElementById("od-err-ticks");
    if (old) old.remove();
    tickInputs.forEach(function (input) { input.removeAttribute("aria-invalid"); });
    if (!message) return;
    var box = document.getElementById("od-ticks");
    box.appendChild(el("span", { id: "od-err-ticks", className: "bk-error", text: message }));
    tickInputs.forEach(function (input) { if (!input.checked) input.setAttribute("aria-invalid", "true"); });
  }

  function signSection(doc, keepName) {
    var pdf = termsPdf(doc.version);
    tickInputs = [];
    var ticks = el("div", { className: "od-ticks", id: "od-ticks" });
    (doc.ticks || []).forEach(function (tick, i) {
      var input = el("input", {
        type: "checkbox", name: "ticks", value: String(tick.key), id: "od-tick-" + i,
        onchange: function () { ticksError(""); refreshSignButton(); },
      });
      tickInputs.push(input);
      ticks.appendChild(el("label", { className: "bk-consent" }, [input, el("span", { className: "bk-consent__label", text: String(tick.label || "") })]));
    });

    nameInput = el("input", {
      id: "od-signature_name", name: "signature_name", className: "bk-input", type: "text", autocomplete: "off",
      autocapitalize: "words", spellcheck: "false", maxlength: 120, value: keepName || null, "aria-describedby": "od-above-button",
      oninput: function () { signatureFieldError(""); refreshSignButton(); },
    });
    signError = el("p", { className: "bk-error od-sign-error", role: "alert", hidden: true });
    signButton = el("button", { type: "submit", className: "btn btn-primary bk-submit od-sign-button", "aria-disabled": "true", text: String(doc.button || "") });

    var editLink = el("a", {
      href: "#od-details", className: "bk-link od-edit", text: "Edit your details",
      onclick: function (event) { event.preventDefault(); editDetails(); },
    });

    var summaryBody = el("div", { className: "od-doc" }, [markup(doc.summary, 2)]);
    var summaryHeading = summaryBody.querySelector("h2");
    if (summaryHeading) {
      summaryHeading.id = "od-summary-title";
      summaryHeading.setAttribute("tabindex", "-1");
      summaryHeading.className = "bk-step od-doc__title";
    }

    var part = el("form", { className: "bk-flow od-flow", id: "od-sign", novalidate: true, "aria-label": "Sign your order", onsubmit: sign }, [
      state.notice ? el("p", { className: "bk-card od-changed", role: "alert", text: state.notice }) : null,
      el("section", { className: "bk-card", id: "od-order-summary", "aria-labelledby": "od-summary-title" }, [
        summaryBody,
        el("p", { className: "od-edit-line" }, ["Something wrong? ", editLink, ". You can change them until you sign."]),
      ]),
      el("section", { className: "bk-card", "aria-labelledby": "od-terms-title" }, [
        el("h2", { id: "od-terms-title", className: "bk-step", text: String(doc.title || "") }),
        el("p", { className: "od-agreement__version" }, [
          "Version " + String(doc.version || "") + ", dated " + String(doc.dated || ""),
          pdf ? " · " : "",
          pdf ? el("a", { className: "bk-link", href: pdf, download: "", text: "Download PDF" }) : null,
        ]),
        el("div", {
          className: "od-agreement od-doc", tabindex: "0", role: "region", "aria-label": "Text of our " + String(doc.title || "terms"),
        }, [markup(doc.terms, 3)]),
      ]),
      el("section", { className: "bk-card od-doc", "aria-labelledby": "od-annex-title" }, [markup(doc.annex, 2)]),
      el("section", { className: "bk-card od-doc od-keyterms", "aria-labelledby": "od-keyterms-title" }, [markup(doc.key_terms, 2)]),
      el("section", { className: "bk-card", "aria-labelledby": "od-ticks-title" }, [
        el("h2", { id: "od-ticks-title", className: "bk-step", text: String(doc.ticks_heading || "") }),
        el("fieldset", { className: "bk-fieldset" }, [el("legend", { className: "bk-legend", text: "Tick each box" }), ticks]),
      ]),
      el("section", { className: "bk-card", "aria-labelledby": "od-signature-title" }, [
        el("h2", { id: "od-signature-title", className: "bk-step", text: String(doc.signature_heading || "") }),
        el("div", { className: "od-doc" }, (doc.signature || []).map(function (p) { return el("p", null, inline(p)); })),
        el("div", { className: "bk-field od-signature" }, [el("label", { for: "od-signature_name", text: String(doc.field_label || "") }), nameInput]),
        el("p", { className: "od-above-button", id: "od-above-button", text: String(doc.above_button || "") }),
        signButton,
        signError,
        el("p", { className: "bk-note" }, [el("a", { className: "bk-link", href: PRIVACY_URL, text: "Privacy notice" })]),
      ]),
    ]);
    // The ids the markup gives the annex and key terms headings, for their sections' labels.
    var annexHeading = part.querySelectorAll("section.od-doc")[0].querySelector("h2");
    if (annexHeading) annexHeading.id = "od-annex-title";
    var keyHeading = part.querySelector(".od-keyterms h2");
    if (keyHeading) keyHeading.id = "od-keyterms-title";
    refreshSignButton();
    return part;
  }

  function showSign(doc, keepName) {
    state.doc = doc;
    var fresh = signSection(doc, keepName);
    if (signPart && signPart.parentNode) signPart.replaceWith(fresh);
    else root.appendChild(fresh);
    signPart = fresh;
    form.hidden = true;
    document.getElementById("od-prepared").hidden = true;
    setHeading("Check and sign", "Check your order summary, read the terms, tick each box and sign by typing your name.");
    focusHeading(document.getElementById("od-summary-title") || heading);
  }

  function editDetails() {
    var name = nameInput ? nameInput.value : "";
    state.notice = "";
    state.doc = null;
    if (signPart) signPart.remove();
    signPart = null;
    state.keepName = name;
    form.hidden = false;
    document.getElementById("od-prepared").hidden = false;
    setHeading("Your order", signIntro());
    focusHeading(document.getElementById("od-details-title"));
  }

  function signIntro() {
    var terms = (state.view && state.view.terms) || {};
    return "Give your details, then check your order summary, read our " + String(terms.title || "terms") + " and sign.";
  }

  /* ---- behaviour: preview and sign -------------------------------------- */

  function setBusy(button, on, text, busyText) {
    state.busy = on;
    if (on) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
    button.disabled = on;
    button.textContent = on ? busyText : text;
  }

  function preview(event) {
    event.preventDefault();
    if (state.busy) return;
    clearAllErrors();
    var errors = validate();
    if (Object.keys(errors).length > 0) {
      Object.keys(errors).forEach(function (name) { setError(name, errors[name]); });
      showSummary(CHECK_FIELDS, errors);
      return;
    }
    var given = details();
    setBusy(continueButton, true, "Continue to your order summary", "Preparing your order summary…");
    post("/api/order-preview", { token: token, details: given })
      .then(function (answer) {
        setBusy(continueButton, false, "Continue to your order summary");
        var data = answer.data;
        if (answer.res.ok && data.ok && data.document) {
          state.details = given;
          state.notice = "";
          showSign(data.document, state.keepName || "");
          return;
        }
        if (answer.res.status === 409 && data.code === "already_signed") return load();
        var fieldErrors = data.fields && typeof data.fields === "object" ? data.fields : {};
        Object.keys(fieldErrors).forEach(function (name) { setError(name, String(fieldErrors[name])); });
        showSummary(String(data.error || "Sorry, something went wrong. Please try again."), fieldErrors);
      })
      .catch(function () {
        setBusy(continueButton, false, "Continue to your order summary");
        showSummary("We couldn't reach our order system. Check your connection and try again.", {});
      });
  }

  function showSignError(message) {
    signError.textContent = message;
    signError.hidden = !message;
  }

  function sign(event) {
    event.preventDefault();
    if (state.busy || !state.doc) return;
    var doc = state.doc;
    var errors = (doc.errors && typeof doc.errors === "object") ? doc.errors : {};
    showSignError("");
    var missing = tickInputs.some(function (input) { return !input.checked; });
    var typed = String(nameInput.value || "").trim();
    ticksError(missing ? String(errors.missingTick || "Please tick each box to continue.") : "");
    var nameWrong = !sameName(typed, state.details.full_name);
    signatureFieldError(nameWrong ? String(errors.nameMismatch || "Please type your full name as the buyer.") : "");
    if (missing || nameWrong) {
      var first = missing ? document.getElementById("od-ticks") : nameInput;
      if (missing) smoothScroll(first, "center");
      else { nameInput.focus({ preventScroll: true }); smoothScroll(nameInput, "center"); }
      return;
    }

    var label = String(doc.button || "");
    setBusy(signButton, true, label, "Sending your order…");
    post("/api/order", {
      token: token,
      sign: {
        details: state.details,
        version: doc.version,
        sha256: doc.sha256,
        ticks: tickInputs.filter(function (input) { return input.checked; }).map(function (input) { return input.value; }),
        signature_name: typed,
      },
    })
      .then(function (answer) {
        var data = answer.data;
        if (answer.res.ok && data.ok) {
          // The same link is now the order's page; the button stays busy while it loads.
          return load(true);
        }
        setBusy(signButton, false, label);
        refreshSignButton();
        if (answer.res.status === 409 && data.code === "already_signed") return load(true);
        if (answer.res.status === 409 && data.code === "text_changed" && data.document) {
          state.notice = TEXT_CHANGED;
          showSign(data.document, typed);
          return;
        }
        var fieldErrors = data.fields && typeof data.fields === "object" ? data.fields : {};
        var detailKeys = Object.keys(fieldErrors).filter(function (key) { return fields[key]; });
        if (detailKeys.length > 0) {
          // Something in the details: back to them, with what to put right.
          editDetails();
          detailKeys.forEach(function (key) { setError(key, String(fieldErrors[key])); });
          showSummary(String(data.error || CHECK_FIELDS), fieldErrors);
          return;
        }
        if (fieldErrors.ticks) ticksError(String(fieldErrors.ticks));
        if (fieldErrors.signature_name) signatureFieldError(String(fieldErrors.signature_name));
        showSignError(fieldErrors.ticks || fieldErrors.signature_name ? "" : String(data.error || "Sorry, something went wrong. Please try again."));
      })
      .catch(function () {
        setBusy(signButton, false, label);
        refreshSignButton();
        showSignError("We couldn't reach our order system. Check your connection and try again. Your order has not been sent unless your order page says so.");
      });
  }

  function renderSign(v) {
    setHeading("Your order", signIntro());
    document.title = "Order " + v.reference + " | PENTAX Loupes UK";
    state.doc = null;
    signPart = null;
    root.replaceChildren(preparedCard(v), detailsForm());
    root.removeAttribute("aria-busy");
    root.setAttribute("data-state", "sign");
  }

  /* ---- the signed order's page ------------------------------------------ */

  /** The page's states (status.md), as the CRM works them out from the order. */
  var STATE_LABELS = {
    1: "Order received", 2: "You've told us you've paid", 3: "Deposit received", 4: "On the way", 5: "In your trial",
    6: "Return notice received", 7: "Return label sent", 8: "Return received", 9: "Returned and refunded",
    10: "Trial ended", 11: "Payment overdue", 12: "Paid in full", 13: "Cancelled",
  };
  /** A consumer who cancelled and did not send the loupes back (clause 14.2(b)): never "kept" or "balance". */
  var VALUE_CLAIM_LABELS = { 10: "Loupes not returned", 11: "Payment overdue", 12: "Paid" };

  /** A link the CRM gave (the courier's tracking, our return label): https only, opened apart from this page. */
  function outLink(url, text) {
    var safe = typeof url === "string" && /^https:\/\//.test(url);
    return safe ? el("a", { className: "bk-link", href: url, target: "_blank", rel: "noopener noreferrer", text: text }) : el("span", { text: "(link to follow by email)" });
  }

  var live = null;

  function copyButton(value, what) {
    var button = el("button", {
      type: "button", className: "od-copy", "aria-label": "Copy " + what, text: "Copy",
      onclick: function () {
        copyText(value).then(function (ok) {
          button.textContent = ok ? "Copied" : "Copy";
          live.textContent = ok ? what + " copied" : "Couldn't copy: please select it and copy it yourself";
          window.setTimeout(function () { button.textContent = "Copy"; }, 2000);
        });
      },
    });
    return button;
  }

  function copyText(value) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).then(function () { return true; }, function () { return fallbackCopy(value); });
    }
    return Promise.resolve(fallbackCopy(value));
  }

  function fallbackCopy(value) {
    var area = el("textarea", { className: "od-copy-area", "aria-hidden": "true", readonly: true });
    area.value = value;
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }

  function payRow(label, shown, copy, what) {
    return [
      el("dt", { text: label }),
      el("dd", { className: "od-pay__value" }, [el("span", { text: shown }), copy === null ? null : copyButton(copy, what)]),
    ];
  }

  function amountsLine(a, v) {
    // A consumer's value claim (clause 14.2(b)): the value claimed, and the deposit kept towards it, never a balance.
    if (v && v.value_claim && v.goods_value !== null && v.goods_value !== undefined) {
      return "Price " + gbp(a.price) + " | Deposit (kept towards the claim) " + gbp(a.deposit) + " | Value claimed " + gbp(v.goods_value) + " | No VAT";
    }
    return "Price " + gbp(a.price) + " | Deposit (50%) " + gbp(a.deposit) + " | Balance (50%) " + gbp(a.balance) + " | No VAT";
  }

  function orderFacts(v) {
    var rows = [el("dt", { text: "Order reference" }), el("dd", { text: String(v.reference) }), el("dt", { text: "Your order" }), el("dd", { text: String(v.items || "") })];
    if (v.amounts) rows.push(el("dt", { text: "Amounts" }), el("dd", { text: amountsLine(v.amounts, v) }));
    return el("dl", { className: "od-list" }, rows);
  }

  function paidPart() {
    return el("div", { className: "od-paid" }, [
      el("button", {
        type: "button", id: "os-paid-button", className: "btn btn-primary bk-submit",
        disabled: state.busy, "aria-busy": state.busy ? "true" : null,
        text: state.busy ? "Sending…" : "I've paid", onclick: markPaid,
      }),
      el("p", {
        className: "bk-note",
        text: "Press this once you've sent the payment. It asks us to check our account. It isn't proof of payment: your payment counts when it reaches our account.",
      }),
      state.paidError ? el("p", { className: "bk-error", role: "alert", text: state.paidError }) : null,
    ]);
  }

  function state1(v) {
    var a = v.amounts || {};
    var terms = v.terms || {};
    var parts = [
      el("p", { className: "od-reference" }, ["Order reference: ", el("strong", { text: String(v.reference) })]),
      el("p", {
        className: "bk-body",
        text: "We've emailed a PDF copy of your signed " + String(terms.title || "") + ", version " + String(terms.version || "")
          + ", to the address you gave us. If you didn't sign them, or anything is wrong, reply to that email and don't pay.",
      }),
      el("dl", { className: "od-list" }, [el("dt", { text: "Your order" }), el("dd", { text: String(v.items || "") })]),
      v.amounts ? el("p", { className: "od-amounts", text: amountsLine(a) }) : null,
      // Once the invoice has gone, only its date and the day to pay by: never "Next: we email you the deposit invoice".
      v.deposit_invoice_date && v.deposit_due_date
        ? el("p", { className: "bk-body od-invoice-sent", text: "Deposit invoice sent: " + v.deposit_invoice_date + ". Please pay by: " + v.deposit_due_date + "." })
        : el("p", { className: "od-next", text: "Next: we email you the deposit invoice. Please pay the deposit within 7 days of the invoice date." }),
    ];
    return parts.concat([payBlock(v, v.amounts ? a.deposit : null), paidPart(), el("p", { className: "bk-body" }, [
      "You can cancel free of charge at any time before we send your loupes. Just email ", mailLink(SUPPORT_EMAIL), ".",
    ])]);
  }

  /** The account to pay, as signed, with Copy buttons (state 1, and the balance in states 10 and 11). */
  function payBlock(v, amount) {
    var p = v.payment;
    return p
      ? el("section", { className: "od-pay", "aria-labelledby": "os-pay-title" }, [
          el("h3", { id: "os-pay-title", className: "od-pay__title", text: "Pay by UK bank transfer:" }),
          el("dl", { className: "od-list od-pay__list" }, []
            .concat(payRow("Account name", String(p.account_name), String(p.account_name), "Account name"))
            .concat(payRow("Sort code", String(p.sort_code), String(p.sort_code).replace(/\D/g, ""), "Sort code"))
            .concat(payRow("Account number", String(p.account_number), String(p.account_number), "Account number"))
            .concat(payRow("Payment reference", String(p.reference), String(p.reference), "Payment reference"))
            .concat(amount !== null && amount !== undefined ? payRow("Amount", gbp(amount), null) : [])),
          el("p", { className: "bk-body" }, [
            "Type the account name exactly as shown. Our bank details will not change during your order. If anyone sends you different details, even if the message seems to come from us, don't pay: start a new email to ",
            mailLink(SUPPORT_EMAIL), ".",
          ]),
        ])
      : null;
  }

  function p(text) {
    return el("p", { className: "bk-body", text: text });
  }

  function returnNoticeLine(prefix, ref) {
    return el("p", { className: "bk-body" }, [
      prefix + "Before your trial ends, email ", mailLink(SUPPORT_EMAIL),
      ", or reply to one of our emails, saying you're returning them. Please include your order reference, " + ref + ". We confirm within 1 working day. If you don't hear from us, check your spam folder and email us again.",
    ]);
  }
  /** Every promise of a refund keeps its condition (clauses 9.4 to 9.6). */
  var REFUND_ALL = "we refund everything you paid, less any deduction for damage we email you about first (clauses 9.4 to 9.6 of your terms)";
  /** A consumer who paid in full keeps their clause 14.2(b) rights: a lower value, and a late return still refunded. */
  var PAID_CLAIM_RIGHTS = "the price, unless you show us it was lower. If you think it was, reply to our email. If the loupes still reach us, we drop the claim and refund under clause 9 of your terms.";

  /** A return notice withdrawn while the trial was paused for a fault (clause 6.9): no label, the keep day waits. */
  function withdrawnState(v) {
    return [
      el("p", { className: "od-next", text: "You told us on " + v.notice_withdrawn_date + " that you're keeping your loupes, so your return notice is withdrawn. Please don't post them back." }),
      p("Your trial is paused while we deal with the fault you reported on " + v.pause_start_date + ". Once it's dealt with, we'll email you its new last day. That is your keep day (clause 7.1(e) of your terms), and "
        + (v.balance_received_date ? "your balance reached us on " + v.balance_received_date + ", so nothing more is owed." : "the balance of " + gbp(v.amounts ? v.amounts.balance : 0) + " is due 7 days after it.")),
      orderFacts(v),
    ];
  }

  function state5(v) {
    if (v.trial_paused) {
      return [
        el("p", { className: "od-next", text: "Delivered on " + v.delivery_day + "." }),
        p("Your trial is paused while we deal with the fault you reported on " + v.pause_start_date + ". We'll email you your new end date."),
        orderFacts(v),
      ];
    }
    var parts = [
      el("p", { className: "od-next", text: "Delivered on " + v.delivery_day + ". Your trial ends at midnight (UK time) at the end of " + v.trial_end_date + "." }),
      p("If the delivery date looks wrong, tell us within 2 working days of our delivery email."),
      v.balance_received_date
        ? p("Your balance reached us on " + v.balance_received_date + ". Thank you. Paying early doesn't end your trial: if you return the loupes, " + REFUND_ALL + ".")
        : p("Keeping them? Do nothing. The balance of " + gbp(v.amounts ? v.amounts.balance : 0) + " will be due on " + v.balance_due_date + "."),
      el("p", { className: "bk-body" }, ["Need a few more days to decide? Email ", mailLink(SUPPORT_EMAIL), " before your trial ends and ask for more time. If we agree, we'll email you your new end date."]),
      returnNoticeLine("Returning them? ", String(v.reference)),
      p("Not sure? Send a return notice to be safe. If you then decide to keep them, email us before you post them."),
      p("A fault? Email us with photos before your trial ends. Your trial pauses while we look into it."),
    ];
    // From Reminder 1, which invites paying early (clause 7.2): the account and "I've paid".
    if (v.balance_payable && !v.balance_received_date) {
      if (v.balance_marked_paid) {
        parts.push(el("p", { id: "os-paid-message", className: "od-next", tabindex: "-1", text: "Thank you. We'll email you when your balance reaches us. Paying early doesn't end your trial." }));
      } else {
        parts.push(
          p("Paying the balance now? You may, and it doesn't end your trial. Pay to the same account, with the same reference, " + String(v.reference) + ", then press \"I've paid\"."),
          payBlock(v, v.amounts ? v.amounts.balance : null),
          paidPart()
        );
      }
    }
    parts.push(orderFacts(v));
    return parts;
  }

  function state7(v) {
    if (v.notice_withdrawn_date) return withdrawnState(v);
    return [
      el("p", {
        className: "od-next",
        text: "We emailed your prepaid label on " + v.label_sent_date + ". Please hand the parcel to the courier by " + v.post_by_date + " and keep your proof of posting. "
          + (v.consumer
            ? "Your final return day is " + v.final_return_day + " (clauses 8.4 and 14.2(a) of your terms)."
            : "If you are a consumer, you have until at least 14 days after the day you told us you were cancelling."),
      }),
      el("p", { className: "bk-body" }, ["Your label: ", outLink(v.label_link, "Download"), ". If our email hasn't reached you, use this link, or tell us and we'll send it again once."]),
      p("Before you post: clean the loupes as the care instructions say; put everything back in the case; pack it in a sturdy, padded box (never a bag or envelope); photograph each lens and prism, the frame and hinges, every item and the sealed box. Use only our label, and don't send the loupes to our registered office."),
      el("p", { className: "bk-body" }, v.balance_received_date
        // Paid in full in the trial (clause 7.2): nothing more can be owed, whatever happens.
        ? [
          el("strong", { text: "Important: " }),
          "you have already paid the full price (your balance reached us on " + v.balance_received_date + "), so nothing more will be owed. When the loupes reach us, " + REFUND_ALL + ". If you haven't handed them to the courier by the end of " + v.final_return_day
            + (v.consumer
              ? ", we may keep what you paid as their value (clause 14.2(b) of your terms): " + PAID_CLAIM_RIGHTS
              : ", the loupes are yours: we keep what you paid and the order is closed (clauses 7.1(c) and 8.4 of your terms)."),
        ]
        : v.consumer
          // A consumer who cancelled (clause 14): no 7.1(c), and what we may claim is the loupes' value, never "the balance".
          ? [
            el("strong", { text: "Important: " }),
            "if you haven't handed the loupes to the courier by the end of " + v.final_return_day + ", we may claim their value (clause 14.2(b) of your terms): the price"
              + (v.amounts ? ", " + gbp(v.amounts.price) : "") + ", unless you show us it was lower. We would keep your deposit"
              + (v.amounts ? " of " + gbp(v.amounts.deposit) : "") + " towards it, so up to " + gbp(v.amounts ? v.amounts.balance : 0)
              + " would be due 7 days after that day. If the loupes still reach us, we drop the claim and deal with them under clause 9 of your terms.",
          ]
          : [
            el("strong", { text: "Important: " }),
            "if you haven't handed the loupes to the courier by the end of " + v.final_return_day + ", you'll owe the balance of " + gbp(v.amounts ? v.amounts.balance : 0)
              + ". If you are a consumer who has cancelled, we may instead claim the loupes' value, up to that amount (clauses 7.1(c), 8.4 and 14.2(b) of your terms).",
          ]),
      orderFacts(v),
    ];
  }

  /** States 10 and 11: the balance (or a consumer's value claim), and "I've paid" until it is pressed. */
  function balanceState(v) {
    var balance = v.amounts ? v.amounts.balance : null;
    var due = v.amount_due !== null && v.amount_due !== undefined ? v.amount_due : balance;
    var lead;
    if (v.value_claim && v.state === 10) {
      lead = [
        el("p", {
          className: "od-next",
          text: "You cancelled your order, but the loupes were not handed to the courier by the end of your final return day, " + v.final_return_day
            + ". Under clause 14.2(b) of your terms, we are claiming their value, " + gbp(v.goods_value) + ". We keep your deposit"
            + (v.amounts ? " of " + gbp(v.amounts.deposit) : "") + " towards it, so " + gbp(due) + " is due on " + v.due_date + ".",
        }),
        p("If the loupes still reach us, we drop this claim and deal with them under clause 9 of your terms. If you think their value was lower, or that you did hand them to the courier in time, reply to our email."),
      ];
    } else if (v.state === 11) {
      lead = [
        el("p", { className: "od-next", text: "Your payment of " + gbp(v.amount_due) + " was due on " + v.due_date + " and we haven't received it yet." }),
        p("If you've paid, press \"I've paid\". If not, please pay today, or reply to our email if something is wrong. We don't claim interest. Clause 11 of your terms explains what happens if a payment stays unpaid."),
      ];
      if (v.value_claim) {
        lead.push(p("If the loupes still reach us, we drop this claim and deal with them under clause 9 of your terms (clause 14.2(b))."));
      }
    } else if (v.balance_received_date) {
      // Paid in full in the trial (clause 7.2), and the trial has ended: nothing to pay.
      return [
        el("p", { className: "od-next", text: "Your trial ended at midnight (UK time) at the end of " + v.trial_end_date + "." }),
        p("Your balance reached us on " + v.balance_received_date + ". Thank you: if you sent us a return notice before your trial ended, we'll update this page within 1 working day, and when the loupes reach us, " + REFUND_ALL + ". Otherwise, the loupes are yours, and nothing more is owed."),
        orderFacts(v),
      ];
    } else if (v.keep_day) {
      lead = [el("p", { className: "od-next", text: "Your keep day is " + v.keep_day + " (clause " + v.keep_route + " of your terms). At the end of that day the loupes are yours, and the balance of " + gbp(balance) + " is due on " + v.balance_due_date + "." })];
    } else if (v.kept_trial_end) {
      // Kept when the trial ended (clause 7.1(a)): no "if you sent us a return notice" once staff have checked.
      lead = [
        el("p", { className: "od-next", text: "Your trial ended on " + v.kept_trial_end + " and the loupes are yours." }),
        p(v.balance_invoice_sent_date
          ? "We emailed you the balance invoice on " + v.balance_invoice_sent_date + "; " + gbp(balance) + " is due on " + v.balance_due_date + "."
          : "We'll email you the balance invoice by the end of the next working day; " + gbp(balance) + " is due on " + v.balance_due_date + "."),
      ];
    } else {
      lead = [
        el("p", { className: "od-next", text: "Your trial ended at midnight (UK time) at the end of " + v.trial_end_date + "." }),
        p("If you sent us a return notice before then, you don't need to do anything: we'll update this page within 1 working day. Otherwise, the loupes are yours, and the balance of " + gbp(balance) + " is due on " + v.balance_due_date + ". We email you the balance invoice by the end of the next working day."),
      ];
    }
    if (v.balance_marked_paid) {
      return lead.concat([el("p", { id: "os-paid-message", className: "od-next", tabindex: "-1", text: "Thank you. We'll email you when the payment reaches us." }), orderFacts(v)]);
    }
    return lead.concat([
      p("Pay to the same account, with the same reference, " + String(v.reference) + ", then press \"I've paid\"."),
      payBlock(v, due),
      paidPart(),
      orderFacts(v),
    ]);
  }

  function stateBody(v) {
    switch (v.state) {
      case 1:
        return state1(v);
      case 2:
        return [
          el("p", {
            id: "os-paid-message", className: "od-next", tabindex: "-1",
            text: "Thank you. You told us you paid on " + v.customer_marked_paid_at
              + ". We'll check our account and email you when the money has reached us. If we can't find it, we'll email you.",
          }),
          orderFacts(v),
        ];
      case 3:
        return [
          el("p", {
            className: "od-next",
            text: (v.amounts ? "Your deposit of " + gbp(v.amounts.deposit) : "Your deposit") + " reached us on " + v.deposit_received_date + ". Thank you.",
          }),
          el("p", {
            className: "bk-body",
            text: "Estimated delivery: " + v.estimated_delivery + ". This is an estimate, and we'll tell you if it changes. You can still cancel free of charge until we send your loupes. Away when they're due? Email us and we'll hold them until you're back.",
          }),
          orderFacts(v),
        ];
      case 4:
        return [
          el("p", { className: "od-next" }, ["Your loupes are on their way. Track them: ", outLink(v.tracking_link, "tracking")]),
          p("Someone aged 18 or over must sign for them (reception staff count). Your 14-day trial starts on the day they're delivered, and we'll email you the date it ends by the end of the next working day. Please check the parcel within 2 working days and email us photos if anything is missing or damaged. If the tracking says delivered but you don't have them, tell us within 2 working days of our delivery email."),
          orderFacts(v),
        ];
      case 5:
        return state5(v);
      case 6:
        if (v.notice_withdrawn_date) return withdrawnState(v);
        return [
          el("p", { className: "od-next", text: "We received your return notice, sent on " + v.return_notice_at + ", and confirmed it by email. We'll email you a prepaid return label within 2 working days." }),
        ].concat(v.balance_received_date
          ? [p("Your balance reached us on " + v.balance_received_date + ", so nothing more will be owed. When the loupes reach us, " + REFUND_ALL + ".")]
          : []).concat([orderFacts(v)]);
      case 7:
        return state7(v);
      case 8:
        return [
          el("p", { className: "od-next", text: "Your loupes reached us on " + v.received_date + ". We'll check them and email you the result within 5 working days." }),
          p("Your refund goes to the account your deposit came from by " + v.refund_by_date + ". If we need to make a deduction, we'll email you our photos and the costs first."),
          orderFacts(v),
        ];
      case 9:
        return [
          el("p", { className: "od-next", text: "We sent your refund of " + gbp(v.refund_amount) + " on " + v.refund_date + " to the account your deposit came from. Thank you for trying PENTAX loupes." }),
          orderFacts(v),
        ];
      case 10:
      case 11:
        return balanceState(v);
      case 12:
        if (v.value_settled_early) {
          return [
            el("p", { className: "od-next", text: "Your order is closed. The loupes were not handed to the courier by the end of " + v.final_return_day + ", and you had already paid the full price (your balance reached us on " + v.balance_received_date + "). Under clause 14.2(b) of your terms we may claim their value: the price, unless you show us it was lower."
              + (v.value_refund
                ? " You showed us it was lower, " + gbp(v.goods_value) + ": we keep that, and refund the difference, " + gbp(v.value_refund) + ", to the account your deposit came from within 14 days. Nothing more is owed on this order."
                : " We keep what you paid towards it, so nothing more is owed on this order.") }),
            p((v.value_refund ? "" : "If you think their value was lower, reply to our email. ") + "If the loupes still reach us, we drop the claim and refund under clause 9 of your terms."),
            orderFacts(v),
          ];
        }
        if (v.value_claim) {
          return [
            el("p", { className: "od-next", text: "Your payment reached us. Thank you: that settles our claim for the value of the loupes (clause 14.2(b) of your terms), and nothing more is owed on this order." }),
            orderFacts(v),
          ];
        }
        return [
          el("p", { className: "od-next", text: "Paid in full. Thank you: the loupes are yours." }),
          el("p", { className: "bk-body" }, [
            "Your 1-year Smooth Optics warranty ends on " + v.warranty_end_date + ". For a warranty claim, email ", mailLink(SUPPORT_EMAIL),
            " with your order reference, a description of the fault and photos, and please don't post anything until we reply.",
          ]),
          orderFacts(v),
        ];
      case 13:
        return [
          el("p", { className: "od-next", text: "This order has been cancelled." }),
          el("p", { className: "bk-body" }, [
            v.refund_by_date ? "If you paid a deposit, we refund it in full to the account it came from by " + v.refund_by_date + ". " : "",
            "If this is a surprise, email ", mailLink(SUPPORT_EMAIL), ".",
          ]),
          orderFacts(v),
        ];
      default:
        return [orderFacts(v)];
    }
  }

  function renderStatus() {
    var v = state.view;
    live = el("p", { className: "od-live", "aria-live": "polite" });
    var label = v.value_claim ? VALUE_CLAIM_LABELS[v.state] || STATE_LABELS[v.state] : STATE_LABELS[v.state];
    // Kept by another route than the trial ending (7.1(b) to (e)): the trial may not have ended yet.
    if (!v.value_claim && v.state === 10 && v.keep_day) label = "Kept";
    // A return notice withdrawn while the trial was paused: never "Return notice received" or "Return label sent".
    if ((v.state === 6 || v.state === 7) && v.notice_withdrawn_date) label = "Keeping the loupes";
    setHeading(v.state === 1 ? "Thank you. Your order is in." : "Order " + v.reference, "");
    document.title = "Order " + v.reference + " | PENTAX Loupes UK";
    root.replaceChildren(
      el("section", { className: "bk-card", "aria-label": "Your order" }, [
        label ? el("p", { className: "od-status-line" }, [el("span", { className: "od-status", text: label })]) : null,
      ].concat(stateBody(v))),
      el("p", { className: "bk-note od-contact" }, ["Questions about your order? Email ", contactLink(), "."]),
      el("p", { className: "bk-note od-footer", text: String(v.footer || "") }),
      live,
    );
    root.removeAttribute("aria-busy");
    root.setAttribute("data-state", "status");
  }

  function markPaid() {
    if (state.busy) return;
    state.busy = true;
    state.paidError = "";
    renderStatus();
    post("/api/order-paid", { token: token })
      .then(function (answer) {
        state.busy = false;
        if (answer.res.ok && answer.data.stage === "status") {
          state.view = answer.data;
          renderStatus();
          var message = document.getElementById("os-paid-message");
          if (message) message.focus();
          return;
        }
        state.paidError = String(answer.data.error || "Sorry, something went wrong. Please try again.");
        renderStatus();
        var again = document.getElementById("os-paid-button");
        if (again) again.focus();
      })
      .catch(function () {
        state.busy = false;
        state.paidError = "We couldn't reach our order system. Check your connection and try again.";
        renderStatus();
        var again = document.getElementById("os-paid-button");
        if (again) again.focus();
      });
  }

  /* ---- loading ---------------------------------------------------------- */

  function load(afterSigning) {
    if (!token) {
      renderMessage("This link isn't valid", ["Please check the link in the email we sent you, or email ", contactLink(), " and we'll help."]);
      return Promise.resolve();
    }
    return post("/api/order-status", { token: token })
      .then(function (answer) {
        var data = answer.data;
        state.busy = false;
        if (answer.res.ok && (data.stage === "sign" || data.stage === "status") && typeof data.reference === "string") {
          state.view = data;
          if (data.stage === "sign") renderSign(data);
          else renderStatus();
          if (afterSigning) focusHeading(heading);
          return;
        }
        var title = answer.res.status === 404 ? "We couldn't find this order" : "Your order";
        if (data.unconfigured && data.error) renderMessage(title, [String(data.error)]);
        else renderMessage(title, [String(data.error || "Your order couldn't be loaded just now. Please try again in a minute."), " If you need help, email ", contactLink(), "."]);
      })
      .catch(function () {
        state.busy = false;
        renderMessage("Your order", ["Your order couldn't be loaded just now. Please try again in a minute, or email ", contactLink(), "."]);
      });
  }

  load(false);
})();
