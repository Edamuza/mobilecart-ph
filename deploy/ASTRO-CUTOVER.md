# Switching a server to the built (Astro) site

Do this once, when the Astro version goes to `main`. Before Astro a server served a checkout of the source (branch `production`). After it, a server serves what CI built (branch `site-dist`).

**Why the live site cannot break in between:** the new CI never moves `production`. A server that is not switched yet keeps serving its last static pages, for as long as you like. The new site goes into a new folder, and visitors move over in one nginx reload. The old folder stays, for going back.

| | Before | After |
|---|---|---|
| Branch the server pulls | `production` | `site-dist` |
| Checkout | `/var/www/mobilecart-preview` | `/var/www/mobilecart-site` |
| Folder nginx serves | the checkout | `/var/www/mobilecart-site/site` |
| `/deploy/version` | the commit on `main` | the same: the commit on `main` that was built |

## The order of everything

GitHub's `main` was still at `aab51b1` on 2026-12-28. The last static version, with the admin and the Hostinger setup, is commit `71b8a8d`. Astro is built on top of that one, so it must reach `main` first and on its own.

1. **Contabo's nginx rules [Mac].** `71b8a8d` adds the folders `admin/`, `data/` and `tools/`, and Contabo serves its whole checkout. Install the rules that hide them before you push:

```
git show 71b8a8d:deploy/nginx-mobilecart.ph.conf | ssh root@OLD_IP 'cp /etc/nginx/sites-available/mobilecart.ph /root/nginx-before-admin.conf && cat > /etc/nginx/sites-available/mobilecart.ph && nginx -t && systemctl reload nginx'
```

2. **The static version [Mac].** Then wait for a green CI run:

```
git push origin 71b8a8d:refs/heads/main
```

   Push it like this and not through a squashed pull request: a squash makes a new commit, and step 1 below would then stop.
3. **Hostinger**, if you move there first: follow `deploy/hostinger/RUNBOOK.md` as it is in `71b8a8d`. That is what `/opt/mobilecart-kit` on the new server contains. From here on, the admin can be used.
4. **Astro:** this guide, from step 1.

## Which parts to do

| Your situation | Do |
|---|---|
| Hostinger is live | 1, 2, **3B**, 4. If you still keep Contabo to fall back on, then also **3A** there. |
| Contabo is still live | 1, 2, **3A**, 4 |

A Contabo server that you do not switch stays on the last static pages, so falling back to it would show old products.

**[Mac]** is your own computer, **[server]** is the server you are switching. On Contabo run the commands as root. On Hostinger log in as `siteadmin`, then run `sudo -i` first. Paste each block whole: it stops at the first error.

## 1. Before Astro goes to main

1. **Hostinger only [server]:** turn the admin off. From the moment Astro is on `main` until step 3B is done, the old admin code must not run. The shop stays up; the admin and click counting stop. First look at the admin's Saves page: no save may be under way.

```
systemctl disable --now mobilecart-admin
```

2. Check that everything saved so far is live **[server]**. All three codes must be the same. If not, wait for CI and look again.

```
cat /var/lib/mobilecart-deploy/deployed-sha
git ls-remote https://github.com/Edamuza/mobilecart-ph.git refs/heads/main refs/heads/production
```

3. **Bring the admin's saves into the Astro branch [Mac].** Everything saved on the static site is on `main`, as data, photos and old HTML pages. A plain merge gives conflicts in every page that a save rewrote. The block below keeps the Astro branch as it is and takes only the data and the photos; Astro builds the pages from them. Run it in a checkout without uncommitted changes, also if you think nothing was saved:

```
(
set -e
git diff --quiet HEAD
git switch --quiet astro
git pull --quiet --ff-only
git fetch --quiet origin
if git merge-base --is-ancestor origin/main HEAD; then echo "Nothing to bring over."; exit 0; fi
base=$(git merge-base HEAD origin/main)
other=$(git log --format='%h %an: %s' "$base..origin/main" | grep -v '^[0-9a-f]* MobileCart Admin: ' || true)
if [ -n "$other" ]; then echo "STOP, these commits on main are not admin saves:"; echo "$other"; exit 1; fi
git diff --quiet "$base" HEAD -- data/products.json data/reviews.json || { echo "STOP, the Astro branch changed the data too."; exit 1; }
git merge --quiet --no-commit --no-ff --strategy=ours origin/main
git checkout --quiet origin/main -- data/products.json data/reviews.json
git diff --name-only --no-renames --diff-filter=AM "$base" origin/main -- assets | while IFS= read -r f; do mkdir -p "$(dirname "public/$f")"; git show "origin/main:$f" > "public/$f"; git add "public/$f"; done
git diff --name-only --no-renames --diff-filter=D "$base" origin/main -- assets | while IFS= read -r f; do git rm --quiet --ignore-unmatch "public/$f"; done
git commit --quiet --allow-empty -m "Bring over what was saved in the admin"
git show --stat --format=%s --first-parent HEAD
)
```

   The list at the end may only contain `data/products.json`, `data/reviews.json` and `.webp` files under `public/assets/images/`. Old pages, also those of products added since, are not in it: Astro makes them. If it says STOP, there is more to combine than admin saves, and nothing was merged. Do that merge by hand (`git merge origin/main`), with the same outcome: no old HTML pages, no `sitemap.xml`, photos under `public/assets/`.
