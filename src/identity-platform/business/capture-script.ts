// Madar Business: the script a company puts on its website (GET /v1/public/business/capture.js).
// It remembers the ad a visitor came from (UTM tags, click ids) for 90 days, writes it into the
// hidden fields of the site's forms -- so the CRM behind the form (Zoho, HubSpot, any) saves the
// source with the lead -- and, with data-forms="send", also sends each submitted form's person
// to Madar. Plain ES5, no dependencies.
//
// Sales and support on the same site are told apart by the form itself, never by guessing:
//   <form data-madar="ticket">   a support form: sent to التذاكر, and never becomes a lead
//   <form data-madar="lead">     a sales form: a potential customer
//   <form data-madar="off">      not Madar's (a search box, a sign-in)
//   a form with no mark          a sales form when the script has data-forms="send"
// data-source="platform" on the script says the code sits inside the company's own platform
// (a customer who is signed in); without it, it is the website. The platform can also send a
// ticket from its own code: MadarBusiness.ticket({ subject, message, name, email, phone }).
//
//   <script async src="https://api.madar.my/v1/public/business/capture.js"
//           data-key="mbk_..." data-forms="send"
//           data-map="utm_source:LEADCF1,utm_campaign:LEADCF2"></script>
//
// data-map names the form's own field for a value, for CRMs whose hidden fields have fixed
// names (Zoho web forms).
export const BUSINESS_CAPTURE_JS = String.raw`(function () {
  var script = document.currentScript;
  if (!script) return;
  var key = script.getAttribute("data-key") || "";
  var api = "";
  try { api = new URL(script.src).origin; } catch (e) { return; }
  var origin = script.getAttribute("data-source") === "platform" ? "platform" : "website";
  var who = {};
  var STORE = "madar_business_source";
  var MAX_AGE = 90 * 24 * 60 * 60 * 1000;
  var PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
    "gclid", "gbraid", "wbraid", "fbclid", "ttclid", "sccid", "msclkid", "twclid"];

  function saved() {
    try {
      var value = JSON.parse(localStorage.getItem(STORE) || "null");
      if (value && Date.now() - value.at < MAX_AGE) return value;
    } catch (e) {}
    return null;
  }

  var query = new URLSearchParams(location.search);
  var lower = {};
  query.forEach(function (value, name) { lower[name.toLowerCase()] = value; });
  var found = {};
  var tagged = false;
  PARAMS.forEach(function (name) {
    if (lower[name]) { found[name] = String(lower[name]).slice(0, 300); tagged = true; }
  });

  // A tagged visit replaces what was remembered; an untagged one keeps it.
  var source = saved();
  if (tagged || !source) {
    source = found;
    source.landing_page = location.pathname.slice(0, 300);
    try {
      var from = document.referrer ? new URL(document.referrer) : null;
      if (from && from.host !== location.host) source.referrer = from.host;
    } catch (e) {}
    source.at = Date.now();
    try { localStorage.setItem(STORE, JSON.stringify(source)); } catch (e) {}
  }

  var map = {};
  (script.getAttribute("data-map") || "").split(",").forEach(function (pair) {
    var parts = pair.split(":");
    if (parts.length === 2) map[parts[1].trim().toLowerCase()] = parts[0].trim().toLowerCase();
  });

  function fieldName(element) {
    return String(element.getAttribute("name") || element.id || "").toLowerCase();
  }

  // Which remembered value a form field is for: by data-map, else by its own name
  // ("utm_source", "00N5g00000utm_source", "hs_utm_campaign").
  function valueFor(name) {
    if (!name) return null;
    if (map[name]) return source[map[name]] || null;
    for (var i = 0; i < PARAMS.length; i += 1) {
      var param = PARAMS[i];
      if (name === param || name.slice(-param.length - 1) === "_" + param) {
        return source[param] || null;
      }
    }
    if (name === "landing_page" || name === "referrer") return source[name] || null;
    return null;
  }

  function fill(root) {
    var fields = (root || document).querySelectorAll("input, textarea");
    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i];
      if (field.value) continue;
      var value = valueFor(fieldName(field));
      if (!value) continue;
      field.value = value;
      try {
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
      } catch (e) {}
    }
  }

  function send(lead) {
    if (!key) return Promise.resolve(null);
    var body = { tracked: 1 };
    var name;
    for (name in source) if (name !== "at") body[name] = source[name];
    for (name in lead) body[name] = lead[name];
    return fetch(api + "/v1/public/business/leads/" + encodeURIComponent(key), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true
    }).catch(function () { return null; });
  }

  // A support ticket: from a form marked data-madar="ticket", or from the page's own code.
  function ticket(fields) {
    if (!key) return Promise.resolve(null);
    var body = { ticket_source: origin, page: location.href.slice(0, 300) };
    var name;
    for (name in who) body[name] = who[name];
    for (name in fields) body[name] = fields[name];
    return fetch(api + "/v1/public/business/tickets/" + encodeURIComponent(key), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true
    }).then(function (response) { return response.json(); }).catch(function () { return null; });
  }

  // The person in a submitted form, from the fields a contact form usually has.
  function personOf(form, support) {
    var lead = {};
    var fields = form.querySelectorAll("input, textarea, select");
    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i];
      var type = String(field.type || "").toLowerCase();
      if (!field.value || type === "password" || type === "hidden" || type === "submit") continue;
      var name = fieldName(field);
      var value = String(field.value).slice(0, 300);
      if (!lead.email && (type === "email" || /e-?mail/.test(name))) lead.email = value;
      else if (!lead.phone && (type === "tel" || /phone|mobile|tel|jawwal/.test(name))) lead.phone = value;
      else if (!lead.company && /company|organi[sz]ation|business/.test(name)) lead.company = value;
      else if (support && !lead.subject && /subject|title|topic/.test(name)) lead.subject = value;
      else if (support && !lead.order && /order/.test(name)) lead.order = value;
      else if (/first/.test(name)) lead.first_name = value;
      else if (/last/.test(name)) lead.last_name = value;
      else if (!lead.name && /name/.test(name)) lead.name = value;
      else if (!lead.message && (field.tagName === "TEXTAREA" || /message|note|comment|descri|detail|issue|problem/.test(name))) lead.message = String(field.value).slice(0, 5000);
    }
    // A signed-in customer's support form may ask for the problem alone.
    if (support) return lead.message || lead.subject ? lead : null;
    return lead.email || lead.phone ? lead : null;
  }

  fill(document);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { fill(document); });
  }
  // Forms drawn later (a CRM's embedded form).
  try {
    new MutationObserver(function () { fill(document); })
      .observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}

  var sendsLeads = script.getAttribute("data-forms") === "send";
  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!form || !form.querySelectorAll) return;
    var mark = String(form.getAttribute("data-madar") || "").toLowerCase();
    if (mark === "off") return;
    if (mark === "ticket") {
      var asked = personOf(form, true);
      if (asked) ticket(asked);
      return;
    }
    if (mark !== "lead" && !sendsLeads) return;
    fill(form);
    var lead = personOf(form, false);
    if (lead) send(lead);
  }, true);

  window.MadarBusiness = {
    source: function () { return source; },
    fill: fill,
    send: send,
    // Who is signed in to the company's platform: sent with every ticket from here on.
    identify: function (person) {
      who = person || {};
      // The person and the facts sent with them are kept for the company's team and its AI.
      if (!key || !(who.phone || who.mobile || who.email || who.customer_id || who.user_id)) return;
      try {
        fetch(api + "/v1/public/business/identify/" + encodeURIComponent(key), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(who),
          keepalive: true
        }).catch(function () {});
      } catch (e) {}
    },
    ticket: ticket
  };
})();
`
