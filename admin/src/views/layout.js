import { html } from "../html.js";

export const number = (n) => Number(n).toLocaleString("en-PH");
export const plural = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
export const day = (iso, options = { day: "numeric", month: "short" }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
export const when = (seconds) =>
  new Date(seconds * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Manila" });

const NAV = [
  ["/admin/", "Overview"],
  ["/admin/reviews", "Reviews"],
  ["/admin/products", "Products"],
  ["/admin/posts", "Posts"],
  ["/admin/saves", "Saves"],
];

const head = (title) => html`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="color-scheme" content="light dark">
  <title>${title} · MobileCart admin</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="/admin/assets/admin.css">
  <script src="/admin/assets/admin.js" defer></script>
</head>`;

export const csrf = (session) => html`<input type="hidden" name="_csrf" value="${session.csrf}">`;

export function page({ title, session, current, flash, development, body }) {
  return html`${head(title)}
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="top">
    <div class="top__in">
      <a class="brand" href="/admin/"><b>MobileCart</b> admin</a>
      <nav aria-label="Admin">
        ${NAV.map(([href, label]) => html`<a href="${href}"${current === href ? html` aria-current="page"` : ""}>${label}</a>`)}
      </nav>
      <form class="who" method="post" action="/admin/logout">${csrf(session)}
        <span title="${session.email}">${session.email}</span>
        <button class="link">Sign out</button>
      </form>
    </div>
  </header>
  ${development && html`<p class="devbar">Development mode: test sign-in is on and saves go to a scratch copy.</p>`}
  <main id="main">
    ${flash && html`<p class="notice" role="status">${flash}</p>`}
    ${body}
  </main>
</body>
</html>`;
}

export const plainPage = ({ title, body }) => html`${head(title)}
<body class="plain">
  <main id="main" class="gate">${body}</main>
</body>
</html>`;

export const loginPage = ({ devLogin }) => plainPage({
  title: "Sign in",
  body: html`<h1>MobileCart admin</h1>
    <p>Sign in with a Google account that has been given access.</p>
    <form method="post" action="/admin/auth/google"><button class="btn">Sign in with Google</button></form>
    ${devLogin && html`<form method="post" action="/admin/auth/dev"><button class="btn btn--quiet">Test sign-in (development only)</button></form>`}`,
});

export const errorPage = ({ status, message, signedIn }) => plainPage({
  title: status === 404 ? "Page not found" : "That did not work",
  body: html`<h1>${status === 404 ? "Page not found" : "That did not work"}</h1>
    <p>${message}</p>
    <p><a class="btn" href="${signedIn ? "/admin/" : "/admin/login"}">${signedIn ? "Go to the overview" : "Go to sign in"}</a></p>`,
});
