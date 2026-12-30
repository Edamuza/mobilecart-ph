import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { markdown, targets } from "../src/markdown.js";
import { EMPTY_POST, formatPost, parsePost, PostError } from "../src/post-file.js";
import { postProblems, readPostForm } from "../src/post-form.js";
import { writePost } from "../src/posts.js";
import { postPage } from "../src/views/posts.js";
import { catalogue, formFields, git, HAS_ASTRO, HAS_BLOG, linkModules, startApp, STUB_COMMANDS, webp } from "./helpers.js";

const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const send = (fields) => fields.filter(([name]) => name !== "_csrf");
const fileOf = (slug) => `content/posts/${slug}.md`;
const coverOf = (slug) => `public/assets/images/blog/${slug}/cover.webp`;

const FULL = {
  ...EMPTY_POST, slug: "full-post", title: 'Is "sealed" enough? A guide: #1', seo_title: "Is sealed enough?", description: "It's 100% — ñ, 日本, \\ and 😀.", summary: "Yes.\n\nMostly: 'yes'.",
  status: "published", published: "2027-01-15", updated: "2027-02-01", author: { type: "person", name: "Ana Reyes", role: "Store manager", url: "https://example.com/ana" },
  cover: { image: "/assets/images/blog/full-post/cover.webp", alt: "A sealed box", width: 1600, height: 900 },
  related_products: ["iphone-18-pro", "ipad-mini-7"], related_posts: ["2027", "null"], faq: [{ q: "Why: really?", a: "See [this](/about/).\nTwo lines" }, { q: "- b", a: "c: #d" }],
  body: "## One\n\nText with **bold**, 5 < 6 & [a link](/products/iphone/).\n\n---\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n    indented",
};
/** A post file with only what is required. */
const fileText = (fields = {}) => formatPost({ ...EMPTY_POST, title: "A post", description: "About a post", summary: "In short.", body: "## Part\n\nText.", ...fields });

