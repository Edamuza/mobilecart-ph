/* Reads and changes the blog posts in content/posts/ and their pictures. The
   pages are Astro's job. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HttpError } from "./http.js";
import { KINDS } from "./photos.js";
import { formatPost, parsePost, PostError, POSTS_DIR, readPosts } from "./post-file.js";
import { coverPath, finalPost, imageFolder } from "./post-form.js";
import { versionOf } from "./products.js";

const fileOf = (repoDir, slug) => path.join(repoDir, POSTS_DIR, `${slug}.md`);
const folderOf = (repoDir, slug) => path.join(repoDir, KINDS.blog.folder, slug);
/** "/assets/images/…" -> its file in the repository. */
const pictureFile = (repoDir, address) => path.join(repoDir, "public", address);

/** One post with `photo`, a fingerprint of its cover photo, or null when there is no such post. */
export function readPost(repoDir, slug) {
  let text;
  try { text = readFileSync(fileOf(repoDir, slug), "utf8"); } catch { return null; }
  let post;
  try { post = parsePost(slug, text); } catch (error) {
    if (!(error instanceof PostError)) throw error;
    throw new HttpError(422, `The file of this post cannot be read. Ask your developer to correct ${POSTS_DIR}/${slug}.md, ${error.message}.`);
  }
  let photo = null;
  if (post.cover?.image.startsWith(imageFolder(slug)) && !post.cover.image.includes("..")) {
    try { photo = createHash("sha256").update(readFileSync(pictureFile(repoDir, post.cover.image))).digest("hex").slice(0, 16); } catch { /* the photo is not there */ }
  }
  return { ...post, photo };
}

/** The post as it is on main now, for a change made from `version` of it. */
function latest(repoDir, slug, version) {
  const post = readPost(repoDir, slug);
  if (!post) throw new HttpError(409, "Someone else deleted this post or changed its address after you opened it, so nothing was saved. Open your changes again to keep them.");
  if (versionOf(post) !== version) throw new HttpError(409, "Someone else changed this post after you opened it, so nothing was saved. Open it again to see their changes.");
  return post;
}

/** Writes a post only when reading it back gives the same post, so that no text can make a file that nobody can open again. */
export function writePost(repoDir, { photo, ...post }) {
  const text = formatPost(post);
  let readable = false;
  try { readable = isDeepStrictEqual(parsePost(post.slug, text), post); } catch (error) { if (!(error instanceof PostError)) throw error; }
  if (!readable) throw new HttpError(422, `Nothing was saved: “${post.title || post.slug}” has a character that cannot be stored. Type its short texts again instead of pasting them, or ask your developer.`);
  mkdirSync(path.join(repoDir, POSTS_DIR), { recursive: true });
  writeFileSync(fileOf(repoDir, post.slug), text);
}

/** Changes a list in every post that has one of these in it. */
function changeRelated(repoDir, field, change) {
  for (const post of readPosts(repoDir)) {
    if (post.error) continue;
    const wanted = change(post[field]);
    if (!isDeepStrictEqual(wanted, post[field])) writePost(repoDir, { ...post, [field]: wanted });
  }
}
/** Takes a deleted product out of the related products of every post. */
export const releaseProduct = (repoDir, slug) => changeRelated(repoDir, "related_products", (list) => list.filter((item) => item !== slug));

const isFree = (repoDir, slug) => !existsSync(fileOf(repoDir, slug));
const TAKEN = "Another post already uses that address. Choose a different one.";

function removePictures(repoDir, slug) {
  const folder = folderOf(repoDir, slug);
  if (!existsSync(folder)) return;
  // Only what the admin may change; anything else was put there by a developer.
  for (const name of readdirSync(folder, { recursive: true })) if (name.endsWith(".webp")) rmSync(path.join(folder, name));
}

export function createPost(repoDir, submitted, { photos }) {
  const post = finalPost(submitted);
  if (!isFree(repoDir, post.slug)) throw new HttpError(409, TAKEN);
  if (submitted.uploads.cover) photos.place(submitted.uploads.cover, "blog", repoDir, `${post.slug}/cover`);
  writePost(repoDir, post);
}

export function editPost(repoDir, slug, submitted, { photos, version }) {
  const before = latest(repoDir, slug, version);
  const after = finalPost(submitted);
  const { cover: upload } = submitted.uploads;
  if (!upload && isDeepStrictEqual(after, before)) return;

  if (after.slug !== slug) {
    if (before.status === "published") throw new HttpError(409, "The address of a published post cannot change.");
    if (!isFree(repoDir, after.slug)) throw new HttpError(409, TAKEN);
    if (existsSync(folderOf(repoDir, slug))) {
      rmSync(folderOf(repoDir, after.slug), { recursive: true, force: true }); // left over: no post uses it
      renameSync(folderOf(repoDir, slug), folderOf(repoDir, after.slug));
    }
    rmSync(fileOf(repoDir, slug));
    changeRelated(repoDir, "related_posts", (list) => list.map((item) => (item === slug ? after.slug : item)));
  }
  if (upload) {
    after.cover.image = coverPath(after.slug);
    photos.place(upload, "blog", repoDir, `${after.slug}/cover`);
  }
  const old = finalPost({ post: before, slug: after.slug }).cover?.image;
  if (old && old !== after.cover?.image && !after.body.includes(old) && /^\/assets\/images\/blog\/(?:[\w-]+\/)+[\w-]+\.webp$/.test(old)) rmSync(pictureFile(repoDir, old), { force: true });
  writePost(repoDir, after);
}

/** Puts a post on the site or takes it off. */
export function setStatus(repoDir, slug, status, { today, version }) {
  const post = latest(repoDir, slug, version);
  writePost(repoDir, { ...post, status, published: post.published || (status === "published" ? today : "") });
}

export function deletePost(repoDir, slug, { version }) {
  latest(repoDir, slug, version);
  rmSync(fileOf(repoDir, slug));
  removePictures(repoDir, slug);
  changeRelated(repoDir, "related_posts", (list) => list.filter((item) => item !== slug));
}