4. Build and check it, then push **[Mac]**:

```
(
set -e
npm ci --ignore-scripts
npm run build
python3 .github/scripts/check_site.py dist
git push
)
```

   Look at a product that was changed or added in the admin: `npm run preview`.
5. **Now** wait until the pull request with Astro is green on GitHub. An earlier green run does not count: it did not have these saves.
6. Keep a copy of the files that will be replaced **[server]**:

```
(
set -e
cd /
test ! -e /root/mobilecart-static.tar.gz
tar -czf /root/mobilecart-static.tar.gz usr/local/sbin/mobilecart-* etc/systemd/system/mobilecart-* etc/nginx/sites-available/mobilecart.ph
tar -tzf /root/mobilecart-static.tar.gz
)
```

It must list at least `mobilecart-deploy`, its `.service` and `.timer`, and `mobilecart.ph`.

## 2. Put Astro on main

Merge the pull request. If GitHub says it has conflicts, or `main` moved since step 1, do step 1 items 3 to 5 again. In the CI run on GitHub, wait until **Publish the built site** is green. That creates the `site-dist` branch.

The third job, **Verify live deploy**, waits 15 minutes for the server and then turns red. That is expected if step 3 takes longer; step 4 runs it again.

If the first job is red, nothing was published and the live site is unchanged. Fix it on `main`, or revert the merge. Leave the admin off until step 3B is done, or until the revert is live.

## 3A. Switch the Contabo server

1. Get the new files and the built site. This changes nothing for visitors **[server]**:

```
(
set -e
cd /
git clone --quiet --depth 1 --branch main https://github.com/Edamuza/mobilecart-ph.git /root/mobilecart-kit
install -d -m 0755 -o www-data -g www-data /var/www/mobilecart-site
runuser -u www-data -- env HOME=/var/lib/mobilecart-deploy/home GIT_TERMINAL_PROMPT=0 git clone --quiet --branch site-dist https://github.com/Edamuza/mobilecart-ph.git /var/www/mobilecart-site
cat /var/www/mobilecart-site/SOURCE_SHA
ls /var/www/mobilecart-site/site
)
```

2. Compare the nginx settings in use with the new ones. Expect a new `root` and fewer `location` rules. **If anything else differs, stop:** someone changed the server by hand, and that change must go into the repo first.

```
diff /etc/nginx/sites-available/mobilecart.ph /root/mobilecart-kit/deploy/nginx-mobilecart.ph.conf
```

3. Switch **[server]**:

```
(
set -e
cd /root/mobilecart-kit/deploy
systemctl stop mobilecart-deploy.timer
install -m 0755 mobilecart-deploy.sh /usr/local/sbin/mobilecart-deploy
install -m 0644 mobilecart-deploy.service mobilecart-deploy.timer /etc/systemd/system/
install -m 0644 nginx-mobilecart.ph.conf /etc/nginx/sites-available/mobilecart.ph
systemctl daemon-reload
nginx -t
systemctl reload nginx
systemctl start mobilecart-deploy.service
systemctl start mobilecart-deploy.timer
mobilecart-deploy status
)
```

If it stops before the last command, go to "Going back".

## 3B. Switch the Hostinger server

The setup script does the whole switch. Use the same options as always **[server]**:

```
(
set -e
cd /opt/mobilecart-kit
git pull --ff-only
deploy/hostinger/provision.sh --auto-reboot 20:00
deploy/hostinger/verify.sh
)
```

It clones the built site, installs the new deploy script and nginx settings, checks that nginx really serves the new folder, and starts the admin again with its new code. If `site-dist` does not exist yet, it stops before changing anything. Every line of `verify.sh` must say `ok`.

