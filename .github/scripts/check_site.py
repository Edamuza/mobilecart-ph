#!/usr/bin/env python3
"""Fail if a page or stylesheet points at a local file that does not exist, or
if a public page is missing what search engines need: a unique title, a
description, a canonical URL and JSON-LD that parses. Also checks that every
sitemap URL maps to a page.

    python3 .github/scripts/check_site.py
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[2]
HOSTS = {"", "mobilecart.ph", "www.mobilecart.ph"}
REQUIRED = ["index.html", "about/index.html", "contact/index.html", "products/index.html"]
# Folders that are never served as public pages, so they need no SEO tags.
PRIVATE = {"admin", "api", "data", "deploy", "node_modules", "tools"}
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


class Head(HTMLParser):
    """The title, description, canonical and JSON-LD blocks of one page."""

    def __init__(self):
        super().__init__()
        self.title = self.description = self.canonical = ""
        self.json_ld = []
        self.reading = None

    def handle_starttag(self, tag, attrs):
        a = {name: value or "" for name, value in attrs}
        if tag == "title" and not self.title:
            self.reading = "title"
        elif tag == "meta" and a.get("name", "").lower() == "description":
            self.description = a.get("content", "").strip()
        elif tag == "link" and "canonical" in a.get("rel", "").lower().split():
            self.canonical = a.get("href", "").strip()
        elif tag == "script" and a.get("type", "").strip().lower() == "application/ld+json":
            self.reading = "json_ld"
            self.json_ld.append("")

    def handle_data(self, data):
        if self.reading == "title":
            self.title += data
        elif self.reading == "json_ld":
            self.json_ld[-1] += data

    def handle_endtag(self, tag):
        if tag in ("title", "script"):
            self.reading = None


def check_head(name, text, titles):
    """Problems with one public page's head. `titles` maps title -> first page."""
    head = Head()
    head.feed(text)
    title = " ".join(head.title.split())
    errors = [f"{name}: missing {what}" for what, value in
              (("title", title), ("meta description", head.description), ("canonical", head.canonical)) if not value]
    if title and titles.setdefault(title, name) != name:
        errors.append(f"{name}: duplicate title {title!r}, also on {titles[title]}")
    for block in head.json_ld:
        try:
            json.loads(block)
        except ValueError as error:
            errors.append(f"{name}: invalid JSON-LD: {error}")
    return errors


def check_sitemap():
    """Problems with sitemap.xml: unreadable, empty, or listing pages we do not have."""
    try:
        tree = ET.parse(ROOT / "sitemap.xml")
    except (OSError, ET.ParseError) as error:
        return [f"sitemap.xml: cannot be read: {error}"]
    urls = [(loc.text or "").strip() for loc in tree.iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
    errors = [] if urls else ["sitemap.xml: lists no URLs"]
    for url in urls:
        # exists() waves other sites through; a sitemap may only list this one.
        if not url.startswith("https://mobilecart.ph/") or not exists(ROOT / "sitemap.xml", url):
            errors.append(f"sitemap.xml: no page for {url}")
    return errors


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
    titles = {}
    for page in sorted([*ROOT.rglob("*.html"), *ROOT.rglob("*.css")]):
        text = page.read_text(encoding="utf-8")
        if page.suffix == ".html":
            if "</html>" not in text.lower():
                errors.append(f"{page.relative_to(ROOT)}: no closing </html>, file looks cut off")
            parser = Links()
            parser.feed(text)
            links = parser.found
            if page.relative_to(ROOT).parts[0] not in PRIVATE:
                errors += check_head(page.relative_to(ROOT), text, titles)
        else:
            links = CSS_URL.findall(text)
        for link in links:
            checked += 1
            if not exists(page, link):
                errors.append(f"{page.relative_to(ROOT)}: broken link {link}")
    errors += check_sitemap()
    print(f"{checked} links checked, {len(errors)} problems")
    for error in errors:
        print(f"::error::{error}")
    return 1 if errors or not checked else 0


if __name__ == "__main__":
    sys.exit(main())
