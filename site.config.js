/* ============================================================
   Panoptic - site configuration
   Single source of truth for analytics and the Apps Script
   webhook that handles enquiry sheet append + email.
   ============================================================ */

(function () {
  'use strict';

  // 1) Canonical production origin (no trailing slash).
  var SITE_URL = 'https://www.panopticdesign.co.uk';

  // 2) Apps Script Web App URL (deployed /exec endpoint).
  //    Handles sheet append + email. Recipient lists live INSIDE the
  //    Apps Script and are never embedded in this frontend code.
  //    The script has an IS_PRODUCTION flag that routes:
  //      - production -> info@panopticdesign.co.uk, panopticdesign@outlook.com
  //      - test       -> skhanbhai@hotmail.com only
  var WEBHOOK_URL = 'https://script.google.com/macros/s/AKfycbzI0fgA5h9iRcma9bw4WBHW_hnndbdSWUv4dQO1XT5vFjbCSD_piHDWJ8aV2ziVsGA/exec';

  // 3) Public-facing fallback email shown to users only when a submission
  //    fails. NOT a delivery destination - delivery is fixed inside the
  //    Apps Script (production only, info@panopticdesign.co.uk).
  var PUBLIC_EMAIL = 'info@panopticdesign.co.uk';

  // 4) Google Analytics 4 measurement ID. The inline gtag.js tag in every
  //    page's <head> already loads gtag.js and runs gtag('config', ...);
  //    this constant lets analytics.js fire track() events through the
  //    same property and stays in sync if the ID ever changes.
  var GA4_MEASUREMENT_ID = 'G-ZMFX3LH88K';

  window.PANOPTIC_CONFIG = {
    siteUrl:     SITE_URL,
    webhookUrl:  WEBHOOK_URL,
    publicEmail: PUBLIC_EMAIL,
    ga4Id:       GA4_MEASUREMENT_ID
  };

  /* -------------------------------------------------------------
     The Apps Script has a mode switch at the top:
       const IS_PRODUCTION = true;
     When true, mail goes to PRODUCTION_RECIPIENTS
     (info@panopticdesign.co.uk + panopticdesign@outlook.com).
     When false, mail goes to TEST_RECIPIENTS (skhanbhai@hotmail.com).
     skhanbhai@hotmail.com is NEVER in the production list.
     To change recipients or mode, edit the constants at the top of
     the Apps Script and redeploy a new version of the existing
     Web App (Manage deployments -> Edit -> New version -> Deploy).
     ------------------------------------------------------------- */
})();

/* ============================================================
   "When do you need it?" - one optional question on every enquiry
   and WhatsApp form, added here so the wording lives in one place.
   form.js and whatsapp-form.js call attach() and flag().

   Express is only offered for services it covers (EXPRESS_SERVICES).
   flag() puts EXPRESS: or URGENT: at the front of projectType, which
   the Apps Script uses for the email subject and the sheet's
   "Project type" column, so neither needs changing.
   ============================================================ */
(function () {
  'use strict';

  var EXPRESS_SERVICES = /extension|loft|steel beam|chimney breast removal|structural report/i;
  var EXPRESS = 'Express service (3 working days)';
  var URGENT  = 'As soon as possible';
  var OPTIONS = ['No fixed deadline', 'Within the next month', URGENT];
  var count = 0;

  function serviceOf(form) {
    var el = form.elements['service'] || form.elements['projectType'];
    return el ? String(el.value || '') : '';
  }

  function refresh(form) {
    var select = form.elements['deadline'];
    if (!select) return;
    var option = select.querySelector('option[data-express]');
    var want = form.getAttribute('data-want-express');
    var service = serviceOf(form);
    // Someone who clicked "Ask about express" keeps the choice until they pick
    // a service it does not cover.
    var covered = EXPRESS_SERVICES.test(service) || (!!want && !service);
    if (covered && !option) {
      option = document.createElement('option');
      option.textContent = EXPRESS;
      option.setAttribute('data-express', '');
      select.appendChild(option);
      if (want && (!select.value || select.value === URGENT)) select.value = EXPRESS;
    } else if (!covered && option) {
      if (select.value === EXPRESS) select.value = URGENT;
      option.remove();
    }
  }

  // An optional question must never stop a form from working.
  function attach(form) {
    try { addQuestion(form); } catch (_) {}
  }

  function addQuestion(form) {
    if (form.elements['deadline']) return;
    var id = 'deadline-' + (++count);
    var row = document.createElement('div');
    row.className = 'form-row';
    row.innerHTML =
      '<div class="field"><label for="' + id + '">When do you need it?</label>' +
      '<select id="' + id + '" name="deadline"><option value="">Select one (optional)</option>' +
      OPTIONS.map(function (o) { return '<option>' + o + '</option>'; }).join('') +
      '</select></div>';
    // The contact page keeps the question closed until it is wanted.
    var slot = form.querySelector('[data-deadline-slot]');
    var area = form.querySelector('textarea[name="message"]');
    var before = (area && area.closest('.form-row')) || form.querySelector('button[type="submit"]');
    if (slot) slot.appendChild(row);
    else before.parentNode.insertBefore(row, before);
    refresh(form);
    form.addEventListener('change', function () { refresh(form); });
    form.addEventListener('focusin', function () { refresh(form); });
  }

  function wantExpress(form) {
    if (!form) return;
    form.setAttribute('data-want-express', '1');
    var slot = form.querySelector('[data-deadline-slot]');
    if (slot) slot.open = true;
    refresh(form);
    var select = form.elements['deadline'];
    if (select && select.querySelector('option[data-express]')) select.value = EXPRESS;
  }

  // Copy of the payload with the flag added. The original stays clean for
  // analytics and the WhatsApp message.
  function flag(payload, deadline) {
    var prefix = deadline === EXPRESS ? 'EXPRESS: ' : deadline === URGENT ? 'URGENT: ' : '';
    if (!prefix) return payload;
    var copy = {};
    Object.keys(payload).forEach(function (k) { copy[k] = payload[k]; });
    copy.projectType = prefix + (payload.projectType || payload.service || 'General enquiry');
    return copy;
  }

  // "Ask about express" buttons choose Express in the form they lead to.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.express a.btn[href^="#"]');
    if (!a) return;
    var target = document.querySelector(a.getAttribute('href'));
    wantExpress(target && target.querySelector('.js-enquiry-form'));
  });
  document.addEventListener('DOMContentLoaded', function () {
    if (/[?&]timing=express\b/.test(window.location.search)) {
      wantExpress(document.querySelector('.js-enquiry-form'));
    }
  });

  window.PANOPTIC_TIMING = { attach: attach, flag: flag };
})();
