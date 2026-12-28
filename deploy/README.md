# Deploying mobilecart.ph

Moving to, or running on, the Hostinger server: see `hostinger/RUNBOOK.md`.

Pushing to `main` deploys the site. Nothing else to do.

1. CI runs the site checks (links, assets, script syntax).
2. If they pass, CI fast-forwards `production` to that commit.
3. Within about a minute the server's timer pulls `production` and health-checks the site.
   If the site is unhealthy it rolls back to the previous commit and does not retry that commit.
4. CI waits until https://mobilecart.ph/deploy/version shows the commit, otherwise the run goes red.

Pull requests run the checks but never deploy. GitHub holds no key or access to the server.

**Do not edit files or run `git pull` in `/var/www/mobilecart-preview`.** Local changes, or a
checkout ahead of `production`, make the agent refuse to deploy.

## On the server

    mobilecart-deploy status            # live commit, production commit, last result
    journalctl -u mobilecart-deploy -e  # deploy log
    systemctl stop mobilecart-deploy.timer   # pause deploys (start to resume)

To go back to an earlier version, revert the commit on `main` and push.

## Installing or changing the agent or nginx config

These run as root, so a commit never changes them by itself. After reviewing a change:

    install -m 0755 deploy/mobilecart-deploy.sh /usr/local/sbin/mobilecart-deploy
    install -m 0644 deploy/mobilecart-deploy.service deploy/mobilecart-deploy.timer /etc/systemd/system/
    install -m 0644 deploy/nginx-mobilecart.ph.conf /etc/nginx/sites-available/mobilecart.ph
    systemctl daemon-reload && systemctl enable --now mobilecart-deploy.timer
    nginx -t && systemctl reload nginx
