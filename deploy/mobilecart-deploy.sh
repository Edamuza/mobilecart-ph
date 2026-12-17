#!/usr/bin/env bash
# mobilecart-deploy: deploy the `production` branch to mobilecart.ph.
#
# Run every minute by mobilecart-deploy.timer. CI fast-forwards `production`
# only to commits that passed the checks; this script notices the move, updates
# the files in place, checks the site, and rolls back if it is unhealthy.
#
# The installed copy lives at /usr/local/sbin/mobilecart-deploy, root-owned,
# and is NOT updated by a deploy: a commit can never change what runs as root.
# Install changes by hand (see deploy/README.md).
#
# Usage: mobilecart-deploy            deploy if production moved
#        mobilecart-deploy status     show what is live and the last result
set -Eeuo pipefail

APP_DIR=/var/www/mobilecart-preview
APP_USER=www-data
BRANCH=production
REMOTE=origin
SITE=mobilecart.ph
STATE=/var/lib/mobilecart-deploy
# Manual testing of the rollback path only: a path that must fail the check.
HEALTH_PATH=${MOBILECART_DEPLOY_HEALTH_PATH:-/products/}

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
git_app() { runuser -u "$APP_USER" -- env HOME="$STATE/home" GIT_TERMINAL_PROMPT=0 git -C "$APP_DIR" "$@"; }

status() {
  echo "live commit:   $(git_app rev-parse HEAD)"
  echo "production:    $(git_app rev-parse --verify --quiet "$REMOTE/$BRANCH" || echo '(not fetched)')"
  echo "last result:   $(cat "$STATE/last-result" 2>/dev/null || echo none)"
  echo "failed commits (skipped until production moves on):"
  sed 's/^/  /' "$STATE/failed" 2>/dev/null || true
}

healthy() {
  local path ok
  for path in "${1:-$HEALTH_PATH}" /; do
    ok=0
    for _ in 1 2 3 4 5; do
      # Straight to this machine's nginx, past Cloudflare; -k because the
      # origin certificate is meant for Cloudflare, not for curl.
      if curl -fs -k -o /dev/null --max-time 10 \
          --resolve "$SITE:443:127.0.0.1" "https://$SITE$path"; then
        ok=1; break
      fi
      sleep 2
    done
    [ "$ok" = 1 ] || { log "health check failed: https://$SITE$path"; return 1; }
  done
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

  # Fetch every branch, so a production branch that does not exist yet is not an error.
  git_app fetch --quiet --prune "$REMOTE" "+refs/heads/*:refs/remotes/$REMOTE/*"
  local current target
  current=$(git_app rev-parse HEAD)
  target=$(git_app rev-parse --verify --quiet "$REMOTE/$BRANCH") || exit 0

  if [ "$current" = "$target" ]; then
    [ "$(cat "$STATE/deployed-sha" 2>/dev/null)" = "$current" ] || record "$current"
    exit 0
  fi

  if grep -qx "$target" "$STATE/failed" 2>/dev/null; then
    exit 0   # already failed once; waits for a new commit on production
  fi

  [ -z "$(git_app status --porcelain --untracked-files=normal)" ] || refuse "$target" "dirty-tree"
  git_app merge-base --is-ancestor "$current" "$target" || refuse "$target" "not-fast-forward"

  log "deploying $current -> $target"

  rollback() {
    trap - ERR
    log "ROLLING BACK to $current"
    git_app reset --quiet --hard "$current"
    record "$current"
    echo "$target" >> "$STATE/failed"
    echo "failed $target rolled-back-to $current" > "$STATE/last-result"
    if healthy /products/; then log "rollback healthy on $current"; else log "SITE UNHEALTHY AFTER ROLLBACK - needs attention"; fi
    exit 1
  }
  trap rollback ERR

  git_app merge --quiet --ff-only "$target"
  healthy || rollback

  trap - ERR
  record "$target"
  echo "deployed $target" > "$STATE/last-result"
  log "deployed $target"
}

main "$@"
