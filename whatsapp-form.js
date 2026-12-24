/* ============================================================
   Panoptic - WhatsApp prefill mini-form
   Attaches to every form tagged with `.js-whatsapp-form`.
   Required: project type + postcode. Brief details optional.

   On submit:
     1. POSTs fire-and-forget to the Apps Script Web App with
        intent='whatsapp' so the enquiry is logged to the sheet.
     2. Opens wa.me synchronously in a new tab (same call stack as
        the click - no popup blocker, no lost user gesture).
     3. If the form sits inside a .wa-modal, briefly shows a status
        line and auto-closes the modal. Otherwise replaces the
        form with a success state for inline use (e.g. crack page).

   Also wires WhatsApp modal triggers (.qc-link[data-wa-modal-trigger])
   to open the modal accessibly.

   Analytics events fired (via window.PANOPTIC_ANALYTICS.track):
     - whatsapp_modal_open
     - whatsapp_logged_submit
     - whatsapp_opened
     - whatsapp_log_failed
   ============================================================ */

(function () {
  'use strict';

  var CONFIG = window.PANOPTIC_CONFIG || {};
  var WHATSAPP_NUMBER = '447940540903';

  function track(name, params) {
    try {
      if (window.PANOPTIC_ANALYTICS && typeof window.PANOPTIC_ANALYTICS.track === 'function') {
        window.PANOPTIC_ANALYTICS.track(name, params || {});
      } else if (typeof window.gtag === 'function') {
        window.gtag('event', name, params || {});
      }
    } catch (_) {}
  }

  function readField(form, name) {
    var el = form.elements[name];
    if (!el) return '';
    return (el.value || '').trim();
  }

  function buildPrefillUrl(payload) {
    // A page may override the prefill text by defining
    // window.PANOPTIC_WA_PREFILL(payload) -> string (e.g. the RSJ page builds
    // RSJ / wall-removal wording). Falls back to the default enquiry message.
    var override = window.PANOPTIC_WA_PREFILL;
    if (typeof override === 'function') {
      try {
        var custom = override(payload);
        if (custom) {
          if (payload.timeline) custom += '\nNeeded: ' + payload.timeline;
          return 'https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(custom);
        }
      } catch (_) {}
    }
    var lines = [
      "Hi Vijay, I'd like to enquire about a project.",
      '',
      'Project type: ' + (payload.projectType || ''),
      'Property postcode: ' + (payload.postcode || '')
    ];
    if (payload.message) lines.push('Brief details: ' + payload.message);
    if (payload.timeline) lines.push('Needed: ' + payload.timeline);
    return 'https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(lines.join('\n'));
  }

  function setStatus(form, state, message) {
    var status = form.querySelector('.form-status');
    if (!status) return;
    status.textContent = message || '';
    status.setAttribute('data-state', state || '');
  }

  function validate(form) {
    var firstInvalid = null;
    var fields = form.querySelectorAll('input, select, textarea');
    fields.forEach(function (el) {
      if (el.name === '_honey' || el.type === 'hidden') return;
      var wrap = el.closest('.field') || el.closest('.checkbox-row');
      var existing = wrap ? wrap.querySelector('.field-error') : null;
      if (existing) existing.remove();
      el.removeAttribute('aria-invalid');

      if (!el.required && !el.value) return;

      var msg = '';
      if (el.required && !el.value.trim()) {
        msg = 'This field is required.';
      } else if (el.name === 'postcode' && el.value && !/^[A-Za-z]{1,2}\d[A-Za-z0-9]?(\s?\d[A-Za-z]{2})?$/.test(el.value.trim())) {
        msg = 'Enter a valid UK postcode.';
      }

      if (msg) {
        el.setAttribute('aria-invalid', 'true');
        if (wrap) {
          var err = document.createElement('div');
          err.className = 'field-error';
          err.textContent = msg;
          wrap.appendChild(err);
        }
        if (!firstInvalid) firstInvalid = el;
      }
    });
    return firstInvalid;
  }

  // Send the WhatsApp enquiry log so it survives the wa.me window.open
  // (and the same-tab fallback fired when a popup blocker swallows the
  // new tab). A regular fetch was being cancelled mid-flight by that
  // navigation in Safari and Safari Private, dropping the Google Sheet
  // row. sendBeacon is the canonical primitive for "log then navigate";
  // fetch with keepalive:true is the documented fallback for browsers
  // without sendBeacon.
  function postToWebhook(payload) {
    var url = CONFIG.webhookUrl;
    if (!url) {
      track('whatsapp_log_failed', { reason: 'no_webhook_url' });
      return Promise.resolve();
    }

    var body = JSON.stringify(payload);

    try {
      if (typeof navigator !== 'undefined' &&
          typeof navigator.sendBeacon === 'function') {
        // text/plain keeps the request "simple" (no CORS preflight) so
        // the body lands in Apps Script's e.postData.contents as JSON,
        // identical to how the previous fetch delivered it.
        var blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
        if (navigator.sendBeacon(url, blob)) {
          return Promise.resolve();
        }
        // sendBeacon returned false (queue full / body too large /
        // unsupported origin) - fall through to fetch keepalive.
      }
    } catch (_) {}

    return fetch(url, {
      method:    'POST',
      mode:      'no-cors',
      keepalive: true,
      headers:   { 'Content-Type': 'text/plain;charset=utf-8' },
      body:      body
    }).catch(function (err) {
      track('whatsapp_log_failed', { error: String(err) });
    });
  }

  // Read PANOPTIC_SOURCE when the enquiry is sent, not when this file loads:
  // source.js is included after this script on every page, so a load-time
  // lookup was always undefined and every enquiry reached the sheet with no
  // page recorded.
  function getSource() {
    try {
      var s = window.PANOPTIC_SOURCE;
      return s && typeof s.get === 'function' ? s.get() : {};
    } catch (_) { return {}; }
  }

  // The sheet's "Source page" column is filled from sourcePage first. Put
  // the page the visitor entered the site on next to the page they enquired
  // from, so the sheet shows which page actually brought the lead in.
  function sourcePageLabel(source) {
    var page    = (source && source.page_path) || window.location.pathname;
    var landing = source && source.first_landing_page
      ? String(source.first_landing_page).split('?')[0] : '';
    return landing && landing !== page ? page + ' (landed on ' + landing + ')' : page;
  }

  function buildPayload(form) {
    var source = getSource();
    return {
      intent:           'whatsapp',
      projectType:      readField(form, 'projectType'),
      postcode:         readField(form, 'postcode'),
      message:          readField(form, 'message'),
      timeline:         readField(form, 'deadline'),
      preferredContact: 'WhatsApp',
      sourcePage:       sourcePageLabel(source),
      source:           source,
      timestamp:        new Date().toISOString()
    };
  }

  // ---- Modal open/close ----------------------------------------------------

  var lastTrigger = null;

  // Project type to preselect per page, so a visitor who already told us the
  // problem by choosing the page only has to type a postcode.
  var PAGE_PROJECT_TYPES = [
    [/chimney/, 'Chimney breast removal'],
    [/crack|subsidence/, 'Crack inspection / structural concern'],
    [/house-purchase/, 'House purchase report'],
    [/survey/, 'Structural report / survey'],
    [/rsj|load-bearing/, 'RSJ / steel beam / internal wall removal'],
    [/extension/, 'Rear / side / wrap-around extension']
  ];

  function preselectProjectType(modal) {
    var select = modal.querySelector('select[name="projectType"]');
    if (!select || select.value) return;
    var path = window.location.pathname;
    for (var i = 0; i < PAGE_PROJECT_TYPES.length; i++) {
      if (PAGE_PROJECT_TYPES[i][0].test(path)) {
        select.value = PAGE_PROJECT_TYPES[i][1];
        return;
      }
    }
  }

  function openModal(modal, trigger) {
    if (!modal) return;
    preselectProjectType(modal);
    modal.hidden = false;
    modal.removeAttribute('aria-hidden');
    document.body.classList.add('no-scroll');
    lastTrigger = trigger || null;
    setTimeout(function () {
      var first = modal.querySelector('select, input:not([type="hidden"]):not([tabindex="-1"]), textarea');
      if (first && first.name === 'projectType' && first.value) {
        first = modal.querySelector('input[name="postcode"]') || first;
      }
      if (first) { try { first.focus(); } catch (_) {} }
    }, 50);
    track('whatsapp_modal_open', { page_path: window.location.pathname });
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    if (lastTrigger) { try { lastTrigger.focus(); } catch (_) {} }
  }

  // Shared entry point - any code on the page can open the modal by calling
  // window.openWhatsAppModal(triggerEl). Used internally by all click
  // delegations below and exposed for any future inline button.
  function openWhatsAppModal(trigger) {
    var modal = document.getElementById(
      (trigger && trigger.getAttribute && trigger.getAttribute('aria-controls')) || 'waModal'
    );
    if (!modal) return false;
    openModal(modal, trigger || null);
    return true;
  }
  window.openWhatsAppModal = openWhatsAppModal;

  function wireModals() {
    var modals = document.querySelectorAll('.wa-modal');
    if (!modals.length) return;

    // Delegate clicks at the document level so handlers cover dynamically
    // injected triggers and survive any framework reflow.
    document.addEventListener('click', function (e) {
      // Open modal: any element marked as a modal trigger.
      var trigger = e.target.closest && e.target.closest('[data-whatsapp-modal-trigger]');
      if (trigger) {
        e.preventDefault();
        e.stopPropagation();
        openWhatsAppModal(trigger);
        return;
      }

      // Close modal: backdrop, close button, anything inside a modal marked
      // with data-whatsapp-modal-close.
      var closer = e.target.closest && e.target.closest('[data-whatsapp-modal-close]');
      if (closer) {
        e.preventDefault();
        var modal = closer.closest('.wa-modal');
        if (modal) closeModal(modal);
        return;
      }

      // In-page CTAs ([data-whatsapp]) used to open wa.me directly, so those
      // enquiries never reached the sheet. Route them through the same logged
      // form on every page. The wa.me href stays as the no-JS fallback.
      var cta = e.target.closest && e.target.closest('[data-whatsapp]');
      if (cta && openWhatsAppModal(cta)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Belt-and-braces for the Contact page only: if any legacy WhatsApp
      // surface ends up in the DOM (cached anchor with [data-whatsapp],
      // direct wa.me href, etc.), intercept the click and route through
      // the modal so the log + prefilled message flow is consistent.
      var path = window.location && window.location.pathname || '';
      var isContact = /\/contact\.html$/.test(path) || /\/contact\/?$/.test(path);
      if (!isContact) return;
      var legacy = e.target.closest && e.target.closest('a[href*="wa.me"], a[href*="api.whatsapp.com"], [data-whatsapp]:not([data-whatsapp-modal-trigger])');
      if (legacy) {
        e.preventDefault();
        e.stopPropagation();
        openWhatsAppModal(legacy);
      }
    }, true); // capture phase so we win against any other page handlers

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      modals.forEach(function (m) {
        if (!m.hidden) closeModal(m);
      });
    });
  }

  // ---- Form submission -----------------------------------------------------

  function submitForm(form, btn) {
    var honey = form.querySelector('input[name="_honey"]');
    if (honey && honey.value) return;

    var invalid = validate(form);
    if (invalid) {
      setStatus(form, 'error', 'Please fix the highlighted fields.');
      try { invalid.focus({ preventScroll: false }); } catch (_) { invalid.focus(); }
      return;
    }

    btn.disabled = true;

    var payload = buildPayload(form);
    var prefillUrl = buildPrefillUrl(payload);

    // Fire-and-forget log so the WhatsApp open below stays inside the
    // user-gesture stack and isn't blocked by the popup blocker. The
    // fetch reaches Apps Script even if the WhatsApp tab takes focus.
    postToWebhook(window.PANOPTIC_TIMING
      ? window.PANOPTIC_TIMING.flag(payload, payload.timeline) : payload);
    track('whatsapp_logged_submit', {
      project_type: payload.projectType,
      postcode:     payload.postcode,
      page_path:    (payload.source && payload.source.page_path) || window.location.pathname
    });

    // Open WhatsApp synchronously in the same call stack as the click.
    // No 'noopener' feature here: with it, browsers return null even when the
    // tab opened, so the check below read every open as "popup blocked", sent
    // this tab to WhatsApp too and skipped /thank-you. Cut the opener link by
    // hand instead so wa.me still can't reach back into this page.
    var opened = window.open(prefillUrl, '_blank');
    if (opened) { try { opened.opener = null; } catch (_) {} }

    // Single conversion signal for GTM / Google Ads. Fired here rather than on
    // the button click because by this point the enquiry has been posted to the
    // sheet and WhatsApp has actually been handed the prefilled message - an
    // empty or invalid form never reaches this line. Ungated by cookie consent;
    // see the note above pushLead() in analytics.js.
    try {
      if (window.PANOPTIC_ANALYTICS &&
          typeof window.PANOPTIC_ANALYTICS.pushLead === 'function') {
        window.PANOPTIC_ANALYTICS.pushLead({
          lead_type:    'whatsapp',
          lead_route:   'whatsapp',
          lead_form_id: form.id || '',
          lead_service: payload.projectType || ''
        });
      }
    } catch (_) {}

    // Open hook for page-scoped conversion tracking. Fired once WhatsApp has
    // actually been opened, carrying only minimal enquiry context (no message
    // text or full URL). A page can listen to fire its own GA4 event.
    try {
      document.dispatchEvent(new CustomEvent('panoptic:whatsapp-opened', {
        detail: {
          projectType: payload.projectType || '',
          postcode:    payload.postcode || '',
          hasMessage:  !!(payload.message && String(payload.message).trim()),
          method:      opened ? 'new_tab' : 'same_tab_fallback'
        }
      }));
    } catch (_) {}

    if (!opened) {
      // Popup blocked - fall back to same-tab navigation.
      track('whatsapp_opened', { method: 'same_tab_fallback' });
      window.location.href = prefillUrl;
      return;
    }
    track('whatsapp_opened', { method: 'new_tab' });

    // Send this tab to the dedicated /thank-you URL so the enquiry registers as
    // a real page view - the one conversion signal no page rewording can break.
    // Deliberately after a short delay: navigating the opener in the same tick
    // can cancel a still-settling popup on some mobile browsers, and it leaves
    // the success state below on screen while WhatsApp takes focus. The
    // popup-blocked branch above is excluded because that tab is already on its
    // way to WhatsApp; those rely on the panoptic_lead dataLayer push instead.
    setTimeout(function () {
      try {
        window.location.assign('/thank-you?type=whatsapp&service=' +
          encodeURIComponent(payload.projectType || ''));
      } catch (_) {}
    }, 400);

    var modal = form.closest('.wa-modal');
    if (modal) {
      // Modal context - brief confirmation, then close.
      setStatus(form, 'success', 'WhatsApp opened in a new tab. We\u2019ve logged your enquiry.');
      setTimeout(function () {
        closeModal(modal);
        form.reset();
        setStatus(form, '', '');
        btn.disabled = false;
      }, 1500);
    } else {
      // Inline context - replace the form with a success state.
      form.innerHTML =
        '<div class="form-success" role="status" aria-live="polite">' +
          '<h3>Opening WhatsApp&hellip;</h3>' +
          '<p>If WhatsApp didn&rsquo;t open automatically, ' +
          '<a href="' + prefillUrl + '" target="_blank" rel="noopener">tap here</a> to send your message.</p>' +
        '</div>';
    }
  }

  function enhance(form) {
    form.setAttribute('novalidate', 'novalidate');
    if (window.PANOPTIC_TIMING) window.PANOPTIC_TIMING.attach(form);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      if (!btn) return;
      submitForm(form, btn);
    });

    form.addEventListener('input', function (e) {
      var el = e.target;
      if (el && el.getAttribute && el.getAttribute('aria-invalid') === 'true') {
        var wrap = el.closest('.field') || el.closest('.checkbox-row');
        var existing = wrap ? wrap.querySelector('.field-error') : null;
        if (existing) existing.remove();
        el.removeAttribute('aria-invalid');
      }
    });
  }

  // ---- Modal template (single source of truth) ----------------------------
  // Injected on every page if not already present. Lets the floating FAB and
  // any [data-whatsapp-modal-trigger] open the same enquiry flow regardless
  // of which page they sit on, without duplicating the markup per page.
  var MODAL_TEMPLATE =
    '<div class="wa-modal" id="waModal" role="dialog" aria-modal="true" aria-labelledby="wa-modal-title" aria-hidden="true" hidden>' +
      '<div class="wa-modal-backdrop" data-whatsapp-modal-close tabindex="-1"></div>' +
      '<div class="wa-modal-panel" role="document">' +
        '<button type="button" class="wa-modal-close" aria-label="Close WhatsApp enquiry form" data-whatsapp-modal-close>' +
          '<span aria-hidden="true">&times;</span>' +
        '</button>' +
        '<h2 id="wa-modal-title">Open WhatsApp with your details ready to send.</h2>' +
        '<p class="wa-modal-sub">Project type and postcode are enough to start. Brief details are optional. You can add photos once WhatsApp opens.</p>' +
        '<form class="contact-form js-whatsapp-form" id="whatsappFormModal" aria-label="WhatsApp enquiry" novalidate>' +
          '<div class="form-honey" aria-hidden="true">' +
            '<label for="wa-modal-honey">Leave this field empty</label>' +
            '<input type="text" id="wa-modal-honey" name="_honey" tabindex="-1" autocomplete="off">' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="field">' +
              '<label for="wa-modal-projectType">Project type *</label>' +
              '<select id="wa-modal-projectType" name="projectType" required>' +
                '<option value="">Select one&hellip;</option>' +
                '<option>Crack inspection / structural concern</option>' +
                '<option>Chimney breast removal</option>' +
                '<option>RSJ / steel beam / internal wall removal</option>' +
                '<option>Rear / side / wrap-around extension</option>' +
                '<option>Loft conversion</option>' +
                '<option>Garage conversion</option>' +
                '<option>Architectural design</option>' +
                '<option>Planning support</option>' +
                '<option>House purchase report</option>' +
                '<option>Structural report / survey</option>' +
                '<option>Other / not sure</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="field">' +
              '<label for="wa-modal-postcode">Property postcode *</label>' +
              '<input type="text" id="wa-modal-postcode" name="postcode" required autocomplete="postal-code" autocapitalize="characters" spellcheck="false" placeholder="e.g. SW6 2AD">' +
            '</div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="field">' +
              '<label for="wa-modal-message">Brief details (optional)</label>' +
              '<textarea id="wa-modal-message" name="message" placeholder="A sentence or two about the project."></textarea>' +
            '</div>' +
          '</div>' +
          '<button type="submit" class="btn btn-primary form-submit">' +
            'Open WhatsApp <span class="arrow" aria-hidden="true">&rarr;</span>' +
          '</button>' +
          '<div class="form-status" role="status" aria-live="polite"></div>' +
        '</form>' +
      '</div>' +
    '</div>';

  function ensureModalExists() {
    if (document.getElementById('waModal')) return;
    var holder = document.createElement('div');
    holder.innerHTML = MODAL_TEMPLATE;
    document.body.appendChild(holder.firstChild);
  }

  // Inject the modal first so the form inside is visible to enhance() and
  // the document-level click delegation has a target.
  ensureModalExists();
  document.querySelectorAll('.js-whatsapp-form').forEach(enhance);
  wireModals();
})();
