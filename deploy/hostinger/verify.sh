#!/usr/bin/env bash
# verify.sh: read-only health check of the Hostinger server. Changes nothing.
#
#   sudo deploy/hostinger/verify.sh                before DNS moves: asks this server directly
#   sudo deploy/hostinger/verify.sh --skip-admin   while the admin app is not set up yet
#
# Run it ON the server: the firewall drops web requests that do not come from Cloudflare.
# Exit codes: 0 all passed, 1 something failed, 2 wrong usage.
set -Eeuo pipefail

DOMAIN=${DOMAIN:-mobilecart.ph}
IP=127.0.0.1
SKIP_ADMIN=0
readonly SITE_DIR=/var/www/mobilecart-site
# Named as a bot so the admin app does not count these requests as visits.
readonly AGENT="Mozilla/5.0 (compatible; mobilecart-verify-bot/1.0)"

while [ $# -gt 0 ]; do
  case $1 in
    --domain) DOMAIN=${2:?--domain needs a value}; shift 2 ;;
    --ip) IP=${2:?--ip needs a value}; shift 2 ;;
    --skip-admin) SKIP_ADMIN=1; shift ;;
    -h | --help) sed -n '2,8s/^# \{0,1\}//p' "$0"; echo "Options: --domain NAME  --ip ADDRESS  --skip-admin"; exit 0 ;;
    *) echo "unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "run with sudo: the firewall and SSH settings are only readable by root" >&2; exit 2; }

PASSED=0
FAILED=0
# check "description" command...: passes when the command succeeds.
check() {
  local what=$1
  shift
  if "$@" >/dev/null 2>&1; then
    PASSED=$((PASSED + 1)); printf 'ok    %s\n' "$what"
  else
    FAILED=$((FAILED + 1)); printf 'FAIL  %s\n' "$what"
  fi
}
# expect "description" WANTED ACTUAL: WANTED is a regular expression for the whole value.
expect() {
  if [[ $3 =~ ^($2)$ ]]; then check "$1" true; else check "$1 (wanted $2, got '$3')" false; fi
}

request() {
  local path=$1
  shift
  curl -sk --max-time 15 -A "$AGENT" --resolve "$DOMAIN:443:$IP" --resolve "$DOMAIN:80:$IP" \
    --resolve "www.$DOMAIN:443:$IP" "$@" "$path" || true
}
status() { request "$1" -o /dev/null -w '%{http_code}' "${@:2}"; }
location() { request "$1" -o /dev/null -w '%{redirect_url}' "${@:2}"; }

echo "== Services"
units=(nginx fail2ban unattended-upgrades mobilecart-deploy.timer)
[ "$SKIP_ADMIN" = 1 ] || units+=(mobilecart-admin mobilecart-admin-update.path)
for unit in "${units[@]}"; do
  check "$unit is running" systemctl is-active --quiet "$unit"
  check "$unit starts after a reboot" systemctl is-enabled --quiet "$unit"
done
expect "Node.js is version 24" 'v24\..*' "$(/usr/bin/node --version 2>/dev/null || true)"
for tool in git ssh python3 cwebp npm; do check "$tool is installed" command -v "$tool"; done

echo "== Network"
listening=$(ss -Hltn | awk '{print $4}')
check "nginx listens on port 80" grep -q ':80$' <<<"$listening"
check "nginx listens on port 443" grep -q ':443$' <<<"$listening"
if [ "$SKIP_ADMIN" = 0 ]; then
  expect "the admin app listens on this machine only" '127\.0\.0\.1:3100' "$(grep ':3100$' <<<"$listening" | sort -u | paste -sd' ' -)"
fi
firewall=$(ufw status verbose)
check "firewall is on" grep -q '^Status: active' <<<"$firewall"
check "firewall blocks incoming by default" grep -q 'deny (incoming)' <<<"$firewall"
check "firewall allows web traffic from Cloudflare" grep -Eq '^80,443/tcp .*ALLOW IN +173\.245\.48\.0/20' <<<"$firewall"
expect "firewall allows web traffic from nobody else" 0 "$(grep -E '(^|[ ,])(80|443)[ ,/]|Nginx' <<<"$firewall" | grep -cv 'mobilecart-cloudflare' || true)"

echo "== SSH"
ssh_config=$(sshd -T -C "user=root,host=localhost,addr=127.0.0.1" 2>/dev/null || true)
check "root cannot log in" grep -qx 'permitrootlogin no' <<<"$ssh_config"
check "passwords are off" grep -qx 'passwordauthentication no' <<<"$ssh_config"

