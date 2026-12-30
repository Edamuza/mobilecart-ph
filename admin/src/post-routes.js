/* The Posts pages of the admin: list, editor, preview, publish, unpublish, delete. */
import { isDeepStrictEqual } from "node:util";
import { getSetting, setSetting } from "./db.js";
import { HttpError } from "./http.js";
import { EMPTY_POST, formatPost, parsePost, PostError, readPosts } from "./post-file.js";
import { merge, postProblems, readPostForm, undone } from "./post-form.js";
import { createPost, deletePost, editPost, readPost, setStatus } from "./posts.js";
import { readCatalogue, versionOf } from "./products.js";
import { postPage, postsPage, previewPage } from "./views/posts.js";

/** For a save that takes a page away: says which other pages link to it, instead of "broken link". */
export const linkedFrom = (address, sorry) => (message) => {
  const pages = [...message.matchAll(/::error::(\S+): broken link (\S+)/g)].filter(([, , link]) => link.includes(address)).map(([, page]) => page.replace(/index\.html$/, ""));
  return pages.length ? new HttpError(409, sorry([...new Set(pages)].map((page) => page || "the home page").join(", "))) : null;
};

export function createPostRoutes({ config, db, photos, publisher, publish, show, back, today }) {
  const { repoDir } = config;
  const nameOf = (post) => post.title || post.slug;
  const linksTo = (slug, not) => linkedFrom(`blog/${slug}/`, (pages) => `${not}: ${pages} still links to this post. Take that link out first.`);
  // The file does not say whether a draft was on the site before, so the database does: such an address stays as it is.
  const wasPublic = (slug) => getSetting(db, `post-public:${slug}`) !== null;
  const rememberPublic = (slug) => ({ done: () => setSetting(db, `post-public:${slug}`, today()) });

  function postOf(slug) {
    const post = readPost(repoDir, slug);
    if (!post) throw new HttpError(404, "There is no such post.");
    return post;
  }
  /** What a save submitted earlier, to open a failed one again. */
  function draftOf(ctx, isNew, slug) {
    const job = /^\d{1,12}$/.test(ctx.query.get("draft") || "") && publisher.get(Number(ctx.query.get("draft")));
    const draft = job && JSON.parse(job.draft || "null");
    return draft?.post && draft.isNew === isNew && (isNew || draft.post.slug === slug)
      ? { ...draft, notice: "These are your changes from the save that failed. Nothing of them is saved yet." } : null;
  }
  const known = () => ({ posts: readPosts(repoDir), data: readCatalogue(repoDir) });
  const problemsIn = (submitted, isNew) => postProblems(submitted, { ...known(), photos, isNew, wasPublic: !isNew && wasPublic(submitted.post.slug) });

  /** `submitted.base` and `submitted.was` as for products: what the form was made from, and what it was before someone else's change. */
  function showEditor(ctx, submitted, { isNew = false, problems = [], status = problems.length ? 400 : 200 } = {}) {
    const { posts, data } = known();
    show(ctx, isNew ? "Write a post" : nameOf(submitted.base), "/admin/posts", postPage({
      ...submitted, isNew, problems, wasPublic: !isNew && wasPublic(submitted.post.slug), session: ctx.session, posts, products: data.products, version: submitted.base && versionOf(submitted.base),
    }), status);
  }
  function showMerged(ctx, submitted, current, status) {
    const merged = merge(submitted.base, submitted, current);
    const conflicts = undone(submitted.base, merged, current);
    showEditor(ctx, { ...merged, base: current, was: conflicts.length ? submitted.base : null, conflicts }, { status });
  }
  /** The post was deleted or moved while someone was writing: their text becomes a new post, so that it is not lost. */
  function showOrphan(ctx, { post, slug, uploads }, status) {
    const kept = { ...post, slug, cover: uploads.cover ? post.cover : null, photo: null };
    showEditor(ctx, { post: kept, slug, uploads, notice: "Someone else deleted this post or changed its address while you were editing. Your text is below. Saving it adds it as a new post." }, { isNew: true, status });
  }
  /** A post sent back by our own form, or null. */
  function readBase(text, slug) {
    try {
      const post = JSON.parse(text);
      const photo = typeof post.photo === "string" ? post.photo : null;
      return post.slug === slug && isDeepStrictEqual({ ...parsePost(slug, formatPost(post)), photo }, post) ? post : null;
    } catch (error) {
      if (error instanceof PostError || error instanceof SyntaxError || error instanceof TypeError) return null;
      throw error;
    }
  }

  function addPost(ctx) {
    const submitted = readPostForm(ctx.form, EMPTY_POST, { today: today() });
    const problems = problemsIn(submitted, true);
    if (problems.length) return showEditor(ctx, submitted, { isNew: true, problems });
    publish(ctx, `Add post: ${nameOf(submitted.post)}`, (repo) => createPost(repo, submitted, { photos }), {
      draft: { ...submitted, isNew: true }, ...(submitted.post.status === "published" && rememberPublic(submitted.slug)),
    });
  }

  function savePost(ctx, slug) {
    const base = readBase(ctx.form.get("base"), slug);
    if (!base) throw new HttpError(400, "The form was incomplete. Reload the post and try again.");
    const submitted = { ...readPostForm(ctx.form, base, { today: today() }), base };
    const current = readPost(repoDir, slug);
    if (!current) return showOrphan(ctx, submitted, 409);
    const version = versionOf(base);
    if (version !== versionOf(current)) return showMerged(ctx, submitted, current, 409);

    const was = readBase(ctx.form.get("was"), slug);
    const conflicts = was ? undone(was, submitted, current) : [];
    const problems = problemsIn(submitted, false);
    if (conflicts.length && ctx.form.get("overwrite") !== "yes") problems.unshift({ field: "overwrite", where: "Changes by someone else", what: "tick the box to overwrite them, or put their text back" });
    if (problems.length) return showEditor(ctx, { ...submitted, was: conflicts.length ? was : null, conflicts }, { problems });
    publish(ctx, `Edit post: ${nameOf(submitted.post)}`, (repo) => editPost(repo, slug, submitted, { photos, version }), {
      draft: { ...submitted, isNew: false },
      explain: submitted.slug === slug ? linksTo(slug, "Not saved")
        : linkedFrom(`blog/${slug}/`, (pages) => `Not saved: ${pages} links to this post at its old address, blog/${slug}/. Take that link out first, or keep the address.`),
      ...([base.status, submitted.post.status].includes("published") && rememberPublic(slug)),
    });
  }

  function postRoute(ctx, slug) {
    if (ctx.req.method === "POST") return savePost(ctx, slug);
    const draft = draftOf(ctx, false, slug);
    const post = readPost(repoDir, slug);
    if (!post && draft) return showOrphan(ctx, draft);
    if (!post) throw new HttpError(404, "There is no such post.");
    if (!draft) return showEditor(ctx, { post, base: post });
    if (versionOf(draft.base) !== versionOf(post)) return showMerged(ctx, draft, post);
    showEditor(ctx, draft);
  }

  function preview(ctx) {
    let base = null;
    try { base = readBase(ctx.form.get("base"), JSON.parse(ctx.form.get("base")).slug); } catch { /* a new post has none */ }
    const submitted = readPostForm(ctx.form, base ?? EMPTY_POST, { today: today() });
    const { posts, data } = known();
    const uploads = submitted.uploads.cover && photos.has(submitted.uploads.cover, "blog") ? submitted.uploads : {};
    show(ctx, "Preview", "/admin/posts", previewPage({
      post: submitted.post, uploads, posts, products: data.products, problems: postProblems(submitted, { posts, data, photos, isNew: !base, wasPublic: Boolean(base) && wasPublic(base.slug) }),
    }));
  }

  const actions = {
    publish(ctx, post, version) {
      if (post.status === "published") return back(ctx, `/admin/posts/${post.slug}`, "This post is already published.");
      const wanted = { ...post, status: "published", published: post.published || today() };
      const problems = problemsIn({ post: wanted }, false);
      if (problems.length) return showEditor(ctx, { post: wanted, base: post }, { problems });
      publish(ctx, `Publish post: ${nameOf(post)}`, (repo) => setStatus(repo, post.slug, "published", { today: today(), version }), rememberPublic(post.slug));
    },
    unpublish(ctx, post, version) {
      if (post.status !== "published") return back(ctx, `/admin/posts/${post.slug}`, "This post is not published.");
      publish(ctx, `Unpublish post: ${nameOf(post)}`, (repo) => setStatus(repo, post.slug, "draft", { version }), { explain: linksTo(post.slug, "Not unpublished"), ...rememberPublic(post.slug) });
    },
    delete(ctx, post, version) {
      if (ctx.form.get("sure") !== "yes") throw new HttpError(400, "Tick the box to confirm the deletion.");
      publish(ctx, `Delete post: ${nameOf(post)}`, (repo) => deletePost(repo, post.slug, { version }), {
        explain: linksTo(post.slug, "Not deleted"), done: () => setSetting(db, `post-public:${post.slug}`, null),
      });
    },
  };
  function act(ctx, slug, name) {
    const post = postOf(slug);
    const version = versionOf(post);
    // The buttons are for the version that was on the page.
    if (ctx.form.get("version") !== version) return back(ctx, `/admin/posts/${slug}`, "Someone else changed this post after you opened it, so nothing was done. This is the current version.");
    actions[name](ctx, post, version);
  }

  const fixed = {
    "GET /admin/posts": (ctx) => show(ctx, "Posts", "/admin/posts", postsPage({ posts: readPosts(repoDir) })),
    "GET /admin/posts/new": (ctx) => showEditor(ctx, draftOf(ctx, true) ?? { post: EMPTY_POST }, { isNew: true }),
    "POST /admin/posts/new": addPost,
    "POST /admin/posts/preview": preview,
  };
  /** The handler for a request, or null. */
  return function find(method, path) {
    if (fixed[`${method} ${path}`]) return fixed[`${method} ${path}`];
    const [, slug, action] = /^\/admin\/posts\/([a-z0-9-]{1,100})(?:\/(publish|unpublish|delete))?$/.exec(path) ?? [];
    if (!slug || !["GET", "POST"].includes(method) || (action && method !== "POST")) return null;
    return action ? (ctx) => act(ctx, slug, action) : (ctx) => postRoute(ctx, slug);
  };
}
