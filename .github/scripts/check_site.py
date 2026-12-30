#!/usr/bin/env python3
"""Check the built site: every local file a page or stylesheet points at must
exist, every page must have what search engines need (a unique title, a
description, its own canonical URL and JSON-LD that parses), and the sitemap
must list exactly the pages we have. Blog posts must also describe themselves
as a BlogPosting and keep their title and description short enough for search
results.

    npm run build && python3 .github/scripts/check_site.py [folder]

The folder is the web root to check. Default: dist/ of this checkout.
No page may be hidden from search engines, except the error page. Only with
BLOG_DRAFTS=1, for a build that was made with it, posts may be: those are drafts.
"""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

ORIGIN = "https://mobilecart.ph/"
HOSTS = {"", "mobilecart.ph", "www.mobilecart.ph"}
REQUIRED = [
    "index.html", "about/index.html", "contact/index.html", "privacy/index.html", "products/index.html",
    "products/iphone/index.html", "products/mac/index.html", "products/ipad/index.html", "products/accessories/index.html",
    "robots.txt",
]
POST = re.compile(r"blog/[^/]+/index\.html")
POST_FIELDS = ("headline", "datePublished", "author", "publisher")
TITLE_MAX, DESCRIPTION_MAX = 60, 160
CSS_URL = re.compile(r"url\(\s*['\"]?([^'\")]+)")


class Page(HTMLParser):
    """The links of one page, and what its head tells search engines."""

    def __init__(self, text):
        super().__init__()
        self.links = []
        self.title = self.description = self.robots = ""
        self.canonicals = []
        self.json_ld = []
        self.redirects = False
        self.reading = None
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = {name: value or "" for name, value in attrs}
        canonical = tag == "link" and "canonical" in a.get("rel", "").lower().split()
        for name, value in a.items():
            if not value or canonical:  # check_head compares the canonical with the page's own address
                continue
            if name in ("href", "src", "poster", "data-src"):
                self.links.append(value)
            elif name in ("srcset", "data-srcset"):
                self.links += [c.split()[0] for c in value.split(",") if c.strip()]
            elif name == "style":
                self.links += CSS_URL.findall(value)
        if tag == "title" and not self.title:
            self.reading = "title"
        elif tag == "style":
            self.reading = "style"
        elif tag == "meta":
            name, content = (a.get("name") or a.get("property", "")).lower(), a.get("content", "").strip()
            if name == "description":
                self.description = content
            elif name == "robots":
                self.robots = content.lower()
            elif name in ("og:image", "twitter:image") and content:
                self.links.append(content)
            elif a.get("http-equiv", "").lower() == "refresh":
                self.redirects = True
        elif canonical:
            self.canonicals.append(a.get("href", "").strip())
        elif tag == "script" and a.get("type", "").strip().lower() == "application/ld+json":
            self.reading = "json_ld"
            self.json_ld.append("")

    def handle_data(self, data):
        if self.reading == "title":
            self.title += data
        elif self.reading == "json_ld":
            self.json_ld[-1] += data
        elif self.reading == "style":
            self.links += CSS_URL.findall(data)

    def handle_endtag(self, tag):
        if tag in ("title", "script", "style"):
            self.reading = None


def exists(root, file, link):
    """True when the web server would answer 200 for `link` as used in `file`."""
    url = urlsplit(urljoin(ORIGIN + file, link.strip()))
    if url.scheme not in ("http", "https") or url.netloc not in HOSTS:
        return True
    target = root / unquote(url.path).lstrip("/")
    return target.is_file() or (target / "index.html").is_file()


def check_head(page, url, titles):
    """Problems with one page's head. `titles` maps title -> first page. `url` is None for the error page, which has no address of its own."""
    title = " ".join(page.title.split())
    errors = [f"missing {what}" for what, value in
              (("title", title), ("meta description", page.description), ("JSON-LD", page.json_ld or url is None)) if not value]
    if title and titles.setdefault(title, url) != url:
        errors.append(f"duplicate title {title!r}, also on {titles[title]}")
    if url and page.canonicals != [url]:
        errors.append(f"canonical must be {url}, found {', '.join(page.canonicals)}" if page.canonicals else "missing canonical")
    for block in page.json_ld:
        try:
            json.loads(block)
        except ValueError as error:
            errors.append(f"invalid JSON-LD: {error}")
    return errors


