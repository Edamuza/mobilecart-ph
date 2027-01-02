# Deploying mobilecart.ph

Moving to, or running on, the Hostinger server: see `hostinger/RUNBOOK.md`.
Switching a server from the old static site to the built (Astro) site, once: see `ASTRO-CUTOVER.md`.

Pushing to `main` deploys the site. Nothing else to do.

1. CI runs `npm ci --ignore-scripts` and `npm run build`, and checks the result in `dist/` (links, assets, SEO tags, script syntax).
2. If that passes, CI adds those same files to the `site-dist` branch (`publish-site.sh`).
3. Within about a minute the server's timer pulls `site-dist` and health-checks the site.
   If the site is unhealthy it rolls back to the previous build and does not retry that one.
4. CI waits until https://mobilecart.ph/deploy/version shows the commit, otherwise the run goes red.

Pull requests are built and checked but never deployed. GitHub holds no key or access to the server.
Public pages need only nginx on the server, no Node.

## The `site-dist` branch

Only CI writes to it, and it only moves forward. Each commit holds one build:

| Path | What it is |
|---|---|
| `SOURCE_SHA` | the commit on `main` that was built. `/deploy/version` reports this one. |
| `site/` | the contents of `dist/`. nginx serves this folder and nothing else. |

`mobilecart-deploy` refuses a build without a valid `SOURCE_SHA`, or with symbolic links in it.

**Do not edit files or run `git pull` in `/var/www/mobilecart-site`.** Local changes, or a
checkout ahead of `site-dist`, make the agent refuse to deploy.

## On the server

    mobilecart-deploy status            # live commit, newest build, last result
    journalctl -u mobilecart-deploy -e  # deploy log
    systemctl stop mobilecart-deploy.timer   # pause deploys (start to resume)

To go back to an earlier version, revert the commit on `main` and push. Never push to `site-dist` by hand.

## Installing or changing the agent or nginx config

These run as root, so a commit never changes them by itself. On Hostinger, `hostinger/provision.sh`
installs them (copying the Markdown snippets first, running `nginx -t`, and restoring the previous
config and snippets if `nginx -t` fails).

On the Contabo server, after reviewing a change, install the deploy agent:

```bash
install -m 0755 deploy/mobilecart-deploy.sh /usr/local/sbin/mobilecart-deploy
install -m 0644 deploy/mobilecart-deploy.service deploy/mobilecart-deploy.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now mobilecart-deploy.timer
```

Then install the nginx snippets first, back up the existing config, test with `nginx -t`, and
restore the previous files automatically if the test fails (a missing snippet causes `nginx -t`
to fail, so never leave an untested config on disk):

```bash
backup=$(mktemp -d)
for f in /etc/nginx/sites-available/mobilecart.ph \
         /etc/nginx/snippets/mobilecart-markdown-maps.conf \
         /etc/nginx/snippets/mobilecart-markdown-locations.conf; do
  [ -f "$f" ] && cp -a "$f" "$backup/$(basename "$f")"
done

install -d -m 0755 /etc/nginx/snippets
install -m 0644 deploy/nginx-markdown-maps.conf /etc/nginx/snippets/mobilecart-markdown-maps.conf
install -m 0644 deploy/nginx-markdown-locations.conf /etc/nginx/snippets/mobilecart-markdown-locations.conf
install -m 0644 deploy/nginx-mobilecart.ph.conf /etc/nginx/sites-available/mobilecart.ph

if nginx -t; then
  systemctl reload nginx
  rm -rf "$backup"
else
  [ -f "$backup/mobilecart.ph" ] && cp -a "$backup/mobilecart.ph" /etc/nginx/sites-available/mobilecart.ph
  for s in mobilecart-markdown-maps.conf mobilecart-markdown-locations.conf; do
    if [ -f "$backup/$s" ]; then
      cp -a "$backup/$s" "/etc/nginx/snippets/$s"
    else
      rm -f "/etc/nginx/snippets/$s"
    fi
  done
  rm -rf "$backup"
  echo "nginx -t failed; previous config restored and nginx was not reloaded." >&2
fi
```

## Rollout order for Markdown page copies (server rule first)

Always land Markdown page copies in this order — **never** ship the build output before the nginx
rules are installed:

1. **Server rule first (both Hostinger and Contabo):** apply the snippets and nginx config on
   Hostinger (`sudo deploy/hostinger/provision.sh ...`) and on Contabo (the backup/install block
   above) before the Astro Markdown build integration reaches `main`. With the existing build
   (no `index.html.md` files yet), the new nginx rules are completely safe: `Accept: text/markdown`
   falls back to normal HTML and direct `/…/index.html.md` returns `404`. Run
   `sudo deploy/hostinger/verify.sh` on Hostinger to confirm.
2. **Build second:** merge the Astro build integration and `check_markdown.py` CI step to `main`.
   Once `site-dist` deploys, `index.html.md` copies are immediately served with
   `Content-Type: text/markdown; charset=utf-8`, `X-Robots-Tag: noindex`, `Vary: Accept`,
   `Link: <https://mobilecart.ph/...>; rel="canonical"`, and `Cache-Control: no-store`
   (negotiated) / `no-cache` (direct). (Shipping the build before the server rule would let the
   old `location /` serve bare `index.html.md` files as `200 application/octet-stream` without
   `X-Robots-Tag: noindex` or a canonical `Link`.) Re-run `sudo deploy/hostinger/verify.sh`, and
   verify live through Cloudflare that `Accept: text/markdown` returns `cf-cache-status: DYNAMIC`
   (or `BYPASS`) and a subsequent browser request still gets HTML.
3. **Head link last:** only after live `.md` URLs answer `200` with the right headers and
   Cloudflare behavior is verified, enable `<link rel="alternate" type="text/markdown" ...>` in
   the page `<head>`.

The servers get `deploy/` files by pulling `main`, so each step is its own merge to `main`, and
each merge carries only its own files:

| Merge | Files | Then |
|---|---|---|
| 1. Server rule | `deploy/**` only: the two `nginx-markdown-*.conf` snippets, both nginx configs, `provision.sh`, `verify.sh`, `test-markdown.sh`, `README.md`, `RUNBOOK.md` | Owner installs on both hosts with sudo, `verify.sh` passes |
| 2. Build | `src/integrations/markdown.mjs`, `astro.config.mjs`, `package.json`, `package-lock.json`, `tools/site-build/test/markdown.test.mjs`, `.github/scripts/check_markdown.py`, `.github/scripts/test_markdown/`, `.github/workflows/ci-cd.yml`, `admin/src/publish.js`, `admin/test/publish.test.js` | CI green, live `.md` checks pass |
| 3. Head link | `markdown({ headLink: true })` in `astro.config.mjs` and the matching code in `markdown.mjs` | — |

Do not merge 2 together with 1: the build would go live before the server rule. Do not split the
CI check from the build step in 2: `check_markdown.py` fails on a build without copies, and the admin
runs it before every save once the file exists, so every save would be refused.
