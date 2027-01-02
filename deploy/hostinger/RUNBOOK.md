# Moving mobilecart.ph from Contabo to Hostinger

**Is this server already running, and are you switching it from the static site to the built (Astro) site?** Then you need `../ASTRO-CUTOVER.md`, not this guide.

This guide is for a new server after Astro is on `main`. The site is built by CI and put on the branch `site-dist`; the server only downloads and serves it. Switch Contabo first with `../ASTRO-CUTOVER.md`, so that both servers show the same pages.

Contabo keeps serving the site until step 9, and you can go back to it in a minute (step 11). Nothing before step 9 is visible to visitors, except a temporary test address in step 8.

Each command says where to run it: **[Mac]** is your own computer, **[new]** is the Hostinger server, **[old]** is the Contabo server. Replace `NEW_IP` and `OLD_IP` with the servers' addresses.

## Checklist before you start

- [ ] `main` contains `deploy/hostinger/` and `admin/`, the last CI run on GitHub is green, and the branch `site-dist` exists
- [ ] You can log in to Hostinger, Cloudflare, GitHub (as an admin of `Edamuza/mobilecart-ph`) and Google Cloud
- [ ] You can still log in to Contabo over SSH
- [ ] **You know what else runs on Contabo.** Run `ls /etc/nginx/sites-enabled` **[old]**. This guide moves only mobilecart.ph.
- [ ] A screenshot of the Cloudflare DNS page for mobilecart.ph as it is now. You need it to go back.
- [ ] In Cloudflare, SSL/TLS > Overview: note the mode. It should be **Full (strict)**.

## 1. Create the server

