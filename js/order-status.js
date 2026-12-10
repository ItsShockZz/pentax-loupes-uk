/**
 * A customer's order (/order/<token>), the page they land on after /order and
 * come back to from the link we send.
 *
 * Reads the token from the address, posts it to /api/order-status (this
 * site's own endpoint, which asks the CRM: lib/order.js) and shows the order,
 * what happens next and how to pay. "I've paid" posts it to /api/order-paid
 * and shows the order as it then stands. The token travels in the body of
 * each request, and nothing personal is ever put in the address.
 *
 * Every piece of text from the server goes in through textContent, never as
 * HTML.
 */
(function () {
  "use strict";

  var root = document.getElementById("order-status");
  if (!root) return;
  document.documentElement.classList.remove("no-js");

  var TOKEN = /^[A-Za-z0-9_-]{43}$/;
  /* Past these, the loupes have gone out (or won't), so "we'll send them" is no longer true. */
  var SENT_OR_CLOSED = ["dispatched", "kept", "returned", "cancelled"];

  var match = /^\/order\/([^/]+)\/?$/.exec(window.location.pathname);
  var token = match && TOKEN.test(match[1]) ? match[1] : "";
  var heading = document.getElementById("os-title");
  var state = { order: null, paying: false, paidError: "" };

  var longDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });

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
    var email = (state.order && state.order.contact_email) || "hello@smoothoptics.com";
    return el("a", { className: "bk-link", href: "mailto:" + email, text: email });
  }

  function post(url) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: token }),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
    });
  }

  function isOrder(data) {
    return !!data && typeof data.reference === "string" && typeof data.status === "string";
  }

  function formatDate(iso) {
    var d = new Date(iso);
    return iso && !isNaN(d.getTime()) ? longDate.format(d) : "";
  }

  /* ---- rendering ------------------------------------------------------ */

  function renderMessage(title, children) {
    heading.textContent = title;
    root.replaceChildren(el("div", { className: "bk-card" }, [el("p", { className: "bk-body", role: "alert" }, children)]));
    root.removeAttribute("aria-busy");
  }

  function details(rows) {
    var dl = el("dl", { className: "od-list" });
    rows.forEach(function (row) {
      dl.appendChild(el("dt", { text: row[0] }));
      dl.appendChild(el("dd", { text: String(row[1] === null || row[1] === undefined ? "" : row[1]) }));
    });
    return dl;
  }

  function statusCard(o) {
    var submitted = formatDate(o.submitted_at);
    return el("section", { className: "bk-card", "aria-labelledby": "os-next-title" }, [
      el("p", { className: "od-status-line" }, [
        el("span", { className: "od-status", text: String(o.status_label || "") }),
        submitted ? el("span", { className: "od-submitted", text: "Submitted on " + submitted }) : null,
      ]),
      el("h2", { id: "os-next-title", className: "bk-step", text: "What happens next" }),
      el("p", { className: "od-next", text: String(o.next_step || "") }),
    ]);
  }

  function paidPart(o) {
    if (o.payment_confirmed_at) {
      var after = SENT_OR_CLOSED.indexOf(o.status) === -1 ? " We'll send your loupes out." : "";
      return el("p", { id: "os-paid-message", className: "od-done", tabindex: "-1", text: "Payment received, thank you." + after });
    }
    if (o.customer_marked_paid_at) {
      return el("p", {
        id: "os-paid-message", className: "od-done", tabindex: "-1",
        text: "Thank you. We'll confirm as soon as the payment reaches us.",
      });
    }
    if (o.status !== "submitted") return null;
    return el("div", { className: "od-paid" }, [
      el("p", { className: "bk-body", text: "Once you've made the transfer, let us know here so we can look out for it." }),
      el("button", {
        type: "button", id: "os-paid-button", className: "btn btn-primary bk-submit",
        disabled: state.paying, "aria-busy": state.paying ? "true" : null,
        text: state.paying ? "Sending…" : "I've paid",
        onclick: markPaid,
      }),
      state.paidError ? el("p", { className: "bk-error", role: "alert", text: state.paidError }) : null,
    ]);
  }

  function paymentCard(o) {
    var p = o.payment;
    var body = p && typeof p === "object"
      ? [
          el("p", { className: "bk-body", text: "Please pay by bank transfer to this account:" }),
          details([["Account name", p.account_name], ["Sort code", p.sort_code], ["Account number", p.account_number]]),
          el("p", { className: "od-reference" }, ["Payment reference: ", el("strong", { text: String(p.reference || "") })]),
          el("p", { className: "bk-note od-reference-note", text: "Please use this as the reference for your transfer, so we can match the payment to your order." }),
        ]
      : [el("p", { className: "bk-body", text: "We'll send the bank details with your invoice." })];
    return el("section", { className: "bk-card", "aria-labelledby": "os-pay-title" }, [
      el("h2", { id: "os-pay-title", className: "bk-step", text: "Payment" }),
    ].concat(body, [paidPart(o)]));
  }

  function orderCard(o) {
    var order = o.order && typeof o.order === "object" ? o.order : null;
    if (!order) return null;
    return el("section", { className: "bk-card", "aria-labelledby": "os-order-title" }, [
      el("h2", { id: "os-order-title", className: "bk-step", text: "Your loupes" }),
      details([
        ["Magnification", order.magnification],
        ["Frame colour", order.frame_colour],
        ["LED light", order.led_light_label],
        ["Protective glasses", order.protective_glasses ? "Yes" : "No"],
      ]),
    ]);
  }

  function render() {
    var o = state.order;
    heading.textContent = "Order " + o.reference;
    document.title = "Order " + o.reference + " | PENTAX Loupes UK";
    root.replaceChildren.apply(root, [
      statusCard(o),
      paymentCard(o),
      orderCard(o),
      el("p", { className: "bk-note od-contact" }, ["Questions about your order? Email ", contactLink(), "."]),
    ].filter(Boolean));
    root.removeAttribute("aria-busy");
    root.setAttribute("data-state", "ready");
  }

  /* ---- behaviour ------------------------------------------------------ */

  function markPaid() {
    if (state.paying) return;
    state.paying = true;
    state.paidError = "";
    render();
    post("/api/order-paid")
      .then(function (answer) {
        state.paying = false;
        if (answer.res.ok && isOrder(answer.data)) {
          state.order = answer.data;
          render();
          var message = document.getElementById("os-paid-message");
          if (message) message.focus();
          return;
        }
        state.paidError = (answer.data && answer.data.error) || "Sorry, something went wrong. Please try again.";
        render();
        var again = document.getElementById("os-paid-button");
        if (again) again.focus();
      })
      .catch(function () {
        state.paying = false;
        state.paidError = "We couldn't reach our order system. Check your connection and try again.";
        render();
        var again = document.getElementById("os-paid-button");
        if (again) again.focus();
      });
  }

  function load() {
    if (!token) {
      renderMessage("This link isn't valid", [
        "Please check the link in the email we sent you, or email ", contactLink(), " and we'll help.",
      ]);
      return;
    }
    post("/api/order-status")
      .then(function (answer) {
        var data = answer.data || {};
        if (answer.res.ok && isOrder(data)) {
          state.order = data;
          render();
          return;
        }
        var title = answer.res.status === 404 ? "We couldn't find this order" : "Your order";
        if (data.unconfigured && data.error) renderMessage(title, [data.error]);
        else {
          renderMessage(title, [
            data.error || "Your order couldn't be loaded just now. Please try again in a minute.",
            " If you need help, email ", contactLink(), ".",
          ]);
        }
      })
      .catch(function () {
        renderMessage("Your order", [
          "Your order couldn't be loaded just now. Please try again in a minute, or email ", contactLink(), ".",
        ]);
      });
  }

  load();
})();