def nodes(value):
    """Every object in some JSON-LD, however deep."""
    if isinstance(value, dict):
        yield value
        value = list(value.values())
    for item in value if isinstance(value, list) else []:
        yield from nodes(item)


def check_post(page, draft):
    """Problems only a blog post can have. Its canonical and the rest of its head are checked like those of any page."""
    errors = []
    for what, text, limit in (("title", page.title, TITLE_MAX), ("description", page.description, DESCRIPTION_MAX)):
        length = len(" ".join(text.split()))
        if length > limit:
            errors.append(f"{what} has {length} characters, the limit is {limit}")
    found = []
    for block in page.json_ld:
        try:
            found += [node for node in nodes(json.loads(block)) if "BlogPosting" in (node.get("@type"), *(node["@type"] if isinstance(node.get("@type"), list) else []))]
        except ValueError:
            pass  # check_head reports it
    if len(found) != 1:
        errors.append(f"needs one BlogPosting in its JSON-LD, found {len(found)}")
    return errors + [f"BlogPosting has no {field}" for node in found[:1] for field in POST_FIELDS if not node.get(field) and not (draft and field == "datePublished")]


def check_sitemap(root, pages):
    """Problems with sitemap.xml: unreadable, or not a list of exactly `pages`."""
    try:
        tree = ET.parse(root / "sitemap.xml")
    except (OSError, ET.ParseError) as error:
        return [f"sitemap.xml: cannot be read: {error}"]
    urls = [(loc.text or "").strip() for loc in tree.iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
    return [
        *([] if urls else ["sitemap.xml: lists no URLs"]),
        *(f"sitemap.xml: lists {url} twice" for url in sorted({url for url in urls if urls.count(url) > 1})),
        *(f"sitemap.xml: no page for {url}" for url in sorted(set(urls) - pages)),
        *(f"sitemap.xml: does not list {url}" for url in sorted(pages - set(urls))),
    ]


def check(root, drafts=False):
    """(number of links checked, problems) for the site in `root`. `drafts`: it was built with the drafts of the blog."""
    errors = [f"missing file: {file}" for file in REQUIRED if not (root / file).is_file()]
    checked = 0
    titles = {}
    listed = set()
    for path in sorted([*root.rglob("*.html"), *root.rglob("*.css")]):
        file = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8")
        if path.suffix == ".css":
            links = CSS_URL.findall(text)
        else:
            page = Page(text)
            links = page.links
            # The page Astro writes for a redirect is a stub without any of this.
            if not page.redirects:
                if "</html>" not in text.lower():
                    errors.append(f"{file}: no closing </html>, file looks cut off")
                url = None if file == "404.html" else ORIGIN + re.sub(r"(^|/)index\.html$", r"\1", file)
                errors += [f"{file}: {problem}" for problem in check_head(page, url, titles)]
                hidden = bool({"noindex", "none"} & {rule.strip() for rule in page.robots.split(",")})
                is_post = POST.fullmatch(file)
                draft = bool(drafts and is_post and hidden)
                if is_post:
                    errors += [f"{file}: {problem}" for problem in check_post(page, draft)]
                if url and not hidden:
                    listed.add(url)
                elif url and not draft:
                    errors.append(f"{file}: hidden from search engines (noindex)")
        checked += len(links)
        errors += [f"{file}: broken link {link}" for link in links if not exists(root, file, link)]
    return checked, errors + check_sitemap(root, listed)


def main(args):
    if len(args) > 1 or any(arg.startswith("-") for arg in args):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    root = Path(args[0]) if args else Path(__file__).resolve().parents[2] / "dist"
    if not root.is_dir():
        print(f"::error::there is no folder {root}: run npm run build first")
        return 1
    checked, errors = check(root, drafts=os.environ.get("BLOG_DRAFTS") == "1")
    print(f"{checked} links checked, {len(errors)} problems")
    for error in errors:
        print(f"::error::{error}")
    return 1 if errors or not checked else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