async function setUp(t, posts = {}, options) {
  const started = await startApp(t, options);
  const { repos, app } = started;
  for (const [slug, fields] of Object.entries(posts)) repos.pushFromElsewhere(fileOf(slug), typeof fields === "string" ? fields : fileText({ title: `About ${slug}`, ...fields }));
  await app.publisher.sync();
  const user = started.signedIn();
  return {
    ...started, user,
    post: (slug) => parsePost(slug, repos.file(fileOf(slug))),
    open: async (url) => formFields(await (await user.get(url)).text()),
    /** The hidden version that the publish, unpublish and delete buttons send. */
    version: async (slug) => [["version", /name="version" value="([^"]+)"/.exec(await (await user.get(`/admin/posts/${slug}`)).text())[1]]],
    async upload() {
      const res = await started.request("/admin/uploads?kind=blog", { method: "POST", headers: { cookie: user.cookie, "x-csrf-token": user.csrf }, body: webp(1600, 900) });
      assert.equal(res.status, 201);
      return (await res.json()).id;
    },
  };
}
async function newPost({ open }, values = {}) {
  const fields = await open("/admin/posts/new");
  for (const [name, value] of Object.entries({ title: "How to check a phone", slug: "check-a-phone", summary: "Look at the box.", description: "How to check that a phone is new.", body: "## The box\r\n\r\nIt is sealed.", ...values })) fields.set(name, value);
  return fields;
}
const problemsOf = async (res) => { assert.equal(res.status, 400); return /data-errors>[\s\S]*?<ul>([\s\S]*?)<\/ul>/.exec(await res.text())[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"'); };

/* ---------- The file ---------- */

test("a post survives being written and read, and its file is what the contract shows", () => {
  const { photo, ...full } = FULL;
  assert.deepEqual(parsePost("full-post", formatPost(FULL)), full);
  const text = formatPost(FULL);
  assert.equal(formatPost(parsePost("full-post", text)), text);
  for (const line of ["status: published", "published: 2027-01-15", "  type: person", "  image: /assets/images/blog/full-post/cover.webp", "  width: 1600", "related_products: [iphone-18-pro, ipad-mini-7]", 'related_posts: ["2027", "null"]']) {
    assert.ok(text.split("\n").includes(line), line);
  }
  assert.equal(fileText(), '---\ntitle: "A post"\ndescription: "About a post"\nsummary: "In short."\nstatus: draft\n---\n\n## Part\n\nText.\n');
});

test("reads the YAML that people write by hand", () => {
  const post = parsePost("x", `\uFEFF---\r
# a comment
title: How to: no
`.replace("How to: no", "Plain text, isn't quoted  # comment") + `description: 'It''s
  "single"'
summary: >-
  Folded over
  two lines.

  New paragraph
status:   draft
published: 2027-01-15
author: # the store
  type: organization
  name: "MobileCart PH"
related_products:
- iphone-17-pro
- "ipad-mini-7"
related_posts: [ a-b , 'c' ]
cover: { image: /a.webp, alt: "One, two", width: 640,
  height: 400 }
faq:
  - q: One?
    a: |
      First
      second
  -
    q: "Two \\u00e9\\n?"
    a: 'x'
---
Body
---
more
`);
  assert.deepEqual([post.title, post.description, post.summary], ["Plain text, isn't quoted", `It's "single"`, "Folded over two lines.\nNew paragraph"]);
  assert.deepEqual([post.published, post.author.name, post.related_products, post.related_posts], ["2027-01-15", "MobileCart PH", ["iphone-17-pro", "ipad-mini-7"], ["a-b", "c"]]);
  assert.deepEqual(post.cover, { image: "/a.webp", alt: "One, two", width: 640, height: 400 });
  assert.deepEqual([post.faq, post.body], [[{ q: "One?", a: "First\nsecond" }, { q: "Two é\n?", a: "x" }], "Body\n---\nmore"]);
});

test("refuses what it cannot read for certain, and says where", () => {
  const cases = [
    ["no front matter", /between two lines of ---/], ["---\ntitle: x\n", /between two lines/], ["---\ntitle: a: b\n---\n", /line 2: put this text in double quotes/],
    ["---\ntitle: \"open\n---\n", /line 2: text in quotes/], ["---\ntitle: one\n\n  two\n---\n", /line 4: .*indented too far/], ["---\ntitle: one\n  two: three\n---\n", /line 3: put this text in double quotes/], ["---\ntitle: x\ntitle: y\n---\n", /line 3: "title" is there twice/],
    ["---\nprice: 5\n---\n", /price: is not a field/], ["---\nrelated_posts: a\n---\n", /related_posts: must be a list/], ["---\nrelated_posts: [a\n---\n", /line 2: the part in \[ \]/],
    ["---\ncover:\n  image: a\n  size: 2\n---\n", /cover\.size: is not a field/], ["---\ntitle: [a]\n---\n", /title: must be one text/], ["---\nauthor: {type}\n---\n", /line 2: this group/], ["---\nauthor: { type: person, size: 1 }\n---\n", /author\.size: is not a field/],
    ["---\n\ttitle: x\n---\n", /tabs/], ["---\ntitle: *x\n---\n", /double quotes/], ["---\ntitle: \"\\q\"\n---\n", /not a known escape/], ["---\nfaq:\n  - q: a\n - q: b\n---\n", /line 4/],
  ];
  for (const [text, message] of cases) assert.throws(() => parsePost("x", text), (error) => error instanceof PostError && message.test(error.message), text);
});

test("opening and saving a post changes nothing in it", () => {
  const post = { ...FULL, photo: "abc", related_posts: ["other"] };
  const posts = [post, { ...FULL, slug: "other", title: "Other", seo_title: "Other" }];
  const markup = String(postPage({ post, base: post, version: "v", isNew: false, session: { csrf: "x" }, posts, products: catalogue().products }));
  const read = readPostForm(new URLSearchParams(formFields(markup)), post, { today: "2030-01-01" });
  assert.deepEqual(read, { post, slug: "full-post", uploads: {} });
  assert.deepEqual(postProblems(read, { posts, data: catalogue(), photos: null, isNew: false }), []);
});

test("the preview escapes everything and only links to safe addresses", () => {
  const out = String(markdown('## T <script>\n\n[x](javascript:alert(1)) **b** `<i>` ![a"b](/x.webp)\n\n1. one\n2. two\n\n| h |\n| - |\n| c |'));
  assert.doesNotMatch(out, /<script|javascript:|<i>/);
  assert.match(out, /<h2>T &lt;script&gt;<\/h2><p>x <strong>b<\/strong> <code>&lt;i&gt;<\/code> <img src="\/x\.webp" alt="a&quot;b"><\/p><ol start="1"><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(out, /<th scope="col">h<\/th>[\s\S]*<td>c<\/td>/);
});

test("a long text full of unclosed brackets does not keep the server busy", () => {
  for (const text of [`[${"[a](/b) ".repeat(200)}`, "[".repeat(50_000), "[a](/b) ".repeat(5000), "*a ".repeat(20_000), "` ".repeat(20_000), `https://a${".".repeat(50_000)}x`]) {
    const start = performance.now();
    targets(text);
    const ms = performance.now() - start;
    assert.ok(ms < 100, `${text.slice(0, 20)}: ${Math.round(ms)} ms`);
    markdown(text);
    assert.ok(performance.now() - start < 1000, text.slice(0, 20));
  }
  assert.equal(targets(`[${"[a](/b) ".repeat(200)}`).links.length, 200);
});

test("line breaks that only some programs know do not lock a post", (t) => {
  const pasted = "One\u2028two\u2029three\rfour";
  const { post } = readPostForm(new URLSearchParams({ title: pasted, slug: "p", summary: pasted, description: pasted, body: pasted, status: "draft", faq_q: pasted, faq_a: pasted }), EMPTY_POST, { today: "2026-01-01" });
  assert.doesNotMatch(JSON.stringify(post), /[\u2028\u2029]/);
  assert.deepEqual([post.summary, post.faq[0].a], ["One\ntwo\nthree\nfour", "One\ntwo\nthree\nfour"]);
  // Also when they come from somewhere else, such as a file.
  const raw = { ...EMPTY_POST, slug: "p", title: pasted, summary: pasted, body: "x", faq: [{ q: "q", a: pasted }] };
  const { photo, ...same } = raw;
  assert.deepEqual(parsePost("p", formatPost(raw)), same);

  const dir = mkdtempSync(path.join(os.tmpdir(), "mc-write-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writePost(dir, raw);
  const before = readFileSync(path.join(dir, fileOf("p")), "utf8");
  for (const wrong of [{ published: "2026-01-01\nstatus: published" }, { status: "draft # x" }, { related_posts: ["a, b"] }, { body: "\n\nx" }]) {
    assert.throws(() => writePost(dir, { ...raw, ...wrong }), (error) => error.status === 422 && /^Nothing was saved: /.test(error.message), JSON.stringify(wrong));
  }
  assert.equal(readFileSync(path.join(dir, fileOf("p")), "utf8"), before, "the file that could be read is still there");
});

/* ---------- The whole way ---------- */

test("creates a draft, edits it, publishes, unpublishes and deletes it", async (t) => {
  const kit = await setUp(t);
  const { user, repos, open, upload, version, post, app } = kit;
  const before = repos.files();
  assert.match(await (await user.get("/admin/posts")).text(), /There are no posts yet/);

  const draft = await newPost(kit, { cover_upload: await upload(), cover_alt: "A sealed box" });
  draft.push(["related_products", "iphone-18-pro"], ["faq_q", "Is it new?"], ["faq_a", "Yes, see [about](/about/)."], ["price", "1"]);
  const created = await user.save("/admin/posts/new", send(draft));
  assert.equal(created.status, "deploying", created.error);
  assert.equal(git(repos.origin, "log", "-1", "--format=%s%n%b", "main").trim(), "Admin: Add post: How to check a phone");
  assert.equal(created.email, "owner@example.com");
  assert.deepEqual(git(repos.origin, "show", "--name-only", "--format=", "main").split("\n"), [fileOf("check-a-phone"), coverOf("check-a-phone")]);
  assert.deepEqual(post("check-a-phone"), {
    slug: "check-a-phone", title: "How to check a phone", seo_title: "", description: "How to check that a phone is new.", summary: "Look at the box.", status: "draft", published: "", updated: "", author: null,
    cover: { image: "/assets/images/blog/check-a-phone/cover.webp", alt: "A sealed box", width: 1600, height: 900 },
    related_products: ["iphone-18-pro"], related_posts: [], faq: [{ q: "Is it new?", a: "Yes, see [about](/about/)." }], body: "## The box\n\nIt is sealed.",
  });
  assert.throws(() => repos.page("blog/index.html"), /ENOENT/, "drafts are not built");
  assert.match(await (await user.get(`/admin/saves/${created.id}`)).text(), /Saved as a draft\. It is not shown[\s\S]*href="\/admin\/posts\/check-a-phone">Back to How to check a phone/);
  assert.equal((await user.get("/admin/photos/blog/check-a-phone/cover.webp")).status, 200);

  assert.equal((await user.save("/admin/posts/check-a-phone/publish", await version("check-a-phone"))).status, "deploying");
  assert.deepEqual([post("check-a-phone").status, post("check-a-phone").published], ["published", today()]);
  assert.match(repos.page("blog/check-a-phone/index.html"), /"@type":"BlogPosting"/);
  assert.match(repos.page("sitemap.xml"), /mobilecart\.ph\/blog\/<[\s\S]*blog\/check-a-phone\//);
  assert.ok(app.site.pages.has("/blog/check-a-phone/") && app.site.pages.has("/blog/"), "its views are counted");
  assert.match(await (await user.get("/admin/posts")).text(), /<h2>Published<\/h2>[\s\S]*href="\/blog\/check-a-phone\/"/);

  const fields = await open("/admin/posts/check-a-phone");
  fields.set("title", "How to check any phone");
  assert.equal((await user.save("/admin/posts/check-a-phone", send(fields))).status, "deploying");
  assert.equal(post("check-a-phone").updated, "", "only when ticked");
  const again = await open("/admin/posts/check-a-phone");
  again.push(["mark_updated", "yes"]);
  again.set("author", "person");
  again.set("author_name", "Ana Reyes");
  const edited = await user.save("/admin/posts/check-a-phone", send(again));
  assert.equal(edited.status, "deploying", edited.error);
  assert.deepEqual([post("check-a-phone").updated, post("check-a-phone").title, post("check-a-phone").author.name], [today(), "How to check any phone", "Ana Reyes"]);

  assert.equal((await user.save("/admin/posts/check-a-phone/unpublish", await version("check-a-phone"))).status, "deploying");
  assert.deepEqual([post("check-a-phone").status, post("check-a-phone").published], ["draft", today()]);
  assert.throws(() => repos.page("blog/index.html"), /ENOENT/);
  assert.doesNotMatch(repos.page("sitemap.xml"), /blog/);
  assert.ok(!app.site.pages.has("/blog/"));

  assert.equal((await user.post("/admin/posts/check-a-phone/delete", await version("check-a-phone"))).status, 400, "needs the tick");
  const deleted = await user.save("/admin/posts/check-a-phone/delete", [...await version("check-a-phone"), ["sure", "yes"]]);
  assert.equal(deleted.status, "deploying", deleted.error);
  assert.deepEqual(repos.files(), before, "its photo is gone too");
  assert.equal((await user.get("/admin/posts/check-a-phone")).status, 404);
});

test("the publishing date is today unless one was chosen, and a save without a change makes no commit", async (t) => {
  const kit = await setUp(t);
  const { user, repos, open, post } = kit;
  assert.equal((await user.save("/admin/posts/new", send(await newPost(kit, { status: "published" })))).status, "deploying");
  assert.equal((await user.save("/admin/posts/new", send(await newPost(kit, { status: "published", slug: "dated", title: "Dated", published: "2026-01-02" })))).status, "deploying");
  assert.deepEqual([post("check-a-phone").published, post("dated").published], [today(), "2026-01-02"]);
  const head = repos.head();
  assert.equal((await user.save("/admin/posts/dated", send(await open("/admin/posts/dated")))).status, "unchanged");
  assert.equal(repos.head(), head);
});

test("what needs a cover photo is only shown with one", async (t) => {
  const kit = await setUp(t, { plain: {}, "with-cover": { cover: { image: "/assets/images/blog/with-cover/hero.webp", alt: "Hero", width: 10, height: 10 } } });
  const page = async (slug) => (await kit.user.get(`/admin/posts/${slug}`)).text();
  const plain = await page("plain");
  assert.match(plain, /data-clear hidden>Remove photo/);
  assert.match(plain, /<span data-with-photo hidden>/);
  const covered = await page("with-cover");
  assert.match(covered, /data-clear>Remove photo/);
  assert.match(covered, /<span data-with-photo>/);
});

test("a cover can be replaced and removed, and nothing is left behind", async (t) => {
  const kit = await setUp(t, { "with-cover": { cover: { image: "/assets/images/blog/with-cover/hero.webp", alt: "Hero", width: 10, height: 10 } } });
  const { user, repos, open, upload, post } = kit;
  repos.pushFromElsewhere("public/assets/images/blog/with-cover/hero.webp", "RIFF");
  repos.pushFromElsewhere("public/assets/images/blog/with-cover/inside.webp", "RIFF");
  await kit.app.publisher.sync();
  const fields = await open("/admin/posts/with-cover");
  fields.set("cover_upload", await upload());
  assert.equal((await user.save("/admin/posts/with-cover", send(fields))).status, "deploying");
  const pictures = () => repos.files().filter((file) => file.startsWith("public/assets/images/blog/"));
  assert.deepEqual(pictures(), [coverOf("with-cover"), "public/assets/images/blog/with-cover/inside.webp"]);
  assert.deepEqual(post("with-cover").cover, { image: "/assets/images/blog/with-cover/cover.webp", alt: "Hero", width: 1600, height: 900 });
  const removed = await open("/admin/posts/with-cover");
  removed.set("cover_image", "");
  assert.equal((await user.save("/admin/posts/with-cover", send(removed))).status, "deploying");
  assert.equal(post("with-cover").cover, null);
  assert.deepEqual(pictures(), ["public/assets/images/blog/with-cover/inside.webp"], "a picture for the text stays");
  assert.equal((await user.save("/admin/posts/with-cover/delete", [...await kit.version("with-cover"), ["sure", "yes"]])).status, "deploying");
  assert.deepEqual(pictures(), []);
});

test("the address: a draft can move with its photos, a published post cannot", async (t) => {
  const kit = await setUp(t, { "old-name": { cover: { image: "/assets/images/blog/old-name/cover.webp", alt: "x", width: 1600, height: 900 }, body: "![x](/assets/images/blog/old-name/cover.webp)" }, live: { status: "published", published: "2026-01-01", related_posts: ["old-name"] } });
  const { user, repos, open, post } = kit;
  repos.pushFromElsewhere(coverOf("old-name"), "RIFF");
  await kit.app.publisher.sync();
  const live = await open("/admin/posts/live");
  live.set("slug", "other-name");
  assert.match(await problemsOf(await user.post("/admin/posts/live", send(live))), /Page address: cannot change while the post is published/);
  assert.ok(repos.files().includes(fileOf("live")));

  const fields = await open("/admin/posts/old-name");
  fields.set("slug", "live");
  assert.match(await problemsOf(await user.post("/admin/posts/old-name", send(fields))), /already used/);
  fields.set("slug", "new-name");
  const moved = await user.save("/admin/posts/old-name", send(fields));
  assert.equal(moved.status, "deploying", moved.error);
  assert.deepEqual(repos.files().filter((file) => /old-name|new-name/.test(file)), [fileOf("new-name"), coverOf("new-name")]);
  assert.deepEqual([post("new-name").cover.image, post("new-name").body, post("live").related_posts], ["/assets/images/blog/new-name/cover.webp", "![x](/assets/images/blog/new-name/cover.webp)", ["new-name"]]);
  assert.match(await (await user.get(`/admin/saves/${moved.id}`)).text(), /href="\/admin\/posts\/new-name"/);
});

test("says what is wrong, keeps what was typed and starts no save", async (t) => {
  const kit = await setUp(t, { taken: { status: "published", published: "2026-01-01" } });
  const { user, db } = kit;
  const cases = [
    [{ title: "" }, /Title: must not be empty/], [{ summary: " " }, /Short answer: /], [{ summary: "One. Two. Three. Four." }, /Short answer: 4 sentences, the limit is 3/], [{ description: "" }, /Description in search results: /], [{ body: "" }, /Text: must not be empty/],
    [{ seo_title: "x".repeat(61) }, /61 characters, the limit is 60/], [{ title: "x".repeat(70) }, /the title has 70 characters/], [{ description: "x".repeat(161) }, /161 characters, the limit is 160/],
    [{ body: "Hi <b>there</b>" }, /HTML is not allowed, and this has a &lt;b&gt; tag\. Use/], [{ body: "x <div class=\"wide\">" }, /this has a &lt;div&gt; tag\./], [{ body: "<https://a.co>" }, /write a link as \[words\]/], [{ body: "a <!-- c -->" }, /HTML is not allowed/], [{ body: "x\n<script src=y" }, /HTML is not allowed/], [{ body: "`<title>`" }, /HTML is not allowed/],
    [{ body: "# Big" }, /start headings with ##/], [{ body: "Big\n===" }, /start headings with ##/], [{ body: "#### Small" }, /start headings with ##/],
    [{ body: "![](/assets/images/blog/check-a-phone/a.webp)" }, /say what the image/], [{ body: "![x](https://example.com/a.webp)" }, /must be in \/assets\/images\/blog\/check-a-phone\//],
    [{ body: "![x](/assets/images/blog/check-a-phone/../../a.webp)" }, /must be in/], [{ body: "![x][ref]" }, /write an image as/], [{ body: "[x](javascript:alert(1))" }, /must start with https/], [{ body: "[x](www.example.com)" }, /must start with https/],
    [{ body: "See https://example.com:99999/ now" }, /https:\/\/example\.com:99999\/ is not a working web address/], [{ body: "[x](https://example.com:99999/)" }, /not a working/], [{ body: "www.example.com:99999" }, /not a working/],
    [{ body: "[x][1]\n\n[1]: javascript:alert(1)" }, /the link to javascript:alert\(1\) must start with https/], [{ body: "a ` b\n\n[x](javascript:a) ` c" }, /must start with https/], [{ body: "![&nbsp;](/assets/images/blog/check-a-phone/a.webp)" }, /say what the image/],
    ...["", "A b", "../x", "a--b", "-a", "é", "a.md"].map((slug) => [{ slug }, /Page address: use only small letters/]),
    ...["taken", "new", "preview"].map((slug) => [{ slug }, /Page address: already used/]), [{ slug: "a".repeat(101) }, /101 characters/],
    [{ status: "live" }, /Status: /], [{ published: "2027-02-30" }, /Published on: must be a date/], [{ published: "soon" }, /must be a date/], [{ published: "2027-01-02", updated: "2027-01-01" }, /must not be before/], [{ updated: "2027-01-01" }, /until the post has a publishing date/],
    [{ author: "person" }, /Name of the writer: must not be empty/], [{ author: "person", author_name: "A", author_url: "http://x.y" }, /starting with https/],
    [{ cover_upload: "blog-1" }, /no longer on the server/], [{ cover_upload: `product-${"a".repeat(32)}`, cover_alt: "x" }, /no longer on the server/], [{ cover_upload: await kit.upload() }, /What the cover photo shows: must not be empty/],
    [{ title: "About taken", status: "published" }, /another page already uses this title/],
  ];
  for (const [values, message] of cases) {
    const problems = await problemsOf(await user.post("/admin/posts/new", send(await newPost(kit, values))));
    assert.match(problems, message, JSON.stringify(values));
    assert.doesNotMatch(problems.replace(/<a href="#f-[a-z0-9_-]+">/g, ""), /<a |<script|<b>/);
  }
  for (const [pairs, message] of [
    [[["related_products", "gone"]], /there is no product gone/], [[["related_posts", "gone"]], /there is no post gone/], [[["related_posts", "check-a-phone"]], /related to itself/],
    [[["faq_q", "Q"], ["faq_a", ""]], /Questions, row 1, Answer: must not be empty/], [[["faq_q", "Q"], ["faq_a", "- a list"]], /only plain text and links/], [[["faq_q", "Q"], ["faq_a", "**b**"]], /only plain text and links/], ...["~x~", "a\n\n    code", "x[^1]\n\n[^1]: note"].map((a) => [[["faq_q", "Q"], ["faq_a", a]], /only plain text and links/]), [[["faq_q", ""], ["faq_a", "x <i>"]], /Question: must not be empty[\s\S]*HTML is not allowed/],
  ]) {
    const fields = await newPost(kit);
    fields.push(...pairs);
    const res = await user.post("/admin/posts/new", send(fields));
    const html = await res.clone().text();
    assert.match(await problemsOf(res), message, JSON.stringify(pairs));
    if (pairs[0][1] === "gone") assert.match(html, /value="gone" checked> <span>gone \(no longer exists\)/);
  }
  const typed = await user.post("/admin/posts/new", send(await newPost(kit, { title: "", body: "My own words" })));
  assert.match(await typed.text(), /My own words/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM publishes").get().n, 0);
});

test("every problem links to its field, and the field says it too", async (t) => {
  const kit = await setUp(t);
  const fields = await newPost(kit, { title: "", slug: "A", seo_title: "x".repeat(70), body: "<b>", updated: "x", status: "published", author: "person" });
  fields.push(["related_products", "gone"], ["faq_q", "Q"], ["faq_a", ""]);
  const html = await (await kit.user.post("/admin/posts/new", send(fields))).text();
  const list = /data-errors>[\s\S]*?<ul>([\s\S]*?)<\/ul>/.exec(html)[1];
  const links = [...list.matchAll(/<a href="#(f-[^"]+)">/g)].map((m) => m[1]);
  assert.equal(list.match(/<li>/g).length, links.length, "all of them are links");
  for (const id of ["f-title", "f-slug", "f-seo_title", "f-body", "f-updated", "f-author_name", "f-related_products", "f-faq_a-0"]) assert.ok(links.includes(id), id);
  for (const id of links) {
    assert.equal(html.split(` id="${id}"`).length, 2, `${id} is there once`);
    assert.match(html, new RegExp(` id="${id}" aria-invalid="true" aria-describedby="${id.replace("f-", "e-")}"`));
    assert.match(html, new RegExp(`<small class="error" id="${id.replace("f-", "e-")}">[^<]{5}`));
  }
});

test("a draft that is not ready is not published by the button", async (t) => {
  const kit = await setUp(t, { unready: { body: "" } });
  const head = kit.repos.head();
  const res = await kit.user.post("/admin/posts/unready/publish", await kit.version("unready"));
  assert.match(await problemsOf(res), /Text: must not be empty/);
  assert.equal(kit.repos.head(), head);
});

/* ---------- Preview ---------- */

test("the preview shows what is in the form and saves nothing", async (t) => {
  const kit = await setUp(t);
  const { user, repos, db } = kit;
  const head = repos.head();
  const id = await kit.upload();
  const fields = await newPost(kit, { cover_upload: id, cover_alt: "Box", body: "## Part\r\n\r\n**Strong** [x](/about/)\r\n\r\n![p](/assets/images/blog/check-a-phone/p.webp)", summary: "" });
  const res = await user.post("/admin/posts/preview", send(fields));
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Approximate preview/);
  assert.match(html, /<h2>Part<\/h2><p><strong>Strong<\/strong>/);
  assert.match(html, new RegExp(`src="/admin/uploads/${id}\\.webp" alt="Box"`));
  assert.match(html, /src="\/admin\/photos\/blog\/check-a-phone\/p\.webp"/);
  assert.match(html, /1 thing to fix[\s\S]*Short answer: must not be empty/);
  assert.equal(repos.head(), head);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM publishes").get().n, 0);
  assert.equal((await kit.request("/admin/posts/preview", { method: "POST", headers: { cookie: user.cookie }, body: new URLSearchParams(send(fields)) })).status, 403, "needs the CSRF token");
  assert.equal((await kit.request("/admin/posts")).headers.get("location"), "/admin/login");
});

/* ---------- Two people ---------- */

const URL_A = "/admin/posts/post-a";
for (const late of [false, true]) {
  test(`two people changed the same post: theirs stays unless overwritten on purpose (${late ? "found while saving" : "found at once"})`, async (t) => {
    const kit = await setUp(t, { "post-a": { status: "published", published: "2026-01-01" } });
    const { user, repos, open, post, app } = kit;
    const mine = await open(URL_A);
    const theirs = await open(URL_A);
    theirs.set("summary", "Theirs");
    theirs.set("body", "## Theirs\r\n\r\nSame");
    mine.set("summary", "Mine");
    mine.push(["related_products", "ipad-mini-7"]);
    let page;
    if (late) {
      const [first, second] = await Promise.all([user.post(URL_A, send(theirs)), user.post(URL_A, send(mine))]);
      await app.publisher.idle();
      const lost = [first, second].map((res) => app.publisher.get(Number(res.headers.get("location").split("/").pop()))).find((job) => job.status === "failed");
      assert.match(lost.error, /Someone else changed this post/);
      page = await (await user.get(/href="([^"]+)">Open my changes again/.exec(await (await user.get(`/admin/saves/${lost.id}`)).text())[1])).text();
    } else {
      assert.equal((await user.save(URL_A, send(theirs))).status, "deploying");
      const res = await user.post(URL_A, send(mine));
      assert.equal(res.status, 409);
      page = await res.text();
    }
    assert.match(page, /Someone else changed this post while you were editing/);
    assert.match(page, /<h3>Short answer<\/h3>[\s\S]*<pre>Theirs<\/pre>[\s\S]*<pre>Mine<\/pre>/);
    assert.match(page, /already in the form below: Text\./);
    const form = formFields(page);
    assert.deepEqual([form.get("summary"), form.get("body"), form.get("related_products")], ["Mine", "## Theirs\r\n\r\nSame", "ipad-mini-7"]);

    const head = repos.head();
    const again = await user.post(URL_A, send(form));
    assert.match(await problemsOf(again.clone()), /tick the box to overwrite/);
    assert.equal(repos.head(), head);
    const second = formFields(await again.text());
    second.push(["overwrite", "yes"]);
    assert.equal((await user.save(URL_A, send(second))).status, "deploying");
    assert.deepEqual([post("post-a").summary, post("post-a").body, post("post-a").related_products], ["Mine", "## Theirs\n\nSame", ["ipad-mini-7"]]);
  });
}

test("a new cover over their new cover is a conflict, although the address is the same", async (t) => {
  // Every encoded photo is different here.
  let n = 0;
  const kit = await setUp(t, { "post-a": {} }, { encode: async (input, output) => writeFileSync(output, `RIFF${n += 1}`) });
  const { user, open, upload } = kit;
  const first = await open(URL_A);
  first.set("cover_upload", await upload());
  first.set("cover_alt", "Box");
  assert.equal((await user.save(URL_A, send(first))).status, "deploying");
  const [mine, theirs] = [await open(URL_A), await open(URL_A)];
  theirs.set("cover_upload", await upload());
  mine.set("cover_upload", await upload());
  assert.equal((await user.save(URL_A, send(theirs))).status, "deploying");
  const res = await user.post(URL_A, send(mine));
  assert.equal(res.status, 409);
  const page = await res.text();
  assert.match(page, /<h3>Cover photo<\/h3>[\s\S]*A new photo/);
  assert.match(page, /name="overwrite"/);
});

test("stale buttons do nothing, and text for a post that is gone is kept", async (t) => {
  const kit = await setUp(t, { "post-a": {}, "post-b": { related_posts: ["post-a"] } });
  const { user, repos, open, version, post } = kit;
  const stale = await version("post-a");
  const mine = await open(URL_A);
  mine.set("body", "A long text of mine");
  const theirs = await open(URL_A);
  theirs.set("summary", "Theirs");
  assert.equal((await user.save(URL_A, send(theirs))).status, "deploying");
  const head = repos.head();
  for (const name of ["publish", "delete"]) assert.equal((await user.post(`${URL_A}/${name}`, [...stale, ["sure", "yes"]])).headers.get("location"), URL_A);
  assert.match(await (await user.get(URL_A)).text(), /Someone else changed this post after you opened it/);
  assert.equal(repos.head(), head);

  assert.equal((await user.save(`${URL_A}/delete`, [...await version("post-a"), ["sure", "yes"]])).status, "deploying");
  assert.deepEqual(post("post-b").related_posts, [], "no post points at it any more");
  const res = await user.post(URL_A, send(mine));
  assert.equal(res.status, 409);
  const page = await res.text();
  assert.match(page, /Saving it adds it as a new post/);
  const form = formFields(page);
  assert.equal((await user.save("/admin/posts/new", send(form))).status, "deploying");
  assert.equal(post("post-a").body, "A long text of mine");
});

test("a form without its starting point is not used", async (t) => {
  const { user, open, repos } = await setUp(t, { "post-a": {}, "post-b": {} });
  const head = repos.head();
  const other = (await open("/admin/posts/post-b")).get("base");
  const real = JSON.parse((await open(URL_A)).get("base"));
  for (const base of [null, "", "null", "{}", '{"slug":"post-a"}', other, JSON.stringify({ ...real, extra: 1 }), JSON.stringify({ ...real, published: "2026-01-01\nstatus: published" })]) {
    const fields = await open(URL_A);
    if (base === null) fields.drop("base"); else fields.set("base", base);
    assert.equal((await user.post(URL_A, send(fields))).status, 400, String(base));
  }
  assert.equal(repos.head(), head);
});

/* ---------- The rest of the site ---------- */

test("a post that another one links to is not deleted, but can be unpublished: the link becomes plain text", async (t) => {
  const live = { status: "published", published: "2026-01-01" };
  const kit = await setUp(t, { "post-a": live, "post-b": { ...live, body: "See [my words](/blog/post-a/#part).", faq: [{ q: "Q", a: "[Answer](/blog/post-a/)" }] } });
  const { user, repos, open, post, version } = kit;
  const head = repos.head();
  const deleted = async () => (await user.save(`${URL_A}/delete`, [...await version("post-a"), ["sure", "yes"]])).error;
  assert.match(await deleted(), /^Not deleted: blog\/post-b\/ still links to this post/);
  assert.equal(repos.head(), head);
  assert.match(await (await user.get(URL_A)).text(), /Links to it in other posts become plain text/);

  const unpublished = await user.save(`${URL_A}/unpublish`, await version("post-a"));
  assert.equal(unpublished.status, "deploying", unpublished.error);
  assert.match(repos.page("blog/post-b/index.html"), /<p>See my words\.<\/p>[\s\S]*<p>Answer<\/p>/);
  assert.match(post("post-b").body, /\[my words\]\(\/blog\/post-a\/#part\)/, "the text of the other post is not changed");
  assert.match(await deleted(), /^Not deleted: blog\/post-b\/ still links/, "the link would lead nowhere");

  assert.equal((await user.save(`${URL_A}/publish`, await version("post-a"))).status, "deploying");
  assert.match(repos.page("blog/post-b/index.html"), /href="\/blog\/post-a\/#part"/);
  const fields = await open(URL_A);
  fields.set("status", "draft");
  assert.equal((await user.save(URL_A, send(fields))).status, "deploying", "and with the form");
});

test("a draft that a published post links to does not move, with the reason", async (t) => {
  const kit = await setUp(t, { "post-a": {}, "post-b": { status: "published", published: "2026-01-01", body: "[a](/blog/post-a/)" } });
  const head = kit.repos.head();
  const fields = await kit.open(URL_A);
  fields.set("slug", "post-c");
  const { error } = await kit.user.save(URL_A, send(fields));
  assert.equal(error, "Not saved: blog/post-b/ links to this post at its old address, blog/post-a/. Take that link out first, or keep the address.");
  assert.equal(kit.repos.head(), head);
});

test("an address that was public stays, until the post is deleted", async (t) => {
  const kit = await setUp(t, { "post-a": { status: "published", published: "2026-01-01" }, "post-b": {} });
  const { user, open, version } = kit;
  const move = async (slug) => { const fields = await open(`/admin/posts/${slug}`); fields.set("slug", "moved"); return user.post(`/admin/posts/${slug}`, send(fields)); };
  assert.equal((await user.save(`${URL_A}/unpublish`, await version("post-a"))).status, "deploying");
  assert.match(await problemsOf(await move("post-a")), /Page address: cannot change, because the post has been on the site/);
  assert.match(await (await user.get(URL_A)).text(), /name="slug"[^>]*readonly[\s\S]*the post has been on the site/);
  assert.doesNotMatch(await (await user.get("/admin/posts/post-b")).text(), /readonly/);
  const fields = await open(URL_A);
  fields.set("summary", "Still editable.");
  assert.equal((await user.save(URL_A, send(fields))).status, "deploying");

  assert.equal((await user.save(`${URL_A}/delete`, [...await version("post-a"), ["sure", "yes"]])).status, "deploying");
  assert.equal((await user.save("/admin/posts/new", send(await newPost(kit, { slug: "post-a" })))).status, "deploying");
  assert.equal((await move("post-a")).status, 303, "a new post at that address starts afresh");
  await kit.app.publisher.idle();
});

test("deleting a product takes it out of related products, but not out of a text", async (t) => {
  const live = { status: "published", published: "2026-01-01" };
  const kit = await setUp(t, { "post-a": { ...live, related_products: ["ipad-mini-7", "iphone-18-pro"] } });
  assert.equal((await kit.user.save("/admin/products/ipad-mini-7/delete", [["sure", "yes"]])).status, "deploying");
  assert.deepEqual(kit.post("post-a").related_products, ["iphone-18-pro"]);
  const other = await setUp(t, { "post-a": { ...live, body: "[x](/products/ipad-mini-7/)" } });
  assert.match((await other.user.save("/admin/products/ipad-mini-7/delete", [["sure", "yes"]])).error, /^Not deleted: blog\/post-a\/index\.html still links to this product\. Take the link out of that post/);
});

test("a file that cannot be read is listed with the reason and breaks nothing else", async (t) => {
  const kit = await setUp(t, { broken: "---\ntitle: a: b\n---\nx", fine: {} });
  const list = await (await kit.user.get("/admin/posts")).text();
  assert.match(list, /content\/posts\/broken\.md, line 2: put this text in double quotes/);
  assert.match(list, /About fine/);
  const page = await kit.user.get("/admin/posts/broken");
  assert.equal(page.status, 422);
  assert.match(await page.text(), /Ask your developer to correct content\/posts\/broken\.md/);
  assert.equal((await kit.user.get("/admin/posts/fine")).status, 200);
});

test("a save can change posts and their WebP pictures, and nothing beside them", async (t) => {
  const { app, repos } = await startApp(t, { commands: { ...STUB_COMMANDS, build: ["sh", "-c", `"$0" "$1" && file=$(cat ../extra-file) && mkdir -p "$(dirname "$file")" && echo >> "$file"`, ...STUB_COMMANDS.build] } });
  const start = async (file) => {
    writeFileSync(path.join(repos.dir, "extra-file"), file);
    const id = app.publisher.start({ what: "x", email: "a@b.c", change: (repo) => { mkdirSync(path.join(repo, "content/posts"), { recursive: true }); writeFileSync(path.join(repo, fileOf("a")), fileText({ summary: file })); } });
    await app.publisher.idle();
    return app.publisher.get(id);
  };
  for (const file of ["content/posts/a.mdx", "content/posts/sub/a.md", "content/posts/B.md", "content/other.md", "content/blog-swarm/a.md", "public/assets/images/blog/a.webp", "public/assets/images/blog/a/x.svg", "public/assets/images/blog/a/x.html", "public/assets/css/blog.css"]) {
    assert.match((await start(file)).error, /outside the site's content/, file);
  }
  for (const file of ["public/assets/images/blog/a/x.webp", "public/assets/images/blog/a/b/x.webp", "content/posts/b-2.md"]) assert.equal((await start(file)).status, "deploying", file);
});

/* ---------- check_site.py ---------- */

test("the site check knows what a blog post needs", async (t) => {
  const { repos } = await setUp(t, { "post-a": { status: "published", published: "2026-01-01" } });
  execFileSync(...STUB_COMMANDS.build.reduce((program, script) => [program, [script]]), { cwd: repos.repo });
  const PAGE = "blog/post-a/index.html";
  const check = (change, env = {}) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "mc-check-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    cpSync(path.join(repos.repo, "dist"), root, { recursive: true });
    change?.((file, edit) => writeFileSync(path.join(root, file), edit(readFileSync(path.join(root, file), "utf8"))), root);
    const run = spawnSync("python3", [path.join(repos.repo, ".github/scripts/check_site.py"), root], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
    return run.stdout.trim().split("\n").slice(1).map((line) => line.replace("::error::", ""));
  };
  const inPage = (from, to) => (edit) => edit(PAGE, (html) => { assert.ok(from instanceof RegExp ? from.test(html) : html.includes(from), String(from)); return html.replace(from, to); });
  const noindex = (file) => (edit) => edit(file, (html) => html.replace("</head>", '<meta name="robots" content="noindex, nofollow"></head>'));
  const drop = (page) => (edit) => edit("sitemap.xml", (xml) => xml.replace(new RegExp(`.*<loc>https://mobilecart\\.ph/${page}</loc>.*\\n`), ""));

  assert.deepEqual(check(), []);
  for (const field of ["headline", "datePublished", "author", "publisher"]) assert.deepEqual(check(inPage(`"${field}":`, `"x-${field}":`)), [`${PAGE}: BlogPosting has no ${field}`]);
  assert.deepEqual(check(inPage('"BlogPosting"', '"Article"')), [`${PAGE}: needs one BlogPosting in its JSON-LD, found 0`]);
  assert.deepEqual(check(inPage(/<title>.*?<\/title>/, `<title>${"é".repeat(61)}</title>`)), [`${PAGE}: title has 61 characters, the limit is 60`]);
  assert.deepEqual(check(inPage(/(name="description" content=")[^"]*/, `$1${"&amp;".repeat(161)}`)), [`${PAGE}: description has 161 characters, the limit is 160`]);
  assert.match(check(inPage(/(rel="canonical" href=")[^"]*/, "$1https://mobilecart.ph/blog/"))[0], /canonical must be https:\/\/mobilecart\.ph\/blog\/post-a\//);
  assert.deepEqual(check(drop("blog/")), ["sitemap.xml: does not list https://mobilecart.ph/blog/"]);
  assert.ok(check((edit, root) => rmSync(path.join(root, "blog/index.html"))).includes("sitemap.xml: no page for https://mobilecart.ph/blog/"));
  assert.ok(check(noindex(PAGE)).includes(`${PAGE}: hidden from search engines (noindex)`));
  assert.deepEqual(check((edit) => { noindex("about/index.html")(edit); drop("about/")(edit); }, { BLOG_DRAFTS: "1" }), ["about/index.html: hidden from search engines (noindex)"], "only posts are drafts");
  assert.deepEqual(check((edit) => { noindex(PAGE)(edit); drop("blog/post-a/")(edit); inPage(/"datePublished":"[^"]*",/, "")(edit); }, { BLOG_DRAFTS: "1" }), [], "a draft in a preview build needs no date");
  assert.ok(existsSync(path.join(repos.repo, "dist", PAGE)));
});

/* ---------- The real build ---------- */

const why = !HAS_BLOG ? "src/pages/blog is not in this checkout" : !HAS_ASTRO && !process.env.CI && "run npm ci in the main folder first";
test("a post through the real npm run build", { skip: why }, async (t) => {
  const kit = await setUp(t, {}, { commands: { install: STUB_COMMANDS.install } });
  linkModules(kit.repos.repo);
  const { user, repos, post } = kit;
  // Everything a post can have, with text that YAML or HTML could trip over.
  const values = { title: FULL.title, seo_title: FULL.seo_title, slug: "full-post", description: FULL.description, summary: FULL.summary, body: FULL.body, status: "published", published: "2026-01-15", updated: "2026-02-01",
    author: "person", author_name: "Ana Reyes", author_role: "Store manager", author_url: "https://example.com/ana", cover_upload: await kit.upload(), cover_alt: "A sealed box" };
  const fields = await newPost(kit, values);
  fields.push(["related_products", "iphone-18-pro"], ...FULL.faq.flatMap(({ q, a }) => [["faq_q", q], ["faq_a", a]]));
  const saved = await user.save("/admin/posts/new", send(fields));
  assert.equal(saved.status, "deploying", saved.error);
  assert.match(repos.page("blog/full-post/index.html"), /<title>Is sealed enough\?<\/title>[\s\S]*Ana Reyes[\s\S]*<strong>bold<\/strong>/);
  assert.match(repos.page("sitemap.xml"), /blog\/full-post\/<\/loc><lastmod>2026-02-01/);

  const draft = await user.save("/admin/posts/new", send(await newPost(kit)));
  assert.equal(draft.status, "deploying", draft.error);
  assert.doesNotMatch(repos.page("blog/index.html"), /check-a-phone/);

  const linker = await newPost(kit, { title: "Linker", slug: "linker", status: "published", body: "See [my words](/blog/full-post/)." });
  linker.push(["faq_q", "Q"], ["faq_a", "[Answer](/blog/full-post/)"]);
  assert.equal((await user.save("/admin/posts/new", send(linker))).status, "deploying");
  assert.match(repos.page("blog/linker/index.html"), /<a href="\/blog\/full-post\/"[^>]*>my words<\/a>/);
  const unpublished = await user.save("/admin/posts/full-post/unpublish", await kit.version("full-post"));
  assert.equal(unpublished.status, "deploying", unpublished.error);
  assert.equal(post("full-post").status, "draft");
  assert.match(repos.page("blog/linker/index.html"), /See my words\./);
  assert.doesNotMatch(repos.page("blog/linker/index.html"), /full-post/);
  assert.match((await user.save("/admin/posts/full-post/delete", [...await kit.version("full-post"), ["sure", "yes"]])).error, /^Not deleted: blog\/linker\/ still links/);
  assert.equal((await user.save("/admin/posts/linker/delete", [...await kit.version("linker"), ["sure", "yes"]])).status, "deploying");
  assert.throws(() => repos.page("blog/index.html"), /ENOENT/);
  assert.equal((await user.save("/admin/posts/full-post/delete", [...await kit.version("full-post"), ["sure", "yes"]])).status, "deploying");
});
