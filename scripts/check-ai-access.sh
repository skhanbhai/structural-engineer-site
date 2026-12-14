#!/usr/bin/env bash
# Check that search engines and AI assistants can still read the site.
#
# Why this exists: until 14 Dec 2026 the Cloudflare setting "AI Crawler and
# Agent access policies" had Training set to "Disallow". Cloudflare answered
# GPTBot, ClaudeBot, PerplexityBot, CCBot, Amazonbot and others with a 403
# "Your request was blocked." Nothing in the repo showed it: robots.txt said
# Allow, every page loaded in a browser and no deploy touched it. It was a
# dashboard setting, so this check runs on a schedule (GitHub Actions) as well
# as after every deploy.
#
# It fetches a few key pages with each crawler's user agent. A page passes if
# it returns 200 and contains real page text, not a block or challenge page.
# It also fails if robots.txt starts disallowing any of these crawlers (for
# example if Cloudflare's "Bot Preference Sync" is switched on).
#
# Usage: scripts/check-ai-access.sh     (exit 1 if anything is blocked)

set -uo pipefail

SITE="https://www.panopticdesign.co.uk"
PAGES=(/ /crack-inspection-london /chimney-breast-removal-structural-engineer-london /llms.txt)
# Text every HTML page carries. A block or challenge page will not have it.
MARKER="Panoptic"

# name|user agent. Search and assistant crawlers first: those decide whether
# ChatGPT, Perplexity, Claude, Copilot and Google's AI answers can cite us.
BOTS=(
  "Googlebot|Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
  "Bingbot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116 Safari/537.36"
  "OAI-SearchBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot"
  "ChatGPT-User|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot"
  "GPTBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"
  "PerplexityBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)"
  "Perplexity-User|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)"
  "ClaudeBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"
  "Claude-SearchBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +searchbot@anthropic.com)"
  "Claude-User|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)"
  "Applebot|Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)"
  "CCBot|CCBot/2.0 (https://commoncrawl.org/faq/)"
  "Amazonbot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119 Safari/537.36"
  "DuckAssistBot|DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)"
)

fail=0
echo "Checking crawler access to $SITE ..."

for entry in "${BOTS[@]}"; do
  name="${entry%%|*}"; ua="${entry#*|}"
  bad=""
  for page in "${PAGES[@]}"; do
    body=$(curl -s -A "$ua" -w $'\n%{http_code}' --max-time 20 "$SITE$page")
    code="${body##*$'\n'}"; body="${body%$'\n'*}"
    if [ "$code" != "200" ] || ! grep -q "$MARKER" <<<"$body"; then
      bad="$bad $page($code)"
    fi
  done
  if [ -z "$bad" ]; then
    echo "  ok   $name"
  else
    echo "  FAIL $name blocked:$bad"
    fail=1
  fi
done

# robots.txt: our file allows everything. Fail if any of these names, or *,
# gets a "Disallow: /" (Cloudflare can prepend rules to robots.txt).
robots=$(curl -s --max-time 20 "$SITE/robots.txt")
blocked=$(printf '%s\n' "$robots" | awk '
  tolower($1)=="user-agent:" { if (!ingroup) agents=""; agents=agents" "$2; ingroup=1; next }
  tolower($1)=="disallow:" && $2=="/" { print agents }
  { if (tolower($1)!="user-agent:") ingroup=0 }' | tr -s ' ' '\n' | sed '/^$/d' | sort -u | tr '\n' ' ')
if [ -n "$blocked" ]; then
  echo "  FAIL robots.txt disallows the whole site for: $blocked"
  fail=1
else
  echo "  ok   robots.txt blocks nobody"
fi

if [ "$fail" -ne 0 ]; then
  echo
  echo "Some crawlers are blocked. In Cloudflare open panopticdesign.co.uk >"
  echo "Security > Settings > 'AI Crawler and Agent access policies' and set"
  echo "Search, Training and Agents to 'Allow (do not block)'. Also check"
  echo "AI Crawl Control > Security for any crawler switched to Block."
  exit 1
fi
echo "All crawlers can read the site."
