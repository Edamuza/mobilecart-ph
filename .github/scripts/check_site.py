#!/usr/bin/env python3
"""Fail if a page or stylesheet points at a local file that does not exist.

    python3 .github/scripts/check_site.py
"""
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[2]
HOSTS = {"", "mobilecart.ph", "www.mobilecart.ph"}
REQUIRED = ["index.html", "about/index.html", "contact/index.html", "products/index.html"]
CSS_URL = re.compile(r"url\(\s*['\"]?([^'\")]+)")


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.found = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if not value:
                continue
            if name in ("href", "src", "poster"):
                self.found.append(value)
            elif name == "srcset":
                self.found += [c.split()[0] for c in value.split(",") if c.strip()]
            elif name == "style":
                self.found += CSS_URL.findall(value)


def exists(page, link):
    """True when nginx would answer 200 for `link` as used on `page`."""
    base = "https://mobilecart.ph/" + page.relative_to(ROOT).as_posix()
    url = urlsplit(urljoin(base, link.strip()))
    if url.scheme not in ("http", "https") or url.netloc not in HOSTS:
        return True
    target = ROOT / unquote(url.path).lstrip("/")
    return target.is_file() or (target / "index.html").is_file()


def main():
    errors = [f"missing page: {p}" for p in REQUIRED if not (ROOT / p).is_file()]
    checked = 0
    for page in sorted([*ROOT.rglob("*.html"), *ROOT.rglob("*.css")]):
        text = page.read_text(encoding="utf-8")
        if page.suffix == ".html":
            if "</html>" not in text.lower():
                errors.append(f"{page.relative_to(ROOT)}: no closing </html>, file looks cut off")
            parser = Links()
            parser.feed(text)
            links = parser.found
        else:
            links = CSS_URL.findall(text)
        for link in links:
            checked += 1
            if not exists(page, link):
                errors.append(f"{page.relative_to(ROOT)}: broken link {link}")
    print(f"{checked} links checked, {len(errors)} problems")
    for error in errors:
        print(f"::error::{error}")
    return 1 if errors or not checked else 0


if __name__ == "__main__":
    sys.exit(main())