echo "== nginx and certificate"
certificate=/etc/nginx/ssl/$DOMAIN/fullchain.pem
check "nginx configuration is valid" nginx -t
check "certificate is valid for 30 more days" openssl x509 -in "$certificate" -noout -checkend $((30 * 86400))
expect "private key is readable by root only" 'root 600' "$(stat -c '%U %a' "/etc/nginx/ssl/$DOMAIN/privkey.pem" 2>/dev/null || true)"

echo "== Site (asking $IP directly, not through Cloudflare)"
for path in / /products/ /about/ /contact/; do
  expect "$path opens" 200 "$(status "https://$DOMAIN$path")"
done
# The build gives each stylesheet a content-hashed address (style.<8 hex>.css),
# so read the address the home page links instead of asking for a fixed name.
stylesheet=$(request "https://$DOMAIN/" | grep -o '/assets/css/style\.[0-9a-f]\{8\}\.css' | head -n 1 || true)
expect "the home page links the hashed stylesheet" '/assets/css/style\.[0-9a-f]{8}\.css' "$stylesheet"
if [ -n "$stylesheet" ]; then
  expect "$stylesheet opens" 200 "$(status "https://$DOMAIN$stylesheet")"
else
  check "the home page's stylesheet opens" false
fi
expect "http goes to https" "https://$DOMAIN/" "$(location "http://$DOMAIN/")"
expect "www goes to the main address" "https://$DOMAIN/about/" "$(location "https://www.$DOMAIN/about/")"
live=$(request "https://$DOMAIN/deploy/version")
expect "/deploy/version is a commit" '[0-9a-f]{40}' "$live"
site_git() { runuser -u www-data -- env HOME=/nonexistent git -C "$SITE_DIR" "$@"; }
expect "/deploy/version is the commit this build came from" "$live" "$(site_git show HEAD:SOURCE_SHA 2>/dev/null || echo none)"
expect "the site folder is on branch site-dist" site-dist "$(site_git branch --show-current 2>/dev/null || true)"
expect "the site folder has no local changes" '' "$(site_git status --porcelain 2>&1 | head -n 3)"
served_page() { cmp -s "$SITE_DIR/site/index.html" <(request "https://$DOMAIN/"); }
check "nginx serves the built site" served_page
for path in /SOURCE_SHA /.git/config /.git/HEAD /README.md /deploy/README.md /deploy/ /data/reviews.json \
  /src/ /package.json /node_modules/; do
  expect "$path is hidden" 404 "$(status "https://$DOMAIN$path")"
done

echo "== Markdown copies"
no_header() { ! grep -qi "^$1:" <<<"$2"; }
browser_accept='text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
browser_headers=$(request "https://$DOMAIN/" -H "Accept: $browser_accept" -o /dev/null -D - | tr -d '\r')
check "browser Accept gets HTML on /" grep -qi '^content-type: text/html' <<<"$browser_headers"
check "browser Accept has no X-Robots-Tag on /" no_header "x-robots-tag" "$browser_headers"
served_browser_html() { cmp -s "$SITE_DIR/site/index.html" <(request "https://$DOMAIN/" -H "Accept: $browser_accept"); }
check "browser Accept serves byte-identical HTML" served_browser_html
wildcard_headers=$(request "https://$DOMAIN/" -H "Accept: text/markdown;q=0.9, */*" -o /dev/null -D - | tr -d '\r')
check "wildcard Accept prefers HTML on /" grep -qi '^content-type: text/html' <<<"$wildcard_headers"
for path in /deploy/index.html.md /__md/index.html.md; do
  expect "$path is hidden" 404 "$(status "https://$DOMAIN$path" -H 'Accept: text/markdown')"
done
md_direct_hdrs=$(request "https://$DOMAIN/index.html.md" -o /dev/null -D - | tr -d '\r')
md_direct_code=$(status "https://$DOMAIN/index.html.md")
if [ "$md_direct_code" = 200 ]; then
  check "direct /index.html.md carries X-Robots-Tag: noindex" grep -qi '^x-robots-tag: noindex$' <<<"$md_direct_hdrs"