1. If you have no SSH key yet **[Mac]**: `ssh-keygen -t ed25519`, and set a passphrase when asked.
2. Copy the public half **[Mac]**: `pbcopy < ~/.ssh/id_ed25519.pub`
3. In Hostinger, set up the VPS with a **plain operating system**: Ubuntu 24.04 LTS or 26.04 LTS. Do not choose a version with a control panel. Paste your key where it asks for an SSH key, and set a strong root password (the emergency way in, through Hostinger's browser terminal).
4. If you use Hostinger's own VPS firewall, let ports 22, 80 and 443 through. The script sets up a stricter one on the server.
5. Log in **[Mac]**: `ssh root@NEW_IP`

Hostinger's menus change now and then, so names may differ slightly.

## 2. First run of the setup script

**[new]**, as root:

```
apt-get update && apt-get install -y git
git clone https://github.com/Edamuza/mobilecart-ph.git /opt/mobilecart-kit
cd /opt/mobilecart-kit/deploy/hostinger
./provision.sh --dry-run
./provision.sh --auto-reboot 20:00
```

The dry run prints every step and changes nothing. The real run takes several minutes.

- `--auto-reboot 20:00` lets the server restart when a security update needs it. The clock is UTC, so this is 4:00 AM in Manila. The site is down for about a minute.
- The firewall opens SSH on port 22 only. If your server uses another port, add `--ssh-port PORT`. The script stops before touching the firewall when SSH is not on the port you gave.
- Your login on the server will be `siteadmin`. To choose another name, add `--admin-user NAME`.
- **Use the same options every time you run it.** To see them all: `./provision.sh --help`

It ends with a list of things that need you. That is expected: steps 3 to 6 are that list.

Set the password you will type for `sudo` **[new]**: `passwd siteadmin`

## 3. TLS certificate

**Option A: copy the one Contabo uses.** This passes it through your Mac without saving it there **[Mac]**:

```
scp -3 root@OLD_IP:/etc/nginx/ssl/mobilecart.ph/fullchain.pem root@NEW_IP:/etc/nginx/ssl/mobilecart.ph/
scp -3 root@OLD_IP:/etc/nginx/ssl/mobilecart.ph/privkey.pem   root@NEW_IP:/etc/nginx/ssl/mobilecart.ph/
```

**Option B: make a new one.** Choose this if root cannot log in to Contabo, or the script says the old one is expiring. In Cloudflare: SSL/TLS > Origin Server > Create Certificate. Keep the hostnames `mobilecart.ph` and `*.mobilecart.ph`. Then **[new]**:

```
nano /etc/nginx/ssl/mobilecart.ph/fullchain.pem    # paste "Origin Certificate"
nano /etc/nginx/ssl/mobilecart.ph/privkey.pem      # paste "Private Key"
```

Cloudflare shows the private key only once. Never put either file in the repo, an email or a chat. The script corrects the file permissions on its next run.

## 4. GitHub deploy keys

The server has two keys: one that can only read (for the site) and one that can write (so the admin can publish).

On github.com: the repo > Settings > Deploy keys > Add deploy key. Paste each line the script printed. Tick **Allow write access** only for the one ending in `admin, write`.

Or with the `gh` tool **[Mac]**. GitHub deletes keys added this way if you ever sign that `gh` login out of your GitHub account's authorised apps, so the website is the safer choice.

```
scp "root@NEW_IP:/etc/mobilecart/keys/*.pub" ~/Downloads/
gh repo deploy-key add ~/Downloads/site_ed25519.pub  --repo Edamuza/mobilecart-ph --title "Hostinger site (read-only)"
gh repo deploy-key add ~/Downloads/admin_ed25519.pub --repo Edamuza/mobilecart-ph --title "Hostinger admin (write)" --allow-write
gh repo deploy-key list --repo Edamuza/mobilecart-ph
```

Leave Contabo's key in place if there is one.

## 5. Google sign-in and settings

1. In [Google Cloud](https://console.cloud.google.com/auth/clients), using the store's account, create a project if needed and fill in the consent screen (audience: External).
2. Create a client of type **Web application** with exactly these two authorised redirect URIs:
   - `https://mobilecart.ph/admin/auth/callback`
   - `https://mobilecart.ph/admin/connect/google/callback`
3. While the app's status is "Testing", add every admin's Google address as a test user.
4. Run the script again **[new]**. It downloads the site and the admin's code, and creates the settings file: `./provision.sh --auto-reboot 20:00`
5. Fill in three lines **[new]**: `nano /etc/mobilecart-admin.env`
   - `ADMIN_EMAILS`: the Google accounts allowed in, separated by commas
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: from the client you just made

Leave the lines the script filled in as they are. The `GBP_` and `FB_` lines are optional; see `admin/README.md`.

## 6. Finish the setup and lock SSH

1. Run it again **[new]**: `./provision.sh --auto-reboot 20:00`. Only the SSH item should be left.
2. **Keep this window open.** In a second window, log in in a way that can only use your key **[Mac]**:

```
ssh -o PreferredAuthentications=publickey -o PasswordAuthentication=no siteadmin@NEW_IP
```

   Your key's own passphrase is fine. If it says `Permission denied`, the key does not work yet: do not go on.
3. In that second window **[new]**:

```
sudo /opt/mobilecart-kit/deploy/hostinger/provision.sh --auto-reboot 20:00 --lock-ssh
```

   The script looks in the server's log to see that this very login used a key. If it did not, it stops and changes nothing. It cannot tell inside `tmux` or `screen`; if the command in item 2 worked, add `--i-tested-key-login`.
4. In a third window, check that `ssh siteadmin@NEW_IP` still works. Then close the first one.

From now on root and passwords no longer work over SSH. Use `siteadmin` with your key.

**If you are ever locked out,** open the server in Hostinger's panel and use its browser terminal. It does not go through SSH or the firewall. Log in as root with the password from step 1 and run:

```
rm /etc/ssh/sshd_config.d/00-mobilecart.conf && systemctl reload ssh    # passwords and root work again
ufw allow 22/tcp                                                        # or the port you use
```

## 7. Test the new server directly

**[new]**: `sudo /opt/mobilecart-kit/deploy/hostinger/verify.sh`

Every line must say `ok`. It has to run on the server, because the firewall drops web requests that do not come through Cloudflare. To try one page by hand **[new]**:

```
curl -skI --resolve mobilecart.ph:443:127.0.0.1 https://mobilecart.ph/products/
```

## 8. Test it through Cloudflare

This proves that Cloudflare, the firewall and the certificate work together before any visitor depends on them.

1. In Cloudflare > DNS, add an **A** record: name `new`, address `NEW_IP`, **Proxied** (orange cloud).
2. Open `https://new.mobilecart.ph/` and click through some pages. Links that spell out mobilecart.ph open the old server; that is fine.
3. `https://new.mobilecart.ph/deploy/version` must show the same code as `https://mobilecart.ph/deploy/version`.
4. Do not sign in to the admin here. Google sends you back to mobilecart.ph, which is still Contabo.
5. **Delete the `new` record.**

An error 526 can also mean the certificate does not cover `*.mobilecart.ph`. Option B in step 3 fixes that.

## 9. Switch the site over

Choose a quiet hour, and do not publish or push anything in the 15 minutes before and after.

In Cloudflare > DNS, change only the web records:

| Record | Change |
|---|---|
| `A` for `mobilecart.ph` | set to `NEW_IP`, keep **Proxied** |
| `A` for `www`, if there is one | set to `NEW_IP`, keep **Proxied** |
| `AAAA` for either, if there is one | set to the new server's IPv6 address, or delete it |
| `CNAME` for `www` to `mobilecart.ph` | leave it |
| `MX`, `TXT` and everything else | **do not touch**, this is your email |

Because the records stay proxied, visitors usually move over within a few minutes.

## 10. Check after the switch

1. **[new]** `sudo tail -f /var/log/nginx/mobilecart.access.log`, then open https://mobilecart.ph on your phone. Your visit must appear. This is the proof that visitors reach the new server. Ctrl+C stops it.
2. Open https://mobilecart.ph/admin/ and sign in with Google.
3. Make a small change in the admin and save. The first save is the slowest, because it downloads the packages that build the site. It should show as live within a few minutes, and the CI run on GitHub should turn green.
4. Tap a "Message to Order" button on your phone and check that it shows up in the admin's report.
5. Look again the next day: `sudo /opt/mobilecart-kit/deploy/hostinger/verify.sh`

## 11. Going back to Contabo

In Cloudflare > DNS, put the old addresses from your screenshot back, still **Proxied**.

This is safe at any time while Contabo is running and was switched to the built site too (`../ASTRO-CUTOVER.md`, step 3A). It then keeps deploying every change by itself, so it has the same pages, including those published from the admin. A Contabo that was not switched shows the last pages from before Astro. Only the admin and click counting stop until you switch forward again. The counts already collected stay on Hostinger.

## 12. Closing Contabo

Wait at least **two weeks** without problems, including one publish from the admin and one restart of the new server (`sudo reboot`, then `verify.sh`). Then:

1. Check again that nothing else runs there: `ls /etc/nginx/sites-enabled`, `systemctl list-timers`, `docker ps`, `crontab -l` **[old]**.
2. In Cloudflare > DNS, search for `OLD_IP`. No record may use it, and neither may the `TXT` record that starts with `v=spf1`.
3. Turn deploys off **[old]**: `systemctl disable --now mobilecart-deploy.timer`
4. Delete Contabo's deploy key on GitHub, if it has one.
5. Take a last backup or snapshot of the server, then cancel it.

If you copied the certificate (step 3, option A), make a new one with option B afterwards, run the script again, and revoke the old one in Cloudflare.

## Everyday use

| To do | Command **[new]** |
|---|---|
| Check everything | `sudo /opt/mobilecart-kit/deploy/hostinger/verify.sh` |
| See the last deploy | `sudo mobilecart-deploy status` |
| Read the admin's log | `sudo journalctl -u mobilecart-admin -n 50` |
| Apply an edited settings file | `sudo systemctl restart mobilecart-admin` |
| Apply a change to `deploy/` | `cd /opt/mobilecart-kit && sudo git pull`, then `sudo deploy/hostinger/provision.sh --auto-reboot 20:00` |

Pages and admin code update themselves after a push to `main`. Files in `deploy/` run as root, so they change only when you apply them.

**Order when rolling out Markdown page copies (server rule first):** apply the `deploy/` nginx rules on **both** Hostinger (`provision.sh`, which installs the snippets first and puts the old config back if `nginx -t` fails) and Contabo (see `deploy/README.md`, with backup and rollback) **before** merging the Astro Markdown build change to `main`. With the old build, the new nginx rules stay clean (HTML fallback and `404` on `.md`), and `verify.sh` checks both states safely. Shipping the build first would expose bare `index.html.md` files without `X-Robots-Tag: noindex` or a canonical `Link`. Merge the build second, re-run `sudo /opt/mobilecart-kit/deploy/hostinger/verify.sh` (and check live through Cloudflare that `Accept: text/markdown` is not cached for browsers), and add the `<head>` alternate link last. Each of the three steps is a separate merge to `main` with only its own files; the list is in `deploy/README.md`, "Rollout order for Markdown page copies".

**Back up the admin's database.** Click statistics, the history of saves and the places of hidden products exist only there, not on GitHub. Turn on Hostinger's backups, and for a copy of your own:

```
[new]  sudo python3 -c 'import sqlite3; sqlite3.connect("/var/lib/mobilecart-admin/analytics.sqlite").backup(sqlite3.connect("/home/siteadmin/analytics.sqlite"))' && sudo chown siteadmin: ~/analytics.sqlite
[Mac]  scp siteadmin@NEW_IP:analytics.sqlite ~/Documents/
```

## What can go wrong

| What you see | Likely cause | What to do |
|---|---|---|
| The script says `Is this the CURRENT live server?` | You are on Contabo | Nothing was changed. Log in to `NEW_IP`. |
| `Permission denied (publickey)` in the script | The deploy key is not on GitHub yet, or the two were mixed up | Step 4, then run it again |
| "the admin deploy key cannot write" | Added without write access | Delete it on GitHub, add it again with **Allow write access** |
| You cannot log in over SSH | Wrong key or name, or five failed tries blocked you for an hour | Wait, or use Hostinger's browser terminal: see the end of step 6 |
| "SSH does not listen on port 22 but on: ..." | Your server uses another SSH port | Nothing was locked. Run it again with the `--ssh-port` it suggests |
| "this session did not log in with an SSH key" | You typed the account's password, or you are inside `tmux` | Step 6, item 2 |
| Cloudflare error 521 or 522 | nginx is down, or a firewall blocks Cloudflare | `systemctl status nginx`, `sudo ufw status`, and Hostinger's own firewall |
| Cloudflare error 525 or 526 | The certificate is missing, expired or for another name | Step 3, option B. Do not lower the SSL mode. |
| 502 on `/admin/`, the shop is fine | The admin app is not running | `sudo journalctl -u mobilecart-admin -n 50` names the missing setting |
| Google says `redirect_uri_mismatch` | A redirect address is not exact | Step 5: https, no `www`, no slash at the end |
| Google says access is blocked | You are not a test user | Step 5, item 3 |
| Saving in the admin fails while installing or building | The server cannot reach registry.npmjs.org, or it ran out of memory | `sudo journalctl -u mobilecart-admin -n 50`. Nothing was published; save again |
| Saving in the admin fails while sending | `main` got a branch protection rule, or the key was removed | Let the admin's deploy key bypass the rule |
| Saved, but never live | CI failed, or the deploy was refused | The Actions tab on GitHub, then `sudo mobilecart-deploy status` |
| Deploys stop with `dirty-tree` | Someone edited files in `/var/www/mobilecart-site` | `sudo -u www-data git -C /var/www/mobilecart-site status` shows them. Move the change into the repo. |
| The script waits for `site-dist` | CI has not finished a green run on `main` yet | The Actions tab on GitHub, then run the script again |
| CI stays red after the switch, the site is fine | The new server is not deploying | `sudo journalctl -u mobilecart-deploy -e` |
| The script warns that a Cloudflare range is missing | Cloudflare added addresses | Add the range to `nginx-mobilecart.ph.conf` in the repo, then apply it |
| Email stops | An `MX` or `TXT` record was changed | Restore it from your screenshot |

The admin's key can write to the whole repo, and whatever reaches `main` and passes CI goes live. If you think the server was broken into, delete that key on GitHub first.
