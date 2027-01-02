#!/usr/bin/env bash
# provision.sh: turn an empty Ubuntu VPS into the mobilecart.ph server.
#
# Run it as root from a checkout of the repo (see RUNBOOK.md). It is safe to run
# again at any time: finished steps are left alone. Steps that wait for something
# only the owner can supply (deploy keys on GitHub, the TLS certificate, Google
# sign-in details) are listed at the end; supply them and run it again.
#
#   provision.sh --dry-run     print the full plan for an empty server, change nothing
#   provision.sh --help        all options
#
# Exit codes: 0 finished, 1 failed, 2 wrong usage, 3 finished but items are waiting.
set -Eeuo pipefail

DOMAIN=${DOMAIN:-mobilecart.ph}
REPO_URL=${REPO_URL:-git@github.com:Edamuza/mobilecart-ph.git}
ADMIN_USER=${ADMIN_USER:-siteadmin}
SSH_KEY_FILE=${SSH_KEY_FILE:-/root/.ssh/authorized_keys}
SSH_PORT=${SSH_PORT:-22}
SSH_ALLOW=${SSH_ALLOW:-}
AUTO_REBOOT=${AUTO_REBOOT:-}
LOCK_SSH=0
TESTED_KEY_LOGIN=0
DRY_RUN=0

# Fixed by files this script installs unchanged: deploy/mobilecart-deploy.sh,
# mobilecart-admin.service and nginx-mobilecart.ph.conf. Not options on purpose.
readonly SITE_DIR=/var/www/mobilecart-site
readonly SITE_BRANCH=site-dist
# Where the site lived before it was built with Astro: a checkout of the source, branch
# production. Never changed here; ASTRO-CUTOVER.md uses it to go back.
readonly STATIC_DIR=/var/www/mobilecart-preview
readonly DEPLOY_STATE=/var/lib/mobilecart-deploy
readonly ADMIN_SVC=mobilecart-admin
readonly ADMIN_HOME=/var/lib/mobilecart-admin
readonly ADMIN_REPO=$ADMIN_HOME/repo
readonly ADMIN_ENV=/etc/mobilecart-admin.env
readonly ADMIN_PORT=3100
readonly KEY_DIR=/etc/mobilecart/keys
readonly SITE_KEY=$KEY_DIR/site_ed25519
readonly ADMIN_KEY=$KEY_DIR/admin_ed25519

KIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
readonly KIT
readonly NODESOURCE_FPR=6F71F525282841EEDAF851B42F59B5F99B1BE0B4

# https://www.cloudflare.com/ips, copied 2026-12-28. Used when the live list cannot be fetched.
readonly CF_V4_PINNED="173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22
141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22
198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22"
readonly CF_V6_PINNED="2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32
2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32"

usage() {
  cat <<USAGE
Usage: provision.sh [options]      (environment variable in brackets)

  --dry-run               print every step for an empty server; change nothing
  --domain NAME           site domain [DOMAIN] ($DOMAIN)
  --repo-url URL          git repository, SSH form [REPO_URL] ($REPO_URL)
  --admin-user NAME       your own login on the server, with sudo [ADMIN_USER] ($ADMIN_USER)
  --ssh-key-file FILE     public key(s) for that login [SSH_KEY_FILE] ($SSH_KEY_FILE)
  --ssh-port PORT         port sshd already listens on; the firewall opens only this one,
                          and the script stops if sshd is not there [SSH_PORT] ($SSH_PORT)
  --ssh-allow CIDR,...    allow SSH only from these addresses [SSH_ALLOW] (anywhere)
  --auto-reboot HH:MM     reboot at this server time when a security update needs it [AUTO_REBOOT] (off)
  --lock-ssh              turn off SSH passwords and root login. Only accepted with sudo from
                          the --admin-user login, when the log shows that login used an SSH key.
  --i-tested-key-login    with --lock-ssh: skip the log check, because you tried a key-only
                          login yourself (the script prints the command to try)
USAGE
}

# --- output and helpers ------------------------------------------------------

STEP=0
PENDING=()
step()    { STEP=$((STEP + 1)); printf '\n[%02d] %s\n' "$STEP" "$*"; }
note()    { printf '     %s\n' "$*"; }
warn()    { printf '  !  %s\n' "$*" >&2; }
die()     { trap - ERR; printf 'ERROR: %s\n' "$*" >&2; exit 1; }
pending() { PENDING+=("$*"); note "WAITING: $*"; }
trap 'printf "ERROR: line %s failed: %s\n" "$LINENO" "$BASH_COMMAND" >&2' ERR

# Do something, or in a dry run print it.
run() {
  if [ "$DRY_RUN" = 1 ]; then
    printf '     +'; printf ' %q' "$@"; printf '\n'
  else
    "$@"
  fi
}

# "Is this already true on the server?" A dry run always answers no, so that it
# prints the plan for an empty server, on any machine.
have() { [ "$DRY_RUN" = 0 ] && "$@" >/dev/null 2>&1; }

# put_file DEST MODE OWNER:GROUP < content
put_file() {
  local dest=$1 mode=$2 owner=$3 tmp
  if [ "$DRY_RUN" = 1 ]; then
    cat >/dev/null
    note "+ write $dest ($mode $owner)"
    return
  fi
  tmp=$(mktemp)
  cat >"$tmp"
  if ! cmp -s "$tmp" "$dest"; then note "writing $dest"; fi
  install -m "$mode" -o "${owner%:*}" -g "${owner#*:}" "$tmp" "$dest"
  rm -f "$tmp"
}

