/**
 * Order your loupes (/order), reached by the private link we send.
 *
 * Loads the form's lists, the agreement and its ticks from /api/order-form,
 * takes the customer's details, addresses and order, has them sign the
 * agreement by typing their name, and posts it all to /api/order. Both are
 * this site's own endpoints, which talk to the CRM (lib/order.js). The
 * agreement, the ticks and the notice come from the CRM, so the words shown
 * here are the words it records. No amounts are shown on this page: the
 * invoice carries them.
 *
 * The form is drawn once. Showing and hiding the parts that depend on an
 * answer, and the errors, change only those parts, so nothing typed is lost
 * and the page doesn't jump. Every piece of text from the server goes in
 * through textContent, never as HTML.
 */
(function () {
  "use strict";

  var root = document.getElementById("order");
  if (!root) return;
  document.documentElement.classList.remove("no-js");

  var AGREEMENT_UPDATED =
    "The agreement was updated while you had this page open. Please read the new version and tick the boxes again before you submit.";
  var CHECK_FIELDS = "Please check the highlighted fields.";

  var state = { config: null, openedAt: 0, submitting: false, agreementNotice: "" };

  /* name -> { host, inputs, hint, label, group, radio, optional }: where each
     field's error goes, and what the error summary calls it. */
  var fields = {};
  var form = null;
  var summary = null;
  var button = null;
  var sameBox = null;
  var honeypot = null;
  var agreementCard = null;
  var tickInputs = [];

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

  function contactLink() {
    var email = (state.config && state.config.contact_email) || "hello@smoothoptics.com";
    return el("a", { className: "bk-link", href: "mailto:" + email, text: email });
  }

  function privacyLink() {
    var url = (state.config && state.config.privacy_url) || "/privacy.html";
    return el("a", { className: "bk-link", href: url, text: "Privacy notice" });
  }

  function list(name) {
    var value = state.config && state.config[name];
    return Array.isArray(value) ? value : [];
  }

  /** Plain strings and { value, label } pairs, as one shape. */
  function choices(items) {
    return items.map(function (item) {
      if (item && typeof item === "object") return { value: String(item.value), label: String(item.label || item.value) };
      return { value: String(item), label: String(item) };
    });
  }

  /** The signature must be the name above: case and spacing don't count. */
  // As the CRM compares them (src/lib/orders/form.ts sameName): NFKC first, so
  // an accented name typed or autofilled either way matches.
  function sameName(a, b) {
    var norm = function (s) { return String(s || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase(); };
    return norm(a) !== "" && norm(a) === norm(b);
  }

  function smoothScroll(node, block) {
    var smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: block || "start" });
  }

  /* ---- fields --------------------------------------------------------- */

  function track(name, host, inputs, meta) {
    fields[name] = {
      host: host,
      inputs: inputs,
      hint: meta.hint || null,
      label: meta.label,
      group: meta.group || "",
      radio: !!meta.radio,
      optional: !!meta.optional,
    };
  }

  function textField(name, label, opts) {
    opts = opts || {};
    var id = "od-" + name;
    var hintId = opts.hint ? "od-hint-" + name : null;
    var control = el(opts.multiline ? "textarea" : "input", {
      id: id, name: name, className: "bk-input", required: !opts.optional,
      type: opts.multiline ? null : opts.type || "text",
      inputmode: opts.inputmode, autocomplete: opts.autocomplete, autocapitalize: opts.autocapitalize,
      spellcheck: opts.spellcheck, maxlength: opts.maxlength || 200,
      rows: opts.multiline ? 4 : null,
      value: opts.multiline ? null : opts.value || null,
      "aria-describedby": hintId,
      oninput: function () { clearError(name); },
    });
    var wrap = el("div", { className: "bk-field" + (opts.span ? " od-span" : "") }, [
      el("label", { for: id, text: label + (opts.optional ? " (optional)" : "") }),
      hintId ? el("span", { id: hintId, className: "od-hint", text: opts.hint }) : null,
      control,
    ]);
    track(name, wrap, [control], { hint: hintId, label: opts.summaryLabel || label, group: opts.group, optional: opts.optional });
    return wrap;
  }

  function selectField(name, label, items, opts) {
    opts = opts || {};
    var id = "od-" + name;
    var control = el("select", {
      id: id, name: name, className: "bk-input", required: true, autocomplete: opts.autocomplete,
      onchange: function () { clearError(name); },
    }, [el("option", { value: "", disabled: true, selected: true, text: "Choose one" })].concat(
      choices(items).map(function (c) { return el("option", { value: c.value, text: c.label }); }),
    ));
    var wrap = el("div", { className: "bk-field" + (opts.span ? " od-span" : "") }, [
      el("label", { for: id, text: label }),
      control,
    ]);
    track(name, wrap, [control], { label: label });
    return wrap;
  }

  /** Radio buttons drawn as the booking page's chips. */
  function radioGroup(name, legend, items, opts) {
    opts = opts || {};
    var hintId = opts.hint ? "od-hint-" + name : null;
    var inputs = [];
    var row = el("div", { className: "bk-times" + (opts.wide ? " od-options" : "") });
    choices(items).forEach(function (c, i) {
      var input = el("input", {
        type: "radio", name: name, value: c.value, id: i === 0 ? "od-" + name : "od-" + name + "-" + i,
        required: true, "aria-describedby": hintId,
        onchange: function () {
          clearError(name);
          if (opts.onchange) opts.onchange(c.value);
        },
      });
      inputs.push(input);
      row.appendChild(el("label", { className: "bk-chip bk-time od-option" }, [
        input,
        el("span", { className: "bk-time__inner", text: c.label }),
      ]));
    });
    var fieldset = el("fieldset", { className: "bk-fieldset od-span" }, [
      el("legend", { className: "bk-legend", text: legend }),
      row,
      hintId ? el("p", { id: hintId, className: "od-hint od-hint--below", text: opts.hint }) : null,
    ]);
    track(name, fieldset, inputs, { hint: hintId, label: opts.summaryLabel || legend, radio: true });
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

  /** Shows or hides a part of the form; a hidden part asks for nothing. */
  function reveal(part, names, on) {
    part.hidden = !on;
    names.forEach(function (name) {
      var f = fields[name];
      if (!f) return;
      f.inputs.forEach(function (input) { input.required = on && !f.optional; });
      if (!on) clearError(name);
    });
  }

  /* ---- errors --------------------------------------------------------- */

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
    summary.hidden = true;
    summary.replaceChildren();
  }

  /** The message at the top of the form, with a link to each field in error. */
  function showSummary(message, errors) {
    var order = Object.keys(fields);
    var rank = function (key) { var i = order.indexOf(key); return i === -1 ? order.length : i; };
    var items = Object.keys(errors || {}).sort(function (a, b) { return rank(a) - rank(b); }).map(function (key) {
      var f = fields[key];
      var text = (f ? f.label + (f.group ? " (" + f.group.toLowerCase() + ")" : "") + ": " : "") + errors[key];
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
    summary.replaceChildren(el("p", { className: "od-summary__title", role: "alert", text: message }));
    if (items.length > 0) summary.appendChild(el("ul", { className: "od-summary__list" }, items));
    summary.hidden = false;
    summary.focus({ preventScroll: true });
    smoothScroll(summary, "start");
  }

  /** Checked on the page so mistakes show at once; the CRM checks them all again. */
  function validate() {
    var errors = {};
    var need = function (name, message) { if (isShown(name) && !valueOf(name)) errors[name] = message || "Required"; };

    need("title", "Choose one");
    need("full_name");
    need("profession", "Choose one");
    need("register", "Choose one");
    need("register_name");
    need("register_number");
    need("email");
    if (!errors.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valueOf("email"))) errors.email = "Enter an email address like name@example.com";
    need("phone");
    ["billing", "delivery"].forEach(function (prefix) {
      ["line1", "city", "postcode", "country"].forEach(function (part) { need(prefix + "_" + part); });
    });
    need("invoice_to", "Choose one");
    need("company_name");
    need("magnification", "Choose one");
    need("frame_colour", "Choose one");
    need("led_light", "Choose one");
    need("protective_glasses", "Choose yes or no");

    if (tickInputs.some(function (input) { return !input.checked; })) errors.ticks = "Please tick every box";
    var signature = valueOf("signature_name");
    if (!signature) errors.signature_name = "Type your full name to sign";
    else if (!sameName(signature, valueOf("full_name"))) errors.signature_name = "This must match the full name you entered above";
    return errors;
  }

  /* ---- the form ------------------------------------------------------- */

  function card(key, number, title, children) {
    var headingId = "od-step-" + key;
    return el("section", { className: "bk-card", id: "od-" + key + "-card", "aria-labelledby": headingId }, [
      el("h2", { id: headingId, className: "bk-step", tabindex: "-1" }, [
        el("span", { className: "bk-step__no", text: number }),
        title,
      ]),
    ].concat(children));
  }

  function addressFields(prefix, autofill, group) {
    return [
      textField(prefix + "_line1", "Address line 1", { span: true, autocomplete: autofill + " address-line1", maxlength: 120, group: group }),
      textField(prefix + "_line2", "Address line 2", { span: true, optional: true, autocomplete: autofill + " address-line2", maxlength: 120, group: group }),
      textField(prefix + "_city", "Town or city", { autocomplete: autofill + " address-level2", maxlength: 80, group: group }),
      textField(prefix + "_postcode", "Postcode", { autocomplete: autofill + " postal-code", autocapitalize: "characters", maxlength: 12, group: group }),
      textField(prefix + "_country", "Country", { span: true, autocomplete: autofill + " country-name", value: "United Kingdom", maxlength: 60, group: group }),
    ];
  }

  function detailsCard() {
    var registerName = el("div", { className: "od-span", hidden: true }, [
      textField("register_name", "Name of the register", { maxlength: 80 }),
    ]);
    var grid = el("div", { className: "bk-grid" }, [
      selectField("title", "Title", list("titles"), { autocomplete: "honorific-prefix" }),
      textField("full_name", "Full name", { autocomplete: "name", autocapitalize: "words", maxlength: 120 }),
      selectField("profession", "Profession", list("professions"), { span: true }),
      radioGroup("register", "Professional register", list("registers"), {
        wide: true,
        onchange: function (value) { reveal(registerName, ["register_name"], value === "other"); },
      }),
      registerName,
      textField("register_number", "Registration number", { autocomplete: "off", spellcheck: "false", maxlength: 30 }),
      textField("practice_name", "Practice name", { optional: true, autocomplete: "organization", maxlength: 120 }),
      textField("email", "Email", { type: "email", inputmode: "email", autocomplete: "email", spellcheck: "false", maxlength: 254 }),
      textField("phone", "Mobile", { type: "tel", inputmode: "tel", autocomplete: "tel", maxlength: 30 }),
    ]);
    reveal(registerName, ["register_name"], false);
    return card("details", "1", "Your details", [grid]);
  }

  function billingCard() {
    return card("billing", "2", "Billing address", [
      el("div", { className: "bk-grid" }, addressFields("billing", "billing", "Billing address")),
    ]);
  }

  function deliveryCard() {
    var names = ["delivery_line1", "delivery_line2", "delivery_city", "delivery_postcode", "delivery_country"];
    var part = el("div", { className: "bk-grid od-reveal", id: "od-delivery-fields" }, addressFields("delivery", "shipping", "Delivery address"));
    sameBox = el("input", {
      type: "checkbox", id: "od-delivery_same_as_billing", name: "delivery_same_as_billing", checked: true,
      "aria-controls": "od-delivery-fields",
      onchange: function (event) { reveal(part, names, !event.target.checked); },
    });
    reveal(part, names, false);
    return card("delivery", "3", "Delivery address", [
      el("label", { className: "bk-consent od-check" }, [
        sameBox,
        el("span", { className: "bk-consent__label", text: "Same as billing address" }),
      ]),
      part,
    ]);
  }

  function invoiceCard() {
    var part = el("div", { className: "bk-grid od-reveal" }, [
      textField("company_name", "Company name", { autocomplete: "organization", maxlength: 120 }),
      textField("company_number", "Company number", { optional: true, hint: "If a limited company", autocomplete: "off", maxlength: 20 }),
    ]);
    reveal(part, ["company_name", "company_number"], false);
    return card("invoice", "4", "Invoice to", [
      radioGroup("invoice_to", "Who should the invoice be made out to?", list("invoice_to"), {
        wide: true,
        summaryLabel: "Invoice to",
        onchange: function (value) { reveal(part, ["company_name", "company_number"], value === "company"); },
      }),
      part,
    ]);
  }

  function orderCard() {
    return card("order", "5", "Your order", [
      radioGroup("magnification", "Magnification", list("magnifications")),
      radioGroup("frame_colour", "Frame colour", list("frame_colours"), { wide: true }),
      radioGroup("led_light", "LED light", list("led_lights"), { wide: true, hint: state.config.led_note || null }),
      radioGroup("protective_glasses", "Protective glasses (L)", [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]),
      textField("notes", "Notes", { optional: true, multiline: true, maxlength: 1000 }),
    ]);
  }

  /** Drawn again, unticked, if the agreement changes while the page is open. */
  function agreementCardNode(signature) {
    var agreement = state.config.agreement || {};
    tickInputs = [];
    var ticks = el("div", { className: "od-ticks" });
    list("ticks").forEach(function (tick, i) {
      var input = el("input", {
        type: "checkbox", name: "ticks", value: String(tick.key), required: true,
        id: i === 0 ? "od-ticks" : "od-ticks-" + i,
        onchange: function () { clearError("ticks"); },
      });
      tickInputs.push(input);
      ticks.appendChild(el("label", { className: "bk-consent" }, [
        input,
        el("span", { className: "bk-consent__label", text: String(tick.label || "") }),
      ]));
    });
    var fieldset = el("fieldset", { className: "bk-fieldset" }, [
      el("legend", { className: "bk-legend", text: "Tick each box to agree" }),
      ticks,
    ]);
    track("ticks", fieldset, tickInputs, { label: "The agreement" });

    return card("agreement", "6", "The agreement", [
      state.agreementNotice ? el("p", { className: "bk-warn", role: "alert", text: state.agreementNotice }) : null,
      el("h3", { className: "od-agreement__title", text: String(agreement.title || "") }),
      el("p", { className: "od-agreement__version", text: "Version " + String(agreement.version || "") }),
      el("div", {
        className: "od-agreement", tabindex: "0", role: "region", "aria-label": "Text of the agreement",
        text: String(agreement.text || ""),
      }),
      fieldset,
      el("div", { className: "bk-grid od-signature" }, [
        textField("signature_name", "Sign by typing your full name", {
          span: true, hint: state.config.signature_hint || null, value: signature || null,
          autocomplete: "off", autocapitalize: "words", spellcheck: "false", maxlength: 120, summaryLabel: "Signature",
        }),
      ]),
    ]);
  }

  function render() {
    summary = el("div", { className: "od-summary", id: "od-summary", tabindex: "-1", hidden: true });
    honeypot = el("input", { id: "od-website", name: "website", type: "text", tabindex: "-1", autocomplete: "off" });
    button = el("button", { type: "submit", className: "btn btn-primary bk-submit", text: "Submit order" });

    // In page order: the error summary lists the fields in the order they're drawn.
    var cards = [detailsCard(), billingCard(), deliveryCard(), invoiceCard(), orderCard()];
    agreementCard = agreementCardNode("");
    form = el("form", { className: "bk-flow od-flow", novalidate: true, "aria-label": "Your order", onsubmit: submit }, [
      summary,
    ].concat(cards, [
      agreementCard,
      el("div", { className: "od-actions" }, [
        el("div", { className: "bk-honeypot", "aria-hidden": "true" }, [
          el("label", { for: "od-website", text: "Leave this field empty" }),
          honeypot,
        ]),
        el("p", { className: "bk-note od-notice" }, [String(state.config.notice || "") + " ", privacyLink()]),
        button,
      ]),
    ]));
    root.replaceChildren(form);
    root.removeAttribute("aria-busy");
    root.setAttribute("data-state", "ready");
  }

  function renderMessage(children) {
    root.replaceChildren(el("div", { className: "bk-card" }, [el("p", { className: "bk-body", role: "alert" }, children)]));
    root.removeAttribute("aria-busy");
  }

  /* ---- behaviour ------------------------------------------------------ */

  function setSubmitting(on) {
    state.submitting = on;
    button.disabled = on;
    if (on) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
    button.textContent = on ? "Sending…" : "Submit order";
  }

  function payload() {
    var same = sameBox.checked;
    var register = valueOf("register");
    var invoiceTo = valueOf("invoice_to");
    var agreement = state.config.agreement || {};
    var address = function (part) { return same ? valueOf("billing_" + part) : valueOf("delivery_" + part); };
    return {
      title: valueOf("title"),
      full_name: valueOf("full_name"),
      profession: valueOf("profession"),
      register: register,
      register_name: register === "other" ? valueOf("register_name") : "",
      register_number: valueOf("register_number"),
      practice_name: valueOf("practice_name"),
      email: valueOf("email"),
      phone: valueOf("phone"),
      billing_line1: valueOf("billing_line1"),
      billing_line2: valueOf("billing_line2"),
      billing_city: valueOf("billing_city"),
      billing_postcode: valueOf("billing_postcode"),
      billing_country: valueOf("billing_country"),
      delivery_same_as_billing: same,
      delivery_line1: address("line1"),
      delivery_line2: address("line2"),
      delivery_city: address("city"),
      delivery_postcode: address("postcode"),
      delivery_country: address("country"),
      invoice_to: invoiceTo,
      company_name: invoiceTo === "company" ? valueOf("company_name") : "",
      company_number: invoiceTo === "company" ? valueOf("company_number") : "",
      magnification: valueOf("magnification"),
      frame_colour: valueOf("frame_colour"),
      led_light: valueOf("led_light"),
      protective_glasses: valueOf("protective_glasses") === "yes",
      notes: valueOf("notes"),
      agreement_version: agreement.version,
      agreement_sha256: agreement.sha256,
      ticks: tickInputs.filter(function (input) { return input.checked; }).map(function (input) { return input.value; }),
      signature_name: valueOf("signature_name"),
      website: honeypot.value,
      fill_ms: state.openedAt ? Date.now() - state.openedAt : 0,
    };
  }

  function replaceAgreement(agreement, ticks) {
    var signature = valueOf("signature_name");
    state.config.agreement = agreement;
    state.config.ticks = ticks;
    state.agreementNotice = AGREEMENT_UPDATED;
    clearAllErrors();
    var fresh = agreementCardNode(signature);
    agreementCard.replaceWith(fresh);
    agreementCard = fresh;
    var heading = document.getElementById("od-step-agreement");
    if (heading) {
      heading.focus({ preventScroll: true });
      smoothScroll(heading, "start");
    }
  }

  function submit(event) {
    event.preventDefault();
    if (state.submitting) return;
    clearAllErrors();

    var errors = validate();
    if (Object.keys(errors).length > 0) {
      Object.keys(errors).forEach(function (name) { setError(name, errors[name]); });
      showSummary(CHECK_FIELDS, errors);
      return;
    }

    setSubmitting(true);
    fetch("/api/order", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload()),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
      })
      .then(function (answer) {
        var res = answer.res;
        var data = answer.data || {};
        if (res.ok && data.ok && typeof data.token === "string" && data.token) {
          // The button stays disabled while the order page loads.
          window.location.assign("/order/" + encodeURIComponent(data.token));
          return;
        }
        setSubmitting(false);
        if (res.status === 409 && data.code === "agreement_changed" && data.agreement && Array.isArray(data.ticks)) {
          replaceAgreement(data.agreement, data.ticks);
          return;
        }
        var errors = data.fields && typeof data.fields === "object" ? data.fields : {};
        Object.keys(errors).forEach(function (name) {
          errors[name] = String(errors[name]);
          setError(name, errors[name]);
        });
        showSummary(data.error || (Object.keys(errors).length ? CHECK_FIELDS : "Sorry, something went wrong. Please try again."), errors);
      })
      .catch(function () {
        setSubmitting(false);
        showSummary("We couldn't send your order. Check your connection and try again.", {});
      });
  }

  function load() {
    fetch("/api/order-form", { headers: { Accept: "application/json" } })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
      })
      .then(function (answer) {
        var data = answer.data || {};
        if (!answer.res.ok || !data.agreement || !Array.isArray(data.ticks)) {
          if (data.unconfigured && data.error) renderMessage([data.error]);
          else renderMessage([data.error || "The order form couldn't be loaded just now.", " Please try again in a minute, or email ", contactLink(), "."]);
          return;
        }
        state.config = data;
        render();
        state.openedAt = Date.now();
      })
      .catch(function () {
        renderMessage(["The order form couldn't be loaded just now. Please try again in a minute, or email ", contactLink(), "."]);
      });
  }

  load();
})();