fi
if [ -f "$SITE_DIR/site/index.html.md" ]; then
  expect "direct /index.html.md opens" 200 "$md_direct_code"
  check "direct /index.html.md is text/markdown" grep -qi '^content-type: text/markdown; charset=utf-8$' <<<"$md_direct_hdrs"
  check "direct /index.html.md has canonical Link" grep -qi "^link: <https://$DOMAIN/>; rel=\"canonical\"$" <<<"$md_direct_hdrs"
  check "direct /index.html.md has Vary: Accept" grep -qi '^vary: accept$' <<<"$md_direct_hdrs"
  check "direct /index.html.md has Cache-Control: no-cache" grep -qi '^cache-control: no-cache$' <<<"$md_direct_hdrs"
  served_direct_md() { cmp -s "$SITE_DIR/site/index.html.md" <(request "https://$DOMAIN/index.html.md"); }
  check "direct /index.html.md matches built file" served_direct_md

  md_neg_hdrs=$(request "https://$DOMAIN/" -H 'Accept: text/markdown' -o /dev/null -D - | tr -d '\r')
  expect "Accept: text/markdown on / opens" 200 "$(status "https://$DOMAIN/" -H 'Accept: text/markdown')"
  check "Accept: text/markdown returns text/markdown" grep -qi '^content-type: text/markdown; charset=utf-8$' <<<"$md_neg_hdrs"
  check "Accept: text/markdown sends Cache-Control: no-store" grep -qi '^cache-control: no-store$' <<<"$md_neg_hdrs"
  check "Accept: text/markdown carries X-Robots-Tag: noindex" grep -qi '^x-robots-tag: noindex$' <<<"$md_neg_hdrs"
  check "Accept: text/markdown has canonical Link" grep -qi "^link: <https://$DOMAIN/>; rel=\"canonical\"$" <<<"$md_neg_hdrs"
  check "Accept: text/markdown has Vary: Accept" grep -qi '^vary: accept$' <<<"$md_neg_hdrs"
  served_neg_md() { cmp -s "$SITE_DIR/site/index.html.md" <(request "https://$DOMAIN/" -H 'Accept: text/markdown'); }
  check "Accept: text/markdown body matches built file" served_neg_md
else
  printf 'skip  Markdown body checks (%s/site/index.html.md not in build yet)\n' "$SITE_DIR"
  expect "direct /index.html.md is 404 before build lands" 404 "$md_direct_code"
  md_neg_hdrs=$(request "https://$DOMAIN/" -H 'Accept: text/markdown' -o /dev/null -D - | tr -d '\r')
  expect "Accept: text/markdown falls back to 200 before build lands" 200 "$(status "https://$DOMAIN/" -H 'Accept: text/markdown')"
  check "Accept: text/markdown falls back to HTML before build lands" grep -qi '^content-type: text/html' <<<"$md_neg_hdrs"
  check "Accept: text/markdown fallback has no X-Robots-Tag" no_header "x-robots-tag" "$md_neg_hdrs"
  served_fallback_html() { cmp -s "$SITE_DIR/site/index.html" <(request "https://$DOMAIN/" -H 'Accept: text/markdown'); }
  check "Accept: text/markdown fallback body is byte-identical HTML" served_fallback_html
fi

if [ "$SKIP_ADMIN" = 1 ]; then
  echo "== Admin app: skipped"
else
  echo "== Admin app"
  expect "/admin/ sends visitors to the login" '30[1237] https://.+' \
    "$(status "https://$DOMAIN/admin/") $(location "https://$DOMAIN/admin/")"
  for path in /admin/src/server.js /admin/.env.example /admin/package.json; do
    expect "$path is not served" '30[1237]|40[134]' "$(status "https://$DOMAIN$path")"
  done
  status "https://$DOMAIN/admin/?code=verify-query" >/dev/null
  expect "query strings of /admin/ are not logged" 0 "$(cat /var/log/nginx/mobilecart.*log | grep -c 'code=verify-query' || true)"
  check "/admin/ is never cached" grep -qi '^cache-control: no-store' <<<"$(request "https://$DOMAIN/admin/" -o /dev/null -D -)"
  expect "/api/collect accepts a page view" 204 "$(status "https://$DOMAIN/api/collect" \
    -X POST -H 'Content-Type: application/json' -H "Origin: https://$DOMAIN" --data '{"t":"view","p":"/"}')"
  check "the admin can write its npm cache" runuser -u mobilecart-admin -- test -w /var/lib/mobilecart-admin
  check "the npm registry can be reached (saves install packages from it)" \
    curl -fsS --max-time 15 -o /dev/null https://registry.npmjs.org/astro/latest
  expect "the settings file is private" 'root:mobilecart-admin 640' "$(stat -c '%U:%G %a' /etc/mobilecart-admin.env 2>/dev/null || true)"
fi

printf '\n%s passed, %s failed\n' "$PASSED" "$FAILED"
[ "$FAILED" = 0 ]
