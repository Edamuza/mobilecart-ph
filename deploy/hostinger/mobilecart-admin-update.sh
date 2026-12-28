#!/usr/bin/env bash
# mobilecart-admin-update: restart the admin app when a deploy changed its code: admin/,
# or tools/, whose checks the app loads.
#
# Started by mobilecart-admin-update.path each time mobilecart-deploy records a new live
# commit. The app fetches its own code at start-up (ExecStartPre in mobilecart-admin.service)
# and finishes a save that is under way before it stops. The installed copy lives at
# /usr/local/sbin/mobilecart-admin-update and, like the deploy script, no deploy changes it.
set -Eeuo pipefail

readonly WEB_ROOT=/var/www/mobilecart-preview
readonly DONE=${STATE_DIRECTORY:?run through systemd}/code

systemctl is-enabled --quiet mobilecart-admin || exit 0
code=$(runuser -u www-data -- env HOME=/nonexistent git -C "$WEB_ROOT" ls-tree HEAD admin tools)
[ "$code" != "$(cat "$DONE" 2>/dev/null)" ] || exit 0

echo "admin/ or tools/ changed in the live site: restarting mobilecart-admin"
systemctl restart mobilecart-admin
printf '%s\n' "$code" >"$DONE"
