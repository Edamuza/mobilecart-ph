#!/usr/bin/env bash
# test-markdown.sh: verify nginx Markdown content-negotiation and .md serving rules.
#
# Usage:
#   deploy/test-markdown.sh [--old-build] [BASE_URL] [MISSING_COPY_PATH]
#
# Options:
#   --old-build       test against a build WITHOUT index.html.md copies (proves
#                     server-first rollout is clean: HTML fallback and 404 on .md)
#
# Defaults:
#   BASE_URL          = http://127.0.0.1:4400
#   MISSING_COPY_PATH = "" (pass e.g. /about/ when running against a test site
#                           where about/index.html.md was removed)
#
# Exit codes: 0 all checks passed, 1 at least one check failed, 2 wrong usage.
set -Eeuo pipefail

OLD_BUILD=0
POSITIONAL=()
while [ $# -gt 0 ]; do
  case $1 in
    --old-build) OLD_BUILD=1; shift ;;
    -h | --help) sed -n '2,17s/^# \{0,1\}//p' "$0"; exit 0 ;;
    -*) echo "unknown option: $1 (try --help)" >&2; exit 2 ;;
    *) POSITIONAL+=("$1"); shift ;;
  esac
done

BASE=${POSITIONAL[0]:-http://127.0.0.1:4400}
MISSING_PATH=${POSITIONAL[1]:-}
PAGE=/products/iphone-18-pro/
CHROME_ACCEPT='text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7'
CHROME_UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
GOOGLEBOT_ACCEPT='text/html,application/xhtml+xml,application/signed-exchange;v=b3,application/xml;q=0.9,*/*;q=0.8'
GOOGLEBOT_UA='Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

PASSED=0
FAILED=0
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

pass() { PASSED=$((PASSED + 1)); printf 'PASS  %s\n' "$*"; }
fail() { FAILED=$((FAILED + 1)); printf 'FAIL  %s\n' "$*"; }

# fetch PATH [curl args...]
# Saves headers to $TMP/h, body to $TMP/b, status to $STATUS, wire body size to $BYTES.
fetch() {
  local path=$1
  shift
  local meta
  meta=$(curl -sS -D "$TMP/h" -o "$TMP/b" -w '%{http_code} %{size_download}' "$@" "$BASE$path")
  STATUS=${meta%% *}
  BYTES=${meta#* }
}

hdr() {
  # Return matching header lines (case-insensitive), CR stripped.
  tr -d '\r' < "$TMP/h" | grep -i "^$1:" || true
}

assert_eq() {
  local label=$1 want=$2 got=$3
  if [ "$got" = "$want" ]; then pass "$label ($got)"; else fail "$label (want '$want', got '$got')"; fi
}

assert_hdr() {
  local label=$1 name=$2 want=$3 got
  got=$(hdr "$name" | sed "s/^[^:]*:[[:space:]]*//")
  if grep -qxF "$want" <<<"$got"; then
    pass "$label ($name: $want)"
  else
    fail "$label (want '$name: $want', got '${got:-<absent>}')"
  fi
}

assert_no_hdr() {
  local label=$1 name=$2 got
  got=$(hdr "$name")
  if [ -z "$got" ]; then
    pass "$label (no $name)"
  else
    fail "$label (unexpected header: $got)"
  fi
}

assert_body_starts() {
  local label=$1 prefix=$2 first
  first=$(head -n 1 "$TMP/b")
  if [[ $first == "$prefix"* ]]; then
    pass "$label (body starts '$prefix', $BYTES bytes)"
  else
    fail "$label (body starts '$first', expected '$prefix')"
  fi
}

check_html_page() {
  local label=$1 path=$2
  shift 2
  fetch "$path" "$@"
  assert_eq "$label status" 200 "$STATUS"
  assert_hdr "$label content-type" "Content-Type" "text/html"
  assert_hdr "$label cache-control" "Cache-Control" "no-cache"
  assert_hdr "$label vary" "Vary" "Accept"
  assert_no_hdr "$label x-robots-tag" "X-Robots-Tag"
  assert_no_hdr "$label link" "Link"
  assert_body_starts "$label html" "<!DOCTYPE html>"
}

check_md_negotiated() {
  local label=$1 path=$2 canonical=$3
  shift 3
  if [ "$OLD_BUILD" = 1 ]; then
    check_html_page "$label (old-build HTML fallback)" "$path" "$@"
    return
  fi
  fetch "$path" "$@"
  assert_eq "$label status" 200 "$STATUS"
  assert_hdr "$label content-type" "Content-Type" "text/markdown; charset=utf-8"
  assert_hdr "$label cache-control" "Cache-Control" "no-store"
  assert_hdr "$label x-robots-tag" "X-Robots-Tag" "noindex"
  assert_hdr "$label vary" "Vary" "Accept"
  assert_hdr "$label link" "Link" "<$canonical>; rel=\"canonical\""
  assert_body_starts "$label markdown" "# "
}

check_md_direct() {
  local label=$1 path=$2 canonical=$3
  shift 3
  if [ "$OLD_BUILD" = 1 ]; then
    fetch "$path" "$@"
    assert_eq "$label (old-build 404)" 404 "$STATUS"
    assert_no_hdr "$label (old-build no Link)" "Link"
    assert_no_hdr "$label (old-build no X-Robots-Tag)" "X-Robots-Tag"
    return
  fi
  fetch "$path" "$@"
  assert_eq "$label status" 200 "$STATUS"
  assert_hdr "$label content-type" "Content-Type" "text/markdown; charset=utf-8"
  assert_hdr "$label cache-control" "Cache-Control" "no-cache"
  assert_hdr "$label x-robots-tag" "X-Robots-Tag" "noindex"
  assert_hdr "$label vary" "Vary" "Accept"
  assert_hdr "$label link" "Link" "<$canonical>; rel=\"canonical\""
  assert_body_starts "$label markdown" "# "
}

# check_accept_matrix EXPECT LABEL ACCEPT [EXTRA_CURL_ARGS...]
# EXPECT is "md" or "html" (under --old-build, "md" expects HTML fallback).
check_accept_matrix() {
  local want=$1 label=$2 accept=$3
  shift 3
  if [ "$want" = md ]; then
    check_md_negotiated "$label" "$PAGE" "https://mobilecart.ph$PAGE" -H "Accept: $accept" "$@"
  else
    check_html_page "$label" "$PAGE" -H "Accept: $accept" "$@"
  fi
}

echo "== 1. Browser & Googlebot & wildcard & empty Accept -> HTML"
check_html_page "Chrome Accept on product" "$PAGE" -A "$CHROME_UA" -H "Accept: $CHROME_ACCEPT"
cp "$TMP/b" "$TMP/html_chrome"
check_html_page "Googlebot on product" "$PAGE" -A "$GOOGLEBOT_UA" -H "Accept: $GOOGLEBOT_ACCEPT"
cp "$TMP/b" "$TMP/html_googlebot"
if cmp -s "$TMP/html_chrome" "$TMP/html_googlebot"; then
  pass "Chrome and Googlebot HTML bodies are byte-identical ($(wc -c < "$TMP/html_chrome" | tr -d ' ') bytes)"
else
  fail "Chrome and Googlebot HTML bodies differ"
fi
check_html_page "Accept: */*" "$PAGE" -H "Accept: */*"
check_html_page "No Accept header" "$PAGE" -H "Accept:"

echo "== 2. Content negotiation: RFC 9110 wildcards, q-values, duplicates, params, case, long headers"
check_md_negotiated "Accept: text/markdown (home)" "/" "https://mobilecart.ph/" -H "Accept: text/markdown"

# Basic & case/whitespace
check_accept_matrix md   "exact text/markdown"                                 "text/markdown"
check_accept_matrix md   "uppercase TEXT/MARKDOWN"                             "TEXT/MARKDOWN"
check_accept_matrix md   "leading/trailing spaces around text/markdown"        "  text/markdown  "
check_accept_matrix md   "text/plain, text/markdown"                           "text/plain, text/markdown"
check_accept_matrix md   "Googlebot UA with Accept: text/markdown (no UA)"     "text/markdown" -A "$GOOGLEBOT_UA"

# Explicit q comparisons against text/html
check_accept_matrix md   "text/markdown, text/html;q=0.9"                      "text/markdown, text/html;q=0.9"
check_accept_matrix html "text/html, text/markdown;q=0.9"                      "text/html, text/markdown;q=0.9"
check_accept_matrix md   "text/html;q=0.5, text/markdown;q=0.9"                "text/html;q=0.5, text/markdown;q=0.9"
check_accept_matrix md   "uppercase Q and spaces"                              "TEXT/MARKDOWN ; Q=0.9 , TEXT/HTML ; q=0.1"
check_accept_matrix md   "spaces after semicolon (md wins)"                    "text/markdown; q=0.8, text/html; q=0.5"
check_accept_matrix html "spaces after semicolon (html wins)"                  "text/markdown; q=0.5, text/html; q=0.8"
check_accept_matrix html "spaces after semicolon (md q=0 -> html)"             "text/markdown; q=0.0"
check_accept_matrix md   "text/markdown;q=1.0, text/html;q=0.99"               "text/markdown;q=1.0, text/html;q=0.99"
check_accept_matrix md   "text/markdown;q=1, text/html;q=0.999"                "text/markdown;q=1, text/html;q=0.999"
check_accept_matrix md   "text/html;q=0.95, text/markdown;q=0.951"             "text/html;q=0.95, text/markdown;q=0.951"
check_accept_matrix md   "text/html;q=0.90, text/markdown;q=0.91"              "text/html;q=0.90, text/markdown;q=0.91"
check_accept_matrix html "text/html;q=0.951, text/markdown;q=0.95"             "text/html;q=0.951, text/markdown;q=0.95"
check_accept_matrix md   "text/markdown;q=0.001, text/html;q=0.000"            "text/markdown;q=0.001, text/html;q=0.000"
check_accept_matrix md   "text/markdown;q=0.5, text/html;q=0"                  "text/markdown;q=0.5, text/html;q=0"

# Ties -> HTML
check_accept_matrix html "tie: text/markdown, text/html"                       "text/markdown, text/html"
check_accept_matrix html "tie: text/html, text/markdown"                       "text/html, text/markdown"
check_accept_matrix html "tie: text/markdown;q=1.0, text/html"                 "text/markdown;q=1.0, text/html"
check_accept_matrix html "tie: text/markdown;q=1, text/html;q=1.000"           "text/markdown;q=1, text/html;q=1.000"
check_accept_matrix html "tie: text/markdown;q=0.5, text/html;q=0.50"          "text/markdown;q=0.5, text/html;q=0.50"
check_accept_matrix html "tie: text/markdown, */*"                             "text/markdown, */*"
check_accept_matrix html "tie: text/markdown, text/*"                          "text/markdown, text/*"

# RFC 9110 wildcards: q(HTML) = text/html > text/* > */*
check_accept_matrix html "wildcard: text/markdown;q=0.9, */*"                  "text/markdown;q=0.9, */*"
check_accept_matrix html "wildcard: text/*, text/markdown;q=0.5"               "text/*, text/markdown;q=0.5"
check_accept_matrix html "wildcard: text/markdown;q=0.5, */*;q=0.9"            "text/markdown;q=0.5, */*;q=0.9"
check_accept_matrix md   "wildcard: text/markdown, */*;q=0.1"                  "text/markdown, */*;q=0.1"
check_accept_matrix md   "wildcard: text/markdown;q=0.8, text/*;q=0.5"         "text/markdown;q=0.8, text/*;q=0.5"
check_accept_matrix md   "specificity: text/* overrides */* (0.2 vs 0.9)"      "text/markdown;q=0.5, text/*;q=0.2, */*;q=0.9"
check_accept_matrix md   "specificity: text/html;q=0 overrides */*"            "text/markdown;q=0.5, text/html;q=0, */*"
check_accept_matrix md   "specificity: text/*;q=0 overrides */*"               "text/markdown;q=0.5, text/*;q=0, */*"
check_accept_matrix md   "specificity: text/html;q=0.9 overrides */* (md=1)"   "text/markdown, text/html;q=0.9, */*"
check_accept_matrix html "wildcard: text/*"                                    "text/*"
check_accept_matrix html "wildcard: uppercase TEXT/*, text/markdown;q=0.5"     "TEXT/*, text/markdown;q=0.5"

# Zero, invalid q, non-matching types
check_accept_matrix html "zero: text/markdown;q=0"                             "text/markdown;q=0"
check_accept_matrix html "zero: text/markdown;q=0.000"                         "text/markdown;q=0.000"
check_accept_matrix html "invalid q: text/markdown;q=1.0001"                   "text/markdown;q=1.0001"
check_accept_matrix html "non-match: text/markdownx"                           "text/markdownx"
check_accept_matrix html "non-match: application/markdown"                     "application/markdown"

# Parameters before and after q
check_accept_matrix md   "param before q: text/markdown;charset=utf-8;q=0.8"   "text/markdown;charset=utf-8;q=0.8"
check_accept_matrix md   "param before q with spaces"                          "text/markdown; charset=utf-8; q=0.8"
check_accept_matrix md   "param before and after q"                            "text/markdown;charset=utf-8;q=0.8;ext=1, text/html;q=0.5"
check_accept_matrix html "param before q on html (implicit q=1)"               "text/html;level=1, text/markdown"

# Duplicate text/html entries (policy: first valid entry wins)
check_accept_matrix html "dup html (first implicit q=1 wins): html, md, html;q=0.1" "text/html, text/markdown, text/html;q=0.1"
check_accept_matrix md   "dup html (first q=0.9 wins): html;q=0.9, html;q=1, md;q=0.95" "text/html;q=0.9, text/html;q=1, text/markdown;q=0.95"
check_accept_matrix html "dup html (first q=1 wins): html;q=1, html;q=0.1, md;q=0.95" "text/html;q=1, text/html;q=0.1, text/markdown;q=0.95"
check_accept_matrix html "dup html (invalid first skipped): html;q=1.0001, html;q=0.8, md;q=0.5" "text/html;q=1.0001, text/html;q=0.8, text/markdown;q=0.5"

# Very long headers (~7.4 KB)
filler=""
for i in $(seq 0 299); do
  filler+="${filler:+,}application/x-f${i};q=0.1"
done
check_accept_matrix md   "very long Accept (${#filler} B filler, md first)"    "text/markdown, $filler"
check_accept_matrix md   "very long Accept (${#filler} B filler, md last)"     "$filler, text/markdown"
check_accept_matrix html "very long Accept (${#filler} B filler, */* wins)"    "text/markdown;q=0.5, $filler, */*"

echo "== 3. Direct .md addresses (index.html.md only)"
check_md_direct "Direct product index.html.md (Chrome Accept)" "${PAGE}index.html.md" "https://mobilecart.ph$PAGE" -A "$CHROME_UA" -H "Accept: $CHROME_ACCEPT"
check_md_direct "Direct home index.html.md" "/index.html.md" "https://mobilecart.ph/" -H "Accept: */*"

echo "== 4. Non-page .md paths, /deploy/ 404 headers, and internal prefix"
for blocked in /README.md /content/posts/x.md /products/iphone-18-pro.md /products/README.MD /deploy/README.md /deploy/index.html.md /.git/index.html.md /__md/index.html.md /__md/products/iphone-18-pro/index.html.md; do
  fetch "$blocked" -H "Accept: text/markdown"
  assert_eq "Blocked $blocked" 404 "$STATUS"
done
fetch "/deploy/" -H "Accept: $CHROME_ACCEPT"
assert_eq "/deploy/ 404 status" 404 "$STATUS"
assert_hdr "/deploy/ 404 cache-control" "Cache-Control" "no-cache"
assert_hdr "/deploy/ 404 nosniff" "X-Content-Type-Options" "nosniff"

echo "== 5. Missing .md copy fallback"
if [ "$OLD_BUILD" = 1 ]; then
  check_html_page "Old-build /about/ falls back to HTML" "/about/" -H "Accept: text/markdown"
  fetch "/about/index.html.md" -H "Accept: text/markdown"
  assert_eq "Old-build /about/index.html.md is 404" 404 "$STATUS"
  assert_no_hdr "Old-build /about/index.html.md has no Link" "Link"
  assert_no_hdr "Old-build /about/index.html.md has no X-Robots-Tag" "X-Robots-Tag"
elif [ -n "$MISSING_PATH" ]; then
  check_html_page "Missing .md copy ($MISSING_PATH) falls back to HTML" "$MISSING_PATH" -H "Accept: text/markdown"
  fetch "${MISSING_PATH}index.html.md" -H "Accept: text/markdown"
  assert_eq "Direct missing ${MISSING_PATH}index.html.md is 404" 404 "$STATUS"
  assert_no_hdr "Direct missing .md has no Link" "Link"
  assert_no_hdr "Direct missing .md has no X-Robots-Tag" "X-Robots-Tag"
else
  printf 'SKIP  Missing .md copy test (pass MISSING_COPY_PATH as arg 2 on a modified test site)\n'
fi

echo "== 6. HEAD requests"
if [ "$OLD_BUILD" = 1 ]; then
  fetch "$PAGE" -I -H "Accept: text/markdown"
  assert_eq "HEAD old-build fallback status" 200 "$STATUS"
  assert_hdr "HEAD old-build fallback content-type" "Content-Type" "text/html"
  assert_hdr "HEAD old-build fallback cache-control" "Cache-Control" "no-cache"
  assert_eq "HEAD old-build fallback empty body" 0 "$BYTES"
  fetch "${PAGE}index.html.md" -I
  assert_eq "HEAD old-build direct .md is 404" 404 "$STATUS"
else
  fetch "$PAGE" -I -H "Accept: text/markdown"
  assert_eq "HEAD negotiated MD status" 200 "$STATUS"
  assert_hdr "HEAD negotiated MD content-type" "Content-Type" "text/markdown; charset=utf-8"
  assert_hdr "HEAD negotiated MD cache-control" "Cache-Control" "no-store"
  assert_hdr "HEAD negotiated MD x-robots-tag" "X-Robots-Tag" "noindex"
  assert_hdr "HEAD negotiated MD link" "Link" "<https://mobilecart.ph$PAGE>; rel=\"canonical\""
  assert_eq "HEAD negotiated MD empty body" 0 "$BYTES"

  fetch "${PAGE}index.html.md" -I
  assert_eq "HEAD direct .md status" 200 "$STATUS"
  assert_hdr "HEAD direct .md content-type" "Content-Type" "text/markdown; charset=utf-8"
  assert_hdr "HEAD direct .md cache-control" "Cache-Control" "no-cache"
  assert_eq "HEAD direct .md empty body" 0 "$BYTES"
fi

fetch "$PAGE" -I -H "Accept: $CHROME_ACCEPT"
assert_eq "HEAD browser HTML status" 200 "$STATUS"
assert_hdr "HEAD browser HTML content-type" "Content-Type" "text/html"
assert_eq "HEAD browser HTML empty body" 0 "$BYTES"

echo "== 7. Protected paths (/admin/, /api/, /deploy/version) with Accept: text/markdown"
for p in /admin/ /api/ /admin/index.html.md /api/index.html.md; do
  fetch "$p" -H "Accept: text/markdown"
  ct=$(hdr "Content-Type")
  if grep -qi 'text/markdown' <<<"$ct"; then
    fail "$p must never return text/markdown (got $STATUS, $ct)"
  else
    pass "$p does not return text/markdown (status $STATUS, ${ct:-no content-type})"
  fi
done

echo "== 8. 404 page with Accept: text/markdown"
for p in /no-such-page/ /no-such-page /no-such-page/index.html.md; do
  fetch "$p" -H "Accept: text/markdown"
  assert_eq "404 $p status" 404 "$STATUS"
  ct=$(hdr "Content-Type" | sed "s/^[^:]*:[[:space:]]*//")
  if [[ $ct == text/html* ]]; then
    pass "404 $p content-type ($ct)"
  else
    fail "404 $p content-type (want text/html*, got '$ct')"
  fi
  assert_no_hdr "404 $p no Link" "Link"
  assert_no_hdr "404 $p no X-Robots-Tag" "X-Robots-Tag"
done

echo "== 9. www host redirect"
fetch "$PAGE" -H "Host: www.mobilecart.ph" -H "Accept: text/markdown"
assert_eq "www redirect status" 308 "$STATUS"
assert_hdr "www redirect location" "Location" "https://mobilecart.ph$PAGE"

echo "== 10. Trailing-slash-less URL and direct index.html"
fetch "/products/iphone-18-pro" -H "Accept: text/markdown"
assert_eq "No-trailing-slash status" 301 "$STATUS"
loc=$(hdr "Location" | sed 's/^[^:]*:[[:space:]]*//')
if [[ $loc == */products/iphone-18-pro/ ]]; then
  pass "No-trailing-slash redirects to trailing slash ($loc)"
else
  fail "No-trailing-slash expected .../products/iphone-18-pro/, got '$loc'"
fi
check_html_page "Direct index.html with Accept: text/markdown stays HTML" "${PAGE}index.html" -H "Accept: text/markdown"

printf '\n%d passed, %d failed\n' "$PASSED" "$FAILED"
[ "$FAILED" = 0 ]
