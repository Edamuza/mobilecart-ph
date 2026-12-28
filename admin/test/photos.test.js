import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { cwebp, createPhotos, MAX_PHOTO, pictureSize } from "../src/photos.js";
import { fakeEncode, startApp, webp } from "./helpers.js";

const png = (width, height) => {
  const bytes = Buffer.alloc(33);
  bytes.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};
/** A real picture: a red square on a clear background. */
function transparentPng(size) {
  const chunk = (type, body) => {
    const data = Buffer.concat([Buffer.from(type), body]);
    const out = Buffer.alloc(data.length + 8);
    out.writeUInt32BE(body.length);
    data.copy(out, 4);
    out.writeUInt32BE(crc32(data), data.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 300; y < size - 300; y++) for (let x = 300; x < size - 300; x++) pixels.set([200, 30, 60, 255], y * (size * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}
const jpeg = (width, height) => Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 4, 0xff, 0xc0, 0xff, 0xff, 0xc2, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3]);
const folder = (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mc-photos-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const send = (user, request, kind, body, headers = {}) => request(`/admin/uploads?kind=${kind}`, { method: "POST", headers: { cookie: user.cookie, "x-csrf-token": user.csrf, ...headers }, body });

test("reads the size from the bytes of each format, and nothing else", () => {
  assert.deepEqual(pictureSize(png(1360, 1360)), { width: 1360, height: 1360 });
  assert.deepEqual(pictureSize(jpeg(1200, 900)), { width: 1200, height: 900 });
  assert.deepEqual(pictureSize(webp(700, 684)), { width: 700, height: 684 });
  for (const other of ["", "GIF89a..........................", "<svg xmlns='http://www.w3.org/2000/svg'/>", "\xff\xd8\xff", "RIFF....WAVEfmt ................"]) assert.equal(pictureSize(Buffer.from(other, "latin1")), null, other);
});

test("prepares both sizes and forgets photos nobody saved", async (t) => {
  const dir = path.join(folder(t), "uploads");
  const asked = [];
  const photos = createPhotos({ dir, encode: (input, output, size) => { asked.push(size); return fakeEncode(input, output, size); } });
  const id = await photos.add("product", png(2000, 2000));
  const box = await photos.add("box", jpeg(1120, 1352));
  assert.deepEqual(asked, [[1360, 1360], [680, 680], [1120, 1352], [560, 676]]);
  assert.deepEqual(readdirSync(path.join(dir, id)).sort(), ["large.webp", "small.webp"]);
  assert.deepEqual([photos.has(id, "product"), photos.has(id, "box"), photos.has(box, "box"), photos.has("../../etc", "product")], [true, false, true, false]);
  const old = new Date(Date.now() - 8 * 86_400_000);
  utimesSync(path.join(dir, id), old, old);
  await photos.add("product", png(1360, 1360));
  assert.deepEqual([photos.has(id, "product"), photos.has(box, "box")], [false, true]);
});

test("refuses what is not a usable photo and leaves nothing behind", async (t) => {
  const dir = folder(t);
  const photos = createPhotos({ dir, encode: fakeEncode });
  for (const [kind, bytes, why] of [
    ["product", Buffer.from("<svg/>"), /JPEG, PNG or WebP/], ["product", png(1360, 1000), /shape/], ["box", png(1360, 1360), /shape/],
    ["product", png(300, 300), /too small/], ["product", png(30000, 30000), /too many pixels/], ["__proto__", png(1360, 1360), /Unknown/],
  ]) await assert.rejects(photos.add(kind, bytes), why);
  const broken = createPhotos({ dir, encode: async () => { throw new Error("no"); } });
  await assert.rejects(broken.add("product", png(1360, 1360)));
  assert.deepEqual(readdirSync(dir), []);
});

test("upload needs a session, the CSRF token and at most 15 MB", async (t) => {
  const { base, request, signedIn } = await startApp(t);
  const user = signedIn();
  assert.equal((await request("/admin/uploads?kind=product", { method: "POST", body: png(1360, 1360) })).status, 401);
  assert.equal((await send(user, request, "product", png(1360, 1360), { "x-csrf-token": "wrong" })).status, 403);
  assert.equal((await send(user, request, "product", png(1360, 1360), { origin: "https://evil.example" })).status, 403);
  // Refused on its announced size, before the photo itself is sent.
  const tooBig = await new Promise((resolve, reject) => {
    const req = http.request(`${base}/admin/uploads?kind=product`, { method: "POST", headers: { cookie: user.cookie, "x-csrf-token": user.csrf, "content-length": MAX_PHOTO + 1 } }, (res) => { resolve(res.statusCode); req.destroy(); });
    req.on("error", reject).flushHeaders();
  });
  assert.equal(tooBig, 413);
  const bad = await send(user, request, "product", Buffer.from("not a photo"));
  assert.deepEqual([bad.status, await bad.json()], [400, { error: "Use a JPEG, PNG or WebP photo." }]);

  const good = await send(user, request, "product", png(1360, 1360));
  assert.equal(good.status, 201);
  const { id } = await good.json();
  const preview = await user.get(`/admin/uploads/${id}.webp`);
  assert.deepEqual([preview.status, preview.headers.get("content-type"), pictureSize(Buffer.from(await preview.arrayBuffer())).width], [200, "image/webp", 680]);
  assert.equal((await request(`/admin/uploads/${id}.webp`)).headers.get("location"), "/admin/login");
  assert.equal((await user.get("/admin/photos/product/iphone-18-pro.webp")).status, 200);
  for (const url of ["/admin/photos/product/none.webp", "/admin/photos/box/..%2fx.webp", "/admin/uploads/product-1.webp"]) assert.equal((await user.get(url)).status, 404, url);
});

test("says so when cwebp is not installed", async (t) => {
  const PATH = process.env.PATH;
  t.after(() => { process.env.PATH = PATH; });
  const { request, signedIn } = await startApp(t, { encode: cwebp });
  process.env.PATH = "/nowhere";
  const res = await send(signedIn(), request, "product", png(1360, 1360));
  process.env.PATH = PATH;
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /missing cwebp.*webp package/);
});

let hasCwebp = true;
try { execFileSync("cwebp", ["-version"], { stdio: "ignore" }); } catch { hasCwebp = false; }

test("the real cwebp keeps transparency", { skip: !hasCwebp && "cwebp is not installed" }, async (t) => {
  const dir = folder(t);
  const photos = createPhotos({ dir });
  const source = transparentPng(1360);
  const id = await photos.add("product", source);
  const small = readFileSync(path.join(dir, id, "small.webp"));
  assert.deepEqual(pictureSize(small), { width: 680, height: 680 });
  assert.ok(small.toString("latin1", 12, 16) === "VP8X" && small[20] & 0x10, "has an alpha channel");
  await assert.rejects(photos.add("product", source.subarray(0, 400)), /could not be read/);
});