apt_get() {
  run env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a apt-get -y -q \
    -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
}

# git_as USER KEY git-arguments...
git_as() {
  local user=$1 key=$2
  shift 2
  run runuser -u "$user" -- env HOME=/nonexistent GIT_TERMINAL_PROMPT=0 \
    GIT_SSH_COMMAND="$(ssh_command "$key")" git "$@"
}
ssh_command() { printf 'ssh -i %s -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes' "$1"; }

# --- steps -------------------------------------------------------------------

parse_args() {
  local need
  while [ $# -gt 0 ]; do
    need=1
    case $1 in
      --dry-run) DRY_RUN=1; need=0 ;;
      --lock-ssh) LOCK_SSH=1; need=0 ;;
      --i-tested-key-login) TESTED_KEY_LOGIN=1; need=0 ;;
      -h | --help) usage; exit 0 ;;
      --domain | --repo-url | --admin-user | --ssh-key-file | --ssh-port | --ssh-allow | --auto-reboot)
        [ $# -ge 2 ] || { echo "$1 needs a value" >&2; exit 2; } ;;
      *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
    esac
    case $1 in
      --domain) DOMAIN=$2 ;;
      --repo-url) REPO_URL=$2 ;;
      --admin-user) ADMIN_USER=$2 ;;
      --ssh-key-file) SSH_KEY_FILE=$2 ;;
      --ssh-port) SSH_PORT=$2 ;;
      --ssh-allow) SSH_ALLOW=$2 ;;
      --auto-reboot) AUTO_REBOOT=$2 ;;
    esac
    shift $((1 + need))
  done

  local bad=""
  [[ $DOMAIN =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] || bad="--domain '$DOMAIN'"
  [[ $REPO_URL =~ ^[A-Za-z0-9@:/._~-]+$ ]] || bad="--repo-url '$REPO_URL'"
  [[ $ADMIN_USER =~ ^[a-z][a-z0-9-]{0,30}$ ]] || bad="--admin-user '$ADMIN_USER'"
  [[ $ADMIN_USER != root && $ADMIN_USER != www-data && $ADMIN_USER != "$ADMIN_SVC" ]] || bad="--admin-user '$ADMIN_USER' (reserved)"
  [[ $SSH_PORT =~ ^[0-9]{1,5}$ ]] || bad="--ssh-port '$SSH_PORT'"
  [[ $SSH_ALLOW =~ ^[0-9a-fA-F:./,]*$ ]] || bad="--ssh-allow '$SSH_ALLOW'"
  [[ -z $AUTO_REBOOT || $AUTO_REBOOT =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || bad="--auto-reboot '$AUTO_REBOOT'"
  [ -z "$bad" ] || { echo "not valid: $bad" >&2; exit 2; }

  # Work from /: the service users cannot read the folder this was started in.
  [[ $SSH_KEY_FILE = /* ]] || SSH_KEY_FILE=$PWD/$SSH_KEY_FILE
  cd /
}

preflight() {
  step "Check this machine and the kit"
  local f os
  for f in "$KIT/nginx-mobilecart.ph.conf" "$KIT/mobilecart-admin.service" \
    "$KIT"/mobilecart-admin-update.{sh,service,path} "$KIT"/../mobilecart-deploy.{sh,service,timer} \
    "$KIT/../nginx-markdown-maps.conf" "$KIT/../nginx-markdown-locations.conf"; do
    [ -f "$f" ] || die "missing $f. Run this from a complete checkout of the repo."
  done
  # shellcheck source=/dev/null
  os=$(. /etc/os-release 2>/dev/null && echo "${ID:-}-${VERSION_ID:-}") || os=unknown
  if [ "$DRY_RUN" = 1 ]; then
    note "dry run on '$os' as $(id -un): nothing will be changed"
    note "a real run needs root on Ubuntu 24.04 or 26.04 LTS"
    return
  fi
  [ "$(id -u)" = 0 ] || die "run as root (sudo)"
  case $os in
    ubuntu-24.04 | ubuntu-26.04) note "$os" ;;
    *) die "this is '$os'; only Ubuntu 24.04 and 26.04 LTS are supported" ;;
  esac
  [ -d /run/systemd/system ] || die "systemd is not running here"
  # Contabo has the site's folder but none of this kit's keys.
  local dir
  for dir in "$STATIC_DIR" "$SITE_DIR"; do
    [ ! -e "$dir" ] || [ -d "$KEY_DIR" ] ||
      die "$dir exists but this kit did not create it. Is this the CURRENT live server? Nothing was changed."
  done
  # Moving a live server from the static site to the built one needs a build to serve.
  if [ -d "$STATIC_DIR/.git" ] && [ ! -d "$SITE_DIR/.git" ]; then
    can_read www-data "$SITE_KEY" "$SITE_BRANCH" ||
      die "this server still serves the static site, and the branch $SITE_BRANCH cannot be read.
  Follow deploy/ASTRO-CUTOVER.md: the branch appears after the first CI run of the Astro site on main. Nothing was changed."
    # Without it nginx could not be switched, and the server would stop half-way.
    local problem
    problem=$(certificate_problem "/etc/nginx/ssl/$DOMAIN")
    [ -z "$problem" ] || die "fix the TLS certificate first: $problem. Nothing was changed."
    note "moving this server from the static site to the built one"
  fi
  # Settle every lock-out risk before anything changes.
  [ -s "/home/$ADMIN_USER/.ssh/authorized_keys" ] || [ -n "$(public_keys)" ] ||
    die "no SSH public key in $SSH_KEY_FILE. Add yours in Hostinger's panel, or pass --ssh-key-file."
  if [ "$LOCK_SSH" = 1 ]; then
    [ "${SUDO_USER:-}" = "$ADMIN_USER" ] ||
      die "--lock-ssh must be run as '$ADMIN_USER' with sudo, so that login is proven to work first"
    [ -s "/home/$ADMIN_USER/.ssh/authorized_keys" ] || die "$ADMIN_USER has no SSH key"
    check_key_login
  fi
  check_ssh_port
  check_ssh_allow
}

# How the SSH session this script runs in was logged in to, as sshd itself logged it:
# "Accepted publickey for NAME from ADDRESS ...". Nothing if that cannot be told.
login_method() {
  local pid=$$ line
  while [ "${pid:-0}" -gt 1 ]; do
    if [[ $(cat "/proc/$pid/comm" 2>/dev/null) = sshd* ]]; then
      # _PID and _UID are set by the journal and cannot be forged by a user.
      line=$(journalctl -q -b -o cat "_PID=$pid" _UID=0 2>/dev/null | grep '^Accepted ' | tail -n 1) || line=""
      if [ -n "$line" ]; then printf '%s\n' "$line"; return; fi
    fi
    pid=$(awk '/^PPid:/ {print $2}' "/proc/$pid/status" 2>/dev/null) || pid=0
  done
}

# sudo works after a password login too, so SUDO_USER alone says nothing about the key.
check_key_login() {
  local login
  login=$(login_method)
  if [[ $login = "Accepted publickey for $ADMIN_USER from "* ]]; then
    note "this login used an SSH key: ${login#Accepted publickey for }"
  elif [ "$TESTED_KEY_LOGIN" = 1 ]; then
    warn "no key login found in the log for this session; going on because of --i-tested-key-login"
  else
    die "SSH was not locked and nothing was changed: this session did not log in with an SSH key
  (the log says: ${login:-nothing about it, for example inside tmux or screen}).
  Try a login that may only use your key, from your own computer:
    ssh -p $SSH_PORT -o PreferredAuthentications=publickey -o PasswordAuthentication=no $ADMIN_USER@THIS_SERVER
  If it gets in without the account's password, run this script again from that session.
  If that login works but this message stays, add --i-tested-key-login."
  fi
}

# The addresses and ports sshd listens on, one "address:port" a line, this machine's own
# loopback left out. Ubuntu may start sshd through ssh.socket; then systemd holds the port.
sshd_listeners() {
  local owner='"sshd"'
  if systemctl is-active --quiet ssh.socket; then owner='"(sshd|systemd)"'; fi
  ss -Hltnp | grep -E "users:.*$owner" | awk '{print $4}' | grep -vE '^(127\.|\[::1\])' | sort -u || true
}

# The firewall opens only $SSH_PORT. If sshd is elsewhere, that would end all SSH access.
check_ssh_port() {
  local listeners ports others
  listeners=$(sshd_listeners)
  ports=$(awk -F: '{print $NF}' <<<"$listeners" | sort -un | paste -sd' ' -)
  if ! grep -qE ":$SSH_PORT\$" <<<"$listeners"; then
    die "SSH does not listen on port $SSH_PORT but on: ${ports:-no public port}. The firewall would lock you out, so it was not touched.${ports:+
  Run this again with the right port, for example: --ssh-port ${ports%% *}}"
  fi
  others=$(tr ' ' '\n' <<<"$ports" | grep -vx "$SSH_PORT" | paste -sd' ' -) || true
  [ -z "$others" ] || warn "sshd also listens on port $others; the firewall will close that"
  if ! sshd -T 2>/dev/null | grep -x "port $SSH_PORT" >/dev/null; then
    warn "sshd's settings name another port than $SSH_PORT; check 'sshd -T | grep ^port' before you restart this server"
  fi
}

# The keys alone: cloud images may prefix them with options that block the login.
public_keys() {
  grep -v '^[[:space:]]*#' "$SSH_KEY_FILE" 2>/dev/null |
    grep -oE '(ssh-ed25519|ssh-rsa|ecdsa-sha2-[a-z0-9-]+|sk-[a-z0-9@.-]+) AAAA[A-Za-z0-9+/=]+( .*)?$' || true
}

# With --ssh-allow, refuse a list that would shut out the person running this. Rewrites
# $SSH_ALLOW the way ufw prints addresses.
check_ssh_allow() {
  [ -n "$SSH_ALLOW" ] || return 0
  local list
  list=$(ss -Htn state established "( sport = :$SSH_PORT )" | awk '{print $NF}' |
    python3 -c '
import ipaddress, re, sys
nets = [ipaddress.ip_network(c) for c in sys.argv[1].split(",") if c]
peers = [ipaddress.ip_address(re.sub(r"%[^\]]*", "", l.strip().rsplit(":", 1)[0].strip("[]"))) for l in sys.stdin if l.strip()]
peers = [getattr(p, "ipv4_mapped", None) or p for p in peers]
ok = not peers or any(p in n for p in peers for n in nets)
if not (nets and ok): sys.exit("connected from: " + ", ".join(map(str, peers)))
print(",".join(str(n.network_address if n.num_addresses == 1 else n) for n in nets))' "$SSH_ALLOW") ||
    die "--ssh-allow '$SSH_ALLOW' is invalid or does not include the address you are connected from"
  SSH_ALLOW=$list
}

packages() {
  step "Install updates, base packages and automatic security updates"
  apt_get update
  apt_get upgrade
  apt_get install ca-certificates curl fail2ban git gpg logrotate nftables nginx openssh-server \
    openssl python3 python3-systemd sudo ufw unattended-upgrades webp
  put_file /etc/apt/apt.conf.d/20auto-upgrades 0644 root:root <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
  # Ubuntu security updates are on by default; this adds Node.js.
  {
    echo 'Unattended-Upgrade::Origins-Pattern { "site=deb.nodesource.com"; };'
    if [ -n "$AUTO_REBOOT" ]; then
      echo 'Unattended-Upgrade::Automatic-Reboot "true";'
      echo "Unattended-Upgrade::Automatic-Reboot-Time \"$AUTO_REBOOT\";"
    fi
  } | put_file /etc/apt/apt.conf.d/52mobilecart-upgrades 0644 root:root
  run systemctl enable --now unattended-upgrades
}

swap() {
  step "Add 2 GB of swap if the server has less than 2 GB of memory"
  if [ "$DRY_RUN" = 0 ]; then
    if [ "$(awk '/^MemTotal/ {print $2}' /proc/meminfo)" -ge $((2 * 1000 * 1000)) ]; then
      note "enough memory, skipped"; return
    fi
    if [ -n "$(swapon --show --noheadings)" ]; then note "swap already on"; return; fi
  fi
  run fallocate -l 2G /swapfile
  run chmod 0600 /swapfile
  run mkswap /swapfile
  run swapon /swapfile
  have grep -q '^/swapfile ' /etc/fstab || run sed -i '$a /swapfile none swap sw 0 0' /etc/fstab
}

admin_login() {
  step "Create your own login '$ADMIN_USER' (SSH key, sudo)"
  local home=/home/$ADMIN_USER key
  have id "$ADMIN_USER" || run adduser --disabled-password --gecos "" "$ADMIN_USER"
  run usermod -aG sudo "$ADMIN_USER"
  run install -d -m 0700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$home/.ssh"
  if [ "$DRY_RUN" = 1 ]; then
    note "+ add the public keys from $SSH_KEY_FILE to $home/.ssh/authorized_keys"
  else
    touch "$home/.ssh/authorized_keys"
    while IFS= read -r key; do
      if [ -n "$key" ] && ! grep -qF "$key" "$home/.ssh/authorized_keys"; then
        printf '%s\n' "$key" >>"$home/.ssh/authorized_keys"
        note "added key: ${key##* }"
      fi
    done < <(public_keys)
    chown "$ADMIN_USER:$ADMIN_USER" "$home/.ssh/authorized_keys"
    chmod 0600 "$home/.ssh/authorized_keys"
  fi
  has_password || pending "set a sudo password for your login: passwd $ADMIN_USER"
}
has_password() { [ "$DRY_RUN" = 0 ] && [ "$(passwd -S "$ADMIN_USER" | awk '{print $2}')" = P ]; }

# cloudflare_ranges v4|v6: the live list if it looks right, else the pinned one.
cloudflare_ranges() {
  local list pattern min pinned
  if [ "$1" = v4 ]; then
    pattern='^([0-9]{1,3}\.){3}[0-9]{1,3}/(1[2-9]|2[0-9]|3[0-2])$' min=10 pinned=$CF_V4_PINNED
  else
    pattern='^[0-9a-f:]+::/(2[89]|[3-9][0-9]|1[01][0-9]|12[0-8])$' min=5 pinned=$CF_V6_PINNED
  fi
  list=$(curl -fsS --max-time 15 --retry 2 "https://www.cloudflare.com/ips-$1") || list=""
  if [ "$(grep -cE "$pattern" <<<"$list")" -lt "$min" ] || grep -vqE "$pattern" <<<"$list"; then
    warn "could not fetch a valid Cloudflare $1 list; using the pinned copy"
    list=$(tr -s ' ' '\n' <<<"$pinned")
  fi
  printf '%s\n' "$list"
}

firewall() {
  step "Firewall: SSH from ${SSH_ALLOW:-anywhere}, web only from Cloudflare"
  local range ranges line words source wanted ssh_wanted=""
  # Again, because installing updates may have restarted sshd.
  if [ "$DRY_RUN" = 0 ]; then check_ssh_port; else note "+ stop here unless sshd listens on port $SSH_PORT"; fi
  ranges="$(cloudflare_ranges v4) $(cloudflare_ranges v6)"
  ranges=$(tr -s ' \n' '\n' <<<"$ranges")

  # SSH first. $ssh_wanted and $wanted are the rules as `ufw show added` prints them.
  if [ -z "$SSH_ALLOW" ]; then
    run ufw allow "$SSH_PORT/tcp" comment mobilecart-ssh
    ssh_wanted="ufw allow $SSH_PORT/tcp comment 'mobilecart-ssh'"
  else
    for source in ${SSH_ALLOW//,/ }; do
      run ufw allow proto tcp from "$source" to any port "$SSH_PORT" comment mobilecart-ssh
      ssh_wanted+="${ssh_wanted:+$'\n'}ufw allow from $source to any port $SSH_PORT proto tcp comment 'mobilecart-ssh'"
    done
  fi
  wanted=$ssh_wanted
  for range in $ranges; do
    run ufw allow proto tcp from "$range" to any port 80,443 comment mobilecart-cloudflare
    wanted+=$'\n'"ufw allow from $range to any port 80,443 proto tcp comment 'mobilecart-cloudflare'"
  done

  # Only now drop rules from an earlier run that are no longer wanted.
  if [ "$DRY_RUN" = 0 ]; then
    require_ssh_rules "$ssh_wanted"
    while IFS= read -r line; do
      read -ra words <<<"${line% comment *}"
      ufw delete "${words[@]:1}"
    done < <(ufw show added | grep "comment 'mobilecart-" | grep -vxF "$wanted" || true)
    if [ -n "$SSH_ALLOW" ]; then
      ufw delete allow "$SSH_PORT/tcp" >/dev/null 2>&1 || true
      ufw delete allow OpenSSH >/dev/null 2>&1 || true
    fi
    require_ssh_rules "$ssh_wanted"
  else
    note "+ stop here unless the SSH rule is in place"
  fi

  run sed -i 's/^IPV6=.*/IPV6=yes/' /etc/default/ufw
  run ufw default deny incoming
  run ufw default allow outgoing
  run ufw --force enable
  for range in $ranges; do
    grep -qF "set_real_ip_from $range;" "$KIT/nginx-mobilecart.ph.conf" ||
      warn "Cloudflare range $range is missing from nginx-mobilecart.ph.conf (set_real_ip_from): add it in the repo"
  done
}

# Every line of $1 must be an active or waiting firewall rule.
require_ssh_rules() {
  local rule added
  added=$(ufw show added)
  while IFS= read -r rule; do
    grep -qxF "$rule" <<<"$added" || die "the firewall has no rule that lets SSH in, so this stops before switching it on. Missing: $rule"
  done <<<"$1"
}

ban_bruteforce() {
  step "fail2ban: block addresses that keep failing SSH logins"
  put_file /etc/fail2ban/jail.d/mobilecart.local 0644 root:root <<CONF
[sshd]
enabled = true
backend = systemd
port = $SSH_PORT
maxretry = 5
findtime = 10m
bantime = 1h
CONF
  run systemctl enable fail2ban
  run systemctl restart fail2ban
}

node_js() {
  step "Install Node.js 24 LTS from NodeSource (signed packages, updated automatically)"
  local keyring=/usr/share/keyrings/nodesource.gpg tmp
  if [ "$DRY_RUN" = 1 ]; then
    note "+ download the NodeSource signing key, check fingerprint $NODESOURCE_FPR, write $keyring"
  else
    tmp=$(mktemp)
    curl -fsS --retry 3 https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o "$tmp"
    [ "$(gpg --show-keys --with-colons "$tmp" 2>/dev/null | awk -F: '/^pub/ {n++} /^fpr/ && !f {f=$10} END {print n, f}')" = "1 $NODESOURCE_FPR" ] ||
      die "the NodeSource signing key is not the expected one; stopping"
    install -m 0644 "$tmp" "$keyring"
    rm -f "$tmp"
  fi
  put_file /etc/apt/sources.list.d/nodesource.sources 0644 root:root <<CONF
Types: deb
URIs: https://deb.nodesource.com/node_24.x
Suites: nodistro
Components: main
Signed-By: $keyring
CONF
  # Ubuntu has its own nodejs package; always take this one.
  put_file /etc/apt/preferences.d/nodesource 0644 root:root <<'CONF'
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 700
CONF
  apt_get update
  apt_get install nodejs
  if [ "$DRY_RUN" = 0 ]; then
    case $(/usr/bin/node --version) in
      v24.*) note "node $(/usr/bin/node --version)" ;;
      *) die "expected Node 24, found $(/usr/bin/node --version)" ;;
    esac
  fi
}

logs() {
  step "Keep logs from filling the disk"
  # Ubuntu's nginx package already rotates /var/log/nginx/*.log daily and keeps 14
  # days. A second rule for the same files would make logrotate fail, so only check it.
  if [ "$DRY_RUN" = 0 ] && ! grep -q '^/var/log/nginx/\*\.log' /etc/logrotate.d/nginx; then
    die "/etc/logrotate.d/nginx no longer covers /var/log/nginx/*.log"
  fi
  run systemctl enable --now logrotate.timer
  # The admin app and the deploy agent log to the journal.
  run install -d -m 0755 /etc/systemd/journald.conf.d
  put_file /etc/systemd/journald.conf.d/mobilecart.conf 0644 root:root <<'CONF'
[Journal]
SystemMaxUse=500M
MaxRetentionSec=30day
CONF
  run systemctl restart systemd-journald
}

service_user() {
  step "Create the '$ADMIN_SVC' system user that runs the admin app"
  have id "$ADMIN_SVC" ||
    run adduser --system --group --home "$ADMIN_HOME" --shell /usr/sbin/nologin "$ADMIN_SVC"
  run install -d -m 0750 -o "$ADMIN_SVC" -g "$ADMIN_SVC" "$ADMIN_HOME"
}

deploy_keys() {
  step "Create the two GitHub deploy keys and trust GitHub's published host keys"
  run install -d -m 0755 /etc/mobilecart "$KEY_DIR"
  local key owner label
  for key in "$SITE_KEY" "$ADMIN_KEY"; do
    if [ "$key" = "$SITE_KEY" ]; then owner=www-data label="site, read-only"; else owner=$ADMIN_SVC label="admin, write"; fi
    have test -s "$key" || run ssh-keygen -q -t ed25519 -N "" -C "$DOMAIN $label" -f "$key"
    run chown "$owner:$owner" "$key"
    run chmod 0400 "$key"
  done
  # From https://api.github.com/meta, 2026-12-28.
  if [ "$DRY_RUN" = 1 ]; then
    note "+ add GitHub's 3 host keys to /etc/ssh/ssh_known_hosts"
  else
    touch /etc/ssh/ssh_known_hosts
    chmod 0644 /etc/ssh/ssh_known_hosts
    while IFS= read -r key; do
      grep -qxF "$key" /etc/ssh/ssh_known_hosts || printf '%s\n' "$key" >>/etc/ssh/ssh_known_hosts
    done <<'KEYS'
github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl
github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=
github.com ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=
KEYS
  fi
}

# can_read USER KEY BRANCH: does GitHub accept this key, and does the branch exist?
can_read() {
  [ "$DRY_RUN" = 0 ] || return 0
  local out
  if ! out=$(git_as "$1" "$2" ls-remote --exit-code --heads "$REPO_URL" "$3" 2>&1); then
    note "cannot read $REPO_URL ($3): ${out:-branch not found}"
    return 1
  fi
}

site_checkout() {
  step "Check out the built site (branch $SITE_BRANCH) at $SITE_DIR"
  run install -d -m 0755 "$DEPLOY_STATE"
  if have test -d "$SITE_DIR/.git"; then
    note "already there; the deploy agent keeps it up to date"
  elif ! can_read www-data "$SITE_KEY" main; then
    pending "add the READ-ONLY deploy key on GitHub: $(cat "$SITE_KEY.pub")"
    return 0
  elif ! can_read www-data "$SITE_KEY" "$SITE_BRANCH"; then
    pending "the branch $SITE_BRANCH does not exist yet: CI creates it after a green run on main"
    return 0
  else
    run install -d -m 0755 -o www-data -g www-data "$SITE_DIR"
    git_as www-data "$SITE_KEY" clone --quiet --branch "$SITE_BRANCH" "$REPO_URL" "$SITE_DIR"
  fi
  # The deploy script runs plain `git fetch` here; this gives it the key.
  git_as www-data "$SITE_KEY" -C "$SITE_DIR" config core.sshCommand "$(ssh_command "$SITE_KEY")"
  if have git_as www-data "$SITE_KEY" -C "$SITE_DIR" push --quiet --dry-run "$REPO_URL" "HEAD:refs/heads/$SITE_BRANCH"; then
    warn "the site key can write to GitHub. Delete it there and add it again WITHOUT write access."
  fi
}

nginx_serves_site() { grep -qF "$SITE_DIR/site;" "/etc/nginx/sites-available/$DOMAIN" 2>/dev/null; }

deploy_agent() {
  step "Install the deploy agent"
  # No deploys between here and the nginx switch; start_deploys starts them again.
  if [ "$DRY_RUN" = 1 ] || { systemctl is-active --quiet mobilecart-deploy.timer && ! nginx_serves_site; }; then
    run systemctl stop mobilecart-deploy.timer
  fi
  run install -m 0755 "$KIT/../mobilecart-deploy.sh" /usr/local/sbin/mobilecart-deploy
  run install -m 0644 "$KIT/../mobilecart-deploy.service" "$KIT/../mobilecart-deploy.timer" /etc/systemd/system/
  run systemctl daemon-reload
}

# Prints what is wrong with the certificate, or nothing when it is fine.
certificate_problem() {
  local cert=$1/fullchain.pem key=$1/privkey.pem
  if [ ! -s "$cert" ] || [ ! -s "$key" ]; then echo "put fullchain.pem and privkey.pem in $1"; return; fi
  if [ "$(openssl x509 -in "$cert" -noout -pubkey 2>/dev/null)" != "$(openssl pkey -in "$key" -pubout 2>/dev/null)" ]; then
    echo "the certificate and private key in $1 do not belong together"; return
  fi
  openssl x509 -in "$cert" -noout -checkend $((14 * 86400)) >/dev/null || echo "the certificate in $1 expires within 14 days"
  openssl x509 -in "$cert" -noout -checkhost "$DOMAIN" | grep 'does match' >/dev/null || echo "the certificate in $1 is not for $DOMAIN"
}

SITE_ENABLED=0
web_server() {
  step "nginx: serve $DOMAIN"
  local ssl=/etc/nginx/ssl/$DOMAIN available=/etc/nginx/sites-available/$DOMAIN \
    snippets=/etc/nginx/snippets \
    maps_dest=/etc/nginx/snippets/mobilecart-markdown-maps.conf \
    locs_dest=/etc/nginx/snippets/mobilecart-markdown-locations.conf \
    problem old="" old_maps="" old_locs="" tmp
  run install -d -m 0755 /etc/nginx/ssl "$snippets"
  run install -d -m 0700 "$ssl"
  if [ "$DRY_RUN" = 0 ]; then
    problem=$(certificate_problem "$ssl")
    if [ -n "$problem" ]; then pending "TLS certificate: $problem"; return 0; fi
    chown root:root "$ssl"/*.pem
    chmod 0600 "$ssl/privkey.pem"
    if [ -f "$available" ]; then old=$(mktemp); cp "$available" "$old"; fi
    if [ -f "$maps_dest" ]; then old_maps=$(mktemp); cp "$maps_dest" "$old_maps"; fi
    if [ -f "$locs_dest" ]; then old_locs=$(mktemp); cp "$locs_dest" "$old_locs"; fi
  else
    note "+ check the certificate in $ssl: key matches, not expiring, covers $DOMAIN"
  fi
  put_file "$maps_dest" 0644 root:root <"$KIT/../nginx-markdown-maps.conf"
  sed "s/mobilecart\.ph/$DOMAIN/g" "$KIT/../nginx-markdown-locations.conf" | put_file "$locs_dest" 0644 root:root
  sed "s/mobilecart\.ph/$DOMAIN/g" "$KIT/nginx-mobilecart.ph.conf" | put_file "$available" 0644 root:root
  run ln -sfn "$available" "/etc/nginx/sites-enabled/$DOMAIN"
  run rm -f /etc/nginx/sites-enabled/default
  if ! run nginx -t; then
    if [ -n "$old" ]; then cp "$old" "$available"; else rm -f "/etc/nginx/sites-enabled/$DOMAIN" "$available"; fi
    if [ -n "$old_maps" ]; then cp "$old_maps" "$maps_dest"; else rm -f "$maps_dest"; fi
    if [ -n "$old_locs" ]; then cp "$old_locs" "$locs_dest"; else rm -f "$locs_dest"; fi
    for tmp in "$old" "$old_maps" "$old_locs"; do [ -z "$tmp" ] || rm -f "$tmp"; done
    die "nginx rejected the new config; the previous one was put back and nginx was not reloaded"
  fi
  for tmp in "$old" "$old_maps" "$old_locs"; do [ -z "$tmp" ] || rm -f "$tmp"; done
  run systemctl enable --now nginx
  run systemctl reload nginx
  SITE_ENABLED=1
}

start_deploys() {
  step "Start automatic deploys (every minute)"
  if [ "$DOMAIN" != mobilecart.ph ]; then
    warn "mobilecart-deploy only knows mobilecart.ph; automatic deploys stay off for $DOMAIN"
  elif [ "$SITE_ENABLED" = 1 ] && { [ "$DRY_RUN" = 1 ] || [ -d "$SITE_DIR/.git" ]; }; then
    run systemctl start mobilecart-deploy.service
    run systemctl enable --now mobilecart-deploy.timer
  else
    note "not yet: needs the site checkout and the certificate"
  fi
}

ADMIN_READY=0
admin_checkout() {
  step "Check out the admin app's own copy (branch main) at $ADMIN_REPO"
  if have test -d "$ADMIN_REPO/.git"; then
    note "already there; it updates itself whenever the admin app starts"
  elif can_read "$ADMIN_SVC" "$ADMIN_KEY" main; then
    git_as "$ADMIN_SVC" "$ADMIN_KEY" clone --quiet --branch main "$REPO_URL" "$ADMIN_REPO"
  else
    pending "add the WRITE deploy key on GitHub: $(cat "$ADMIN_KEY.pub")"
    return 0
  fi
  # For the update at start-up; the app itself uses GIT_SSH_KEY_PATH.
  git_as "$ADMIN_SVC" "$ADMIN_KEY" -C "$ADMIN_REPO" config core.sshCommand "$(ssh_command "$ADMIN_KEY")"
  # A new branch name, so the answer does not depend on how current this copy is.
  # --dry-run contacts GitHub and checks the write permission but sends nothing.
  if [ "$DRY_RUN" = 0 ] &&
    ! git_as "$ADMIN_SVC" "$ADMIN_KEY" -C "$ADMIN_REPO" push --quiet --dry-run origin HEAD:refs/heads/write-test; then
    pending "the admin deploy key cannot write: on GitHub delete it and add it again with 'Allow write access'"
  fi
  if [ "$DRY_RUN" = 1 ] || [ -f "$ADMIN_REPO/admin/src/server.js" ]; then
    ADMIN_READY=1
  else
    pending "admin/src/server.js is not on the main branch yet"
  fi
}

# env_set KEY VALUE [always]: set KEY; without "always" only when missing or empty.
env_set() {
  if [ "${3:-}" != always ] && grep -qE "^$1=." "$ADMIN_ENV"; then return; fi
  local content
  content=$(K=$1 V=$2 awk 'index($0, ENVIRON["K"] "=") == 1 { if (!done++) print ENVIRON["K"] "=" ENVIRON["V"]; next }
    { print } END { if (!done) print ENVIRON["K"] "=" ENVIRON["V"] }' "$ADMIN_ENV")
  printf '%s\n' "$content" >"$ADMIN_ENV"
}

admin_env() {
  step "Admin settings and secrets: $ADMIN_ENV"
  if [ "$DRY_RUN" = 1 ]; then
    note "+ create from admin/.env.example (0640 root:$ADMIN_SVC); an existing file is kept"
    note "+ fill in a random SESSION_SECRET, PUBLIC_ORIGIN, PORT, REPO_DIR, DB_PATH, GIT_SSH_KEY_PATH"
    note "+ wait for you to fill in ADMIN_EMAILS, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET"
    return
  fi
  local key mode="" missing=""
  if [ ! -e "$ADMIN_ENV" ]; then
    [ "$ADMIN_READY" = 1 ] || { note "after the admin checkout"; return 0; }
    install -m 0640 -o root -g "$ADMIN_SVC" /dev/null "$ADMIN_ENV"
    [ ! -f "$ADMIN_REPO/admin/.env.example" ] || cat "$ADMIN_REPO/admin/.env.example" >"$ADMIN_ENV"
    # Example values must not pass for real ones.
    for key in ADMIN_EMAILS GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GBP_ACCOUNT_ID GBP_LOCATION_ID FB_PAGE_ID FB_PAGE_TOKEN; do
      env_set "$key" "" always
    done
    mode=always
  fi
  chown "root:$ADMIN_SVC" "$ADMIN_ENV"
  chmod 0640 "$ADMIN_ENV"
  env_set SESSION_SECRET "$(openssl rand -hex 32)" "$mode"
  env_set PUBLIC_ORIGIN "https://$DOMAIN" "$mode"
  env_set PORT "$ADMIN_PORT" "$mode"
  env_set REPO_DIR "$ADMIN_REPO" "$mode"
  env_set DB_PATH "$ADMIN_HOME/analytics.sqlite" "$mode"
  env_set GIT_SSH_KEY_PATH "$ADMIN_KEY" "$mode"
  for key in ADMIN_EMAILS GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
    grep -qE "^$key=." "$ADMIN_ENV" || missing="$missing $key"
  done
  if [ -n "$missing" ]; then
    ADMIN_READY=0
    pending "fill in$missing: nano $ADMIN_ENV"
  fi
}

# Saves install the site's packages and build it. Tried as the app's own user, in a
# throwaway folder, so a problem shows here and not at the first save.
admin_npm() {
  step "Check that the admin app can install packages from npm"
  if [ "$DRY_RUN" = 1 ]; then
    note "+ as $ADMIN_SVC: ask registry.npmjs.org for one package, with its cache in $ADMIN_HOME/.npm"
    return
  fi
  if ! (cd "$ADMIN_HOME" && runuser -u "$ADMIN_SVC" -- env -i PATH=/usr/bin:/bin HOME="$ADMIN_HOME" \
    npm view astro name >/dev/null); then
    pending "the admin user cannot reach registry.npmjs.org, so saves would fail while building"
  fi
}

admin_service() {
  step "Install and start the admin app, and restart it when a deploy changes its code"
  run install -m 0755 "$KIT/mobilecart-admin-update.sh" /usr/local/sbin/mobilecart-admin-update
  run install -m 0644 "$KIT/mobilecart-admin.service" "$KIT"/mobilecart-admin-update.{service,path} /etc/systemd/system/
  run systemctl daemon-reload
  if [ "$ADMIN_READY" = 0 ]; then
    note "installed, not started: see the waiting items"
    return
  fi
  run systemctl enable --now mobilecart-admin-update.path
  run systemctl enable "$ADMIN_SVC"
  run systemctl restart "$ADMIN_SVC"
  if [ "$DRY_RUN" = 0 ]; then
    curl -s -o /dev/null --retry 15 --retry-delay 1 --retry-connrefused \
      -H "Host: $DOMAIN" -H 'X-Forwarded-Proto: https' "http://127.0.0.1:$ADMIN_PORT/admin/" ||
      pending "the admin app does not answer; read: journalctl -u $ADMIN_SVC -n 50"
  fi
}

lock_ssh() {
  step "SSH: keys only, no root login"
  local conf=/etc/ssh/sshd_config.d/00-mobilecart.conf effective
  if [ "$LOCK_SSH" = 0 ] && ! have test -f "$conf"; then
    if [ "$DRY_RUN" = 1 ]; then note "only with --lock-ssh:"; else
      pending "SSH still accepts passwords and root. In a NEW terminal log in as '$ADMIN_USER', then run this script with sudo and --lock-ssh"
      return 0
    fi
  fi
  if [ "$DRY_RUN" = 0 ] && ! has_password; then
    pending "SSH was not locked: '$ADMIN_USER' has no password, so sudo would stop working. Run: passwd $ADMIN_USER"
    return 0
  fi
  [ "$LOCK_SSH" = 0 ] || warn "Keep this session open until a new login as '$ADMIN_USER' has worked."
  # sshd uses the first value it reads, so 00- wins over the cloud image's 50-cloud-init.conf.
  put_file "$conf" 0644 root:root <<'CONF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
CONF
  if [ "$DRY_RUN" = 0 ]; then
    install -d -m 0755 /run/sshd
    effective=$(sshd -T -C "user=root,host=localhost,addr=127.0.0.1" 2>&1) || true
    if ! grep -qx 'permitrootlogin no' <<<"$effective" || ! grep -qx 'passwordauthentication no' <<<"$effective"; then
      rm -f "$conf"
      die "sshd did not accept the settings, so they were removed and SSH is unchanged: $(head -n 3 <<<"$effective")"
    fi
  else
    note "+ check the result with sshd -T; undo if it is not as intended"
  fi
  # A reload keeps open sessions.
  run systemctl try-reload-or-restart ssh.service
}

summary() {
  if [ "$DRY_RUN" = 1 ]; then
    printf '\nDry run finished: nothing was changed.\n'
    return
  fi
  if [ "${#PENDING[@]}" = 0 ]; then
    printf '\nDone. Next: sudo %s/verify.sh\n' "$KIT"
    return
  fi
  printf '\nFinished, but these need you. Then run this script again:\n'
  local item
  for item in "${PENDING[@]}"; do printf '  - %s\n' "$item"; done
  exit 3
}

main() {
  parse_args "$@"
  preflight
  packages
  swap
  admin_login
  firewall
  ban_bruteforce
  node_js
  logs
  service_user
  deploy_keys
  site_checkout
  deploy_agent
  web_server
  start_deploys
  admin_checkout
  admin_env
  admin_npm
  admin_service
  lock_ssh
  summary
}

main "$@"
