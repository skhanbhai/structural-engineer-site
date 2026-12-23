/* ============================================================
   Automika agency credit banner: click tracking only

   The banner markup is static HTML in every page, directly after
   </footer>, so crawlers that don't run scripts can read the link.
   It used to be injected from this file. To change the wording or
   link, edit the .am-credit block in every *.html page. Styles:
   .am-credit in styles.css.

   Link policy: followed (a genuine agency credit, do NOT add
   rel="nofollow"), brand-name anchor text and no UTM tags, so the
   link points at the canonical case-study URL. Clicks are measured
   by automika_credit_click through the consent-gated
   PANOPTIC_ANALYTICS wrapper. Approved by Panoptic (Vijay)
   23 Dec 2026.
   ============================================================ */

(function () {
  'use strict';

  var mark = document.querySelector('[data-automika-credit-link]');
  if (!mark) return;

  mark.addEventListener('click', function () {
    try {
      if (window.PANOPTIC_ANALYTICS &&
          typeof window.PANOPTIC_ANALYTICS.trackEvent === 'function') {
        window.PANOPTIC_ANALYTICS.trackEvent('automika_credit_click', {
          link_url:      mark.href,
          link_location: 'footer_credit'
        });
      }
    } catch (_) {}
  });
})();
