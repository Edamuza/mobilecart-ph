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
installs them. On the Contabo server, after reviewing a change:

    install -m 0755 deploy/mobilecart-deploy.sh /usr/local/sbin/mobilecart-deploy
    install -m 0644 deploy/mobilecart-deploy.service deploy/mobilecart-deploy.timer /etc/systemd/system/
    install -m 0644 deploy/nginx-mobilecart.ph.conf /etc/nginx/sites-available/mobilecart.ph
    systemctl daemon-reload && systemctl enable --now mobilecart-deploy.timer
    nginx -t && systemctl reload nginx