## 4. Check that it worked

1. `/deploy/version` shows the newest commit on `main` **[Mac]**:

```
curl -s https://mobilecart.ph/deploy/version
git ls-remote https://github.com/Edamuza/mobilecart-ph.git refs/heads/main
```

2. The pages come from the build **[server]**. This prints `built site`:

```
curl -sk --resolve mobilecart.ph:443:127.0.0.1 https://mobilecart.ph/ | cmp - /var/www/mobilecart-site/site/index.html && echo "built site"
```

   On a Contabo server that is only your fallback, this and `mobilecart-deploy status` are the whole check: the public address is Hostinger.

3. Click through the home page, a product, About and Contact on your phone.
4. On GitHub, open the CI run and choose **Re-run failed jobs** if the verify job was red. It must turn green.
5. **Hostinger:** open https://mobilecart.ph/admin/, make a small change and save. The first save is the slowest, because it downloads the packages. It must reach "On the site".

From now on, never push to `site-dist` or `production` by hand.

## Going back

### Right away: the old pages, in one step

This puts the old files back. Visitors get the last static pages again **[server]**:

```
(
set -e
if systemctl cat mobilecart-admin.service >/dev/null 2>&1; then systemctl disable --now mobilecart-admin; fi
systemctl stop mobilecart-deploy.timer
tar -C / -xzf /root/mobilecart-static.tar.gz
systemctl daemon-reload
nginx -t
systemctl reload nginx
systemctl start mobilecart-deploy.service
systemctl start mobilecart-deploy.timer
cat /var/lib/mobilecart-deploy/deployed-sha
)
```

The admin stays off, because `main` still holds Astro and its code no longer fits the old site. New pushes do not reach this server, and CI's verify job is red. To go forward again, repeat step 3; in 3A skip item 1, the folders are already there.

### For good: Astro off main

1. On GitHub, open the merged pull request and choose **Revert**.
2. If products or reviews were saved in the admin since the switch, the revert's CI run is red, because the old pages do not have those changes. On the revert branch **[Mac]**: move any new photo from `public/assets/` to the same place in `assets/`, run `node tools/site-build/build.mjs --prune`, commit and push.
3. Merge it when CI is green. The old CI is back too: it moves `production`, and the server pulls it within a minute.
4. **Hostinger [server]:** start the admin again with the old setup script, using your usual options:

```
(
set -e
cd /opt/mobilecart-kit
git pull --ff-only
deploy/hostinger/provision.sh --auto-reboot 20:00
deploy/hostinger/verify.sh
)
```

`site-dist` and `/var/www/mobilecart-site` can stay. If Astro comes back later, start again at step 1; delete `/root/mobilecart-static.tar.gz` first.

## Tidying up

After at least two weeks without problems, and only when **every** server you keep has been switched:

- **[server]** `rm -r /var/www/mobilecart-preview /root/mobilecart-static.tar.gz`
- On GitHub, delete the `production` branch.

After this, "Going back" no longer works.

## What can go wrong

| What you see | Cause | What to do |
|---|---|---|
| `cannot read ... (site-dist)` and "still serves the static site" | CI has not published yet | Wait for **Publish the built site** in step 2. Nothing was changed. |
| `is not /var/www/mobilecart-site/site/index.html` in the deploy log | nginx still serves the old folder | Check the certificate line in `provision.sh`'s output, or `nginx -T \| grep root` |
| The deploy says `no-source-sha`, `not-plain-files` or `not-fast-forward` | Something other than CI wrote to `site-dist` | The live site is unchanged. Undo that push, then push a commit to `main`. |
| `mobilecart-deploy status` lists the newest build under "failed builds", and CI's verify job stays red | That build did not pass the health check, or was refused. It is never tried again, not even after a restart or a re-run of CI | Find the reason in `journalctl -u mobilecart-deploy -e`, then push a new commit to `main`. An empty one is enough if the site itself was fine: `git commit --allow-empty -m "Deploy again"` |
| The last result says `waiting ... until nginx serves` | nginx is down, or still serves the old folder. The build is not marked as failed | Fix nginx (`nginx -t`, `systemctl status nginx`). It deploys by itself within a minute |
| Publish says "main does not contain" | `main` was force-pushed | Put the lost commit back on `main` |
| Saves in the admin fail while installing or building | npm cannot be reached, or the server ran out of memory | `journalctl -u mobilecart-admin -n 50`. Nothing was published; save again later. |
