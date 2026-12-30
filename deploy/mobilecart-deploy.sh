#!/usr/bin/env bash
# mobilecart-deploy: deploy the built site (branch `site-dist`) to mobilecart.ph.
#
# Run every minute by mobilecart-deploy.timer. CI builds every commit on main that
# passed the checks and adds the result to `site-dist` (deploy/publish-site.sh); this
# script notices the move, updates the files in place, checks the site, and rolls back
# if it is unhealthy. No Node is needed here.
#
# The checkout is $APP_DIR. nginx serves only $APP_DIR/site, so .git is outside the web
# root. SOURCE_SHA beside it names the commit on main the site was built from; that is
# what /deploy/version reports.
#
# The installed copy lives at /usr/local/sbin/mobilecart-deploy, root-owned,
# and is NOT updated by a deploy: a commit can never change what runs as root.
# Install changes by hand (see deploy/README.md).
#
# Usage: mobilecart-deploy            deploy if site-dist moved
#        mobilecart-deploy status     show what is live and the last result
set -Eeuo pipefail

APP_DIR=/var/www/mobilecart-site
APP_USER=www-data
BRANCH=site-dist
REMOTE=origin
SITE=mobilecart.ph
STATE=/var/lib/mobilecart-deploy
# Manual testing of the rollback path only: a path that must fail the check.
HEALTH_PATH=${MOBILECART_DEPLOY_HEALTH_PATH:-/products/}

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
git_app() { runuser -u "$APP_USER" -- env HOME="$STATE/home" GIT_TERMINAL_PROMPT=0 git -C "$APP_DIR" "$@"; }

# The main commit that a commit on site-dist was built from. Fails if it does not say.
source_of() {
  local sha
  sha=$(git_app show "$1:SOURCE_SHA" 2>/dev/null) || return 1
  [[ $sha =~ ^[0-9a-f]{40}$ ]] || return 1
  printf '%s\n' "$sha"
}

status() {
  echo "live commit (main):  $(cat "$STATE/deployed-sha" 2>/dev/null || echo '(none)')"
  echo "live build:          $(git_app rev-parse HEAD)"
  echo "newest build:        $(git_app rev-parse --verify --quiet "$REMOTE/$BRANCH" || echo '(not fetched)')"
  echo "last result:         $(cat "$STATE/last-result" 2>/dev/null || echo none)"
  echo "failed builds (skipped until $BRANCH moves on):"
  sed 's/^/  /' "$STATE/failed" 2>/dev/null || true
}

# Straight to this machine's nginx, past Cloudflare; -k because the
# origin certificate is meant for Cloudflare, not for curl.
get() { curl -fs -k --max-time 10 --resolve "$SITE:443:127.0.0.1" "https://$SITE$1"; }
opens() { get "$1" >/dev/null; }
# nginx must serve this checkout. If it still points at another folder, deploys would
# look fine while visitors see something else.
serves_this_build() { get / | cmp -s - "$APP_DIR/site/index.html"; }

retry() {
  for _ in 1 2 3 4 5; do
    if "$@"; then return 0; fi
    sleep 2
  done
  return 1
}

healthy() {
  local path=${1:-$HEALTH_PATH}
  retry opens "$path" || { log "health check failed: https://$SITE$path"; return 1; }
  retry serves_this_build || { log "health check failed: https://$SITE/ is not $APP_DIR/site/index.html"; return 1; }
}

record() {
  printf '%s\n' "$1" > "$STATE/deployed-sha"
  chmod 0644 "$STATE/deployed-sha"
}

refuse() {
  log "REFUSED $1: $2"
  echo "$1" >> "$STATE/failed"
  echo "refused $1 $2" > "$STATE/last-result"
  exit 1
}

main() {
  [ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 2; }
  install -d -m 0755 "$STATE"
  install -d -m 0700 -o "$APP_USER" -g "$APP_USER" "$STATE/home"

  [ "${1:-}" = status ] && { status; exit 0; }

  exec 9>/run/lock/mobilecart-deploy.lock
  flock -n 9 || { log "another deploy is running"; exit 0; }

  # Every branch: a missing site-dist is then not an error, and mobilecart-admin-update
  # finds the source commits of main here.
  git_app fetch --quiet --prune "$REMOTE" "+refs/heads/*:refs/remotes/$REMOTE/*"
  local current target current_source target_source
  current=$(git_app rev-parse HEAD)
  current_source=$(source_of "$current") || { log "$APP_DIR has no valid SOURCE_SHA: is it a checkout of $BRANCH?"; exit 1; }
  target=$(git_app rev-parse --verify --quiet "$REMOTE/$BRANCH") || exit 0

  if [ "$current" = "$target" ]; then
    # Only after a first installation, or when a deploy was cut off.
    if [ "$(cat "$STATE/deployed-sha" 2>/dev/null)" != "$current_source" ]; then
      healthy || exit 1
      record "$current_source"
      log "already in place: $current_source (build $current)"
    fi
    exit 0
  fi

  if grep -qx "$target" "$STATE/failed" 2>/dev/null; then
    exit 0   # already failed once; waits for a new build
  fi

  [ -z "$(git_app status --porcelain --untracked-files=normal)" ] || refuse "$target" "dirty-tree"
  git_app merge-base --is-ancestor "$current" "$target" || refuse "$target" "not-fast-forward"
  target_source=$(source_of "$target") || refuse "$target" "no-source-sha"
  # Links could point nginx at files outside the site.
  local modes
  modes=$(git_app ls-tree -r "$target" | cut -d' ' -f1 | sort -u)
  if grep -qv '^100' <<<"$modes"; then refuse "$target" "not-plain-files"; fi
  # Is nginx up and pointed here at all? If not, the fault is this server's and not the new
  # build's: leave everything as it is, do not mark the build as failed, and try again next run.
  if ! retry serves_this_build; then
    log "not deploying $target_source: https://$SITE/ is not $APP_DIR/site/index.html, so nginx is down or serves another folder"
    echo "waiting $target_source (build $target) until nginx serves $APP_DIR/site" > "$STATE/last-result"
    exit 1
  fi

  log "deploying $current_source -> $target_source (build $target)"

  rollback() {
    trap - ERR
    log "ROLLING BACK to $current_source (build $current)"
    git_app reset --quiet --hard "$current"
    record "$current_source"
    echo "$target" >> "$STATE/failed"
    echo "failed $target_source (build $target) rolled-back-to $current_source" > "$STATE/last-result"
    if healthy /products/; then log "rollback healthy on $current_source"; else log "SITE UNHEALTHY AFTER ROLLBACK - needs attention"; fi
    exit 1
  }
  trap rollback ERR

  git_app merge --quiet --ff-only "$target"
  healthy || rollback

  trap - ERR
  record "$target_source"
  echo "deployed $target_source (build $target)" > "$STATE/last-result"
  log "deployed $target_source"
}

main "$@"
