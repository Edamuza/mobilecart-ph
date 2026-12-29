/** A page at `path` (such as "about/") with everything check_site.py asks for. */
export const pageHtml = (path, body = "", title = `Page /${path}`) => `<!DOCTYPE html>
<html lang="en-PH"><head><title>${title}</title><meta name="description" content="About ${title}"><link rel="canonical" href="https://mobilecart.ph/${path}">
<script type="application/ld+json">{"@graph": []}</script></head><body><h1>${title}</h1>${body}</body></html>
`;
