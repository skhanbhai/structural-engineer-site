#!/usr/bin/env bash
# Deploy the site, then prove the enquiry path still reaches the Worker.
#
# Why this exists: on 15 Aug 2026 a run_worker_first change left
# /api/contact off the list. The asset layer then answered every form POST
# with a 405, form.js fell back to the unconfirmed direct POST, and the lead
# still landed in the sheet, so nothing looked broken. But that fallback never
# redirects to /thank-you, so no form enquiry counted as a Google Ads
# conversion for ~11 weeks.
#
# The check sends deliberately invalid JSON. The Worker rejects it with a 400
# before forwarding anything, so it never creates a sheet row, emails anyone
# or fires a conversion. Any other status means the route is broken.
#
# Usage: scripts/deploy.sh            (run from anywhere)

set -euo pipefail

SITE="https://www.panopticdesign.co.uk"
cd "$(dirname "$0")/.."

npx -y wrangler@4 deploy

echo
echo "Checking the live enquiry route..."

fail=0

status=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' --data 'not-json' \
  "$SITE/api/contact")
if [ "$status" = "400" ]; then
  echo "  ok   POST /api/contact reaches the Worker (400 on bad JSON)"
else
  echo "  FAIL POST /api/contact returned $status, expected 400."
  echo "       Forms will still save leads but will NOT redirect to /thank-you"
  echo "       or count as Google Ads conversions. Check run_worker_first."
  fail=1
fi

thanks=$(curl -s "$SITE/thank-you")
if printf '%s' "$thanks" | grep -q 'GTM-NFZB3T47'; then
  echo "  ok   /thank-you serves the GTM container"
else
  echo "  FAIL /thank-you is missing GTM-NFZB3T47, so the Ads conversion tag cannot fire."
  fail=1
fi

if [ "$fail" -ne 0 ]; then
  echo
  echo "Deploy is live but the enquiry tracking is broken."
  echo "Roll back with: npx wrangler@4 rollback"
  exit 1
fi

echo
echo "Deploy verified."

# Make sure Cloudflare is not blocking search or AI crawlers. This is a
# dashboard setting, so it also runs daily in GitHub Actions. A failure here
# never rolls back the deploy, it just shouts.
echo
scripts/check-ai-access.sh || echo "  warn Crawlers are blocked (see above). The deploy itself is fine."

# Tell Bing (and the other IndexNow engines) every page in the sitemap may
# have changed. ChatGPT and Copilot search through Bing's index, which on
# 13 Dec 2026 still held old titles weeks after a change. The key file
# e701ce0266cfa002a7a50262cea3a2bf.txt at the site root proves ownership.
# A failed ping never fails the deploy.
echo
echo "Pinging IndexNow..."
urls=$(grep -o '<loc>[^<]*</loc>' sitemap.xml | sed 's/<[^>]*>//g' | python3 -c 'import json,sys; print(json.dumps([l.strip() for l in sys.stdin if l.strip()]))')
body=$(printf '{"host":"www.panopticdesign.co.uk","key":"e701ce0266cfa002a7a50262cea3a2bf","keyLocation":"%s/e701ce0266cfa002a7a50262cea3a2bf.txt","urlList":%s}' "$SITE" "$urls")
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json; charset=utf-8' --data "$body" https://api.indexnow.org/indexnow || true)
case "$code" in
  200|202) echo "  ok   IndexNow accepted the sitemap URLs ($code)" ;;
  *)       echo "  warn IndexNow returned $code (deploy is still fine)" ;;
esac
