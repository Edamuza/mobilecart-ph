# MobileCart PH — mobilecart.ph

Static marketing site for MobileCart PH (Apple devices, Philippines). Plain HTML, CSS and JS: no build step, no backend.

## Layout

- `index.html`, `about/`, `contact/`, `products/<model>/`: pages
- `assets/`: css, js, images, videos
- `serve.py`: local preview server only (threaded, supports video Range requests). Do not use in production.
- `deploy/nginx-mobilecart.ph.conf`: production nginx server block

## Local preview

    python3 serve.py        # http://localhost:8000

## Production

Served directly by nginx from `/var/www/mobilecart-preview` on the Contabo VPS, behind Cloudflare.
UFW only allows 80/443 from Cloudflare. nginx returns 404 for dotfiles, `deploy/`, `*.py` and `*.md`, and directory listings are off.

Deploy: `git pull` in `/var/www/mobilecart-preview`. If the nginx config changed:

    cp deploy/nginx-mobilecart.ph.conf /etc/nginx/sites-available/mobilecart.ph
    nginx -t && systemctl reload nginx

The origin TLS cert lives at `/etc/nginx/ssl/mobilecart.ph/` and is not in this repo.
