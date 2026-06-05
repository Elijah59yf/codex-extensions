# Creating a Codex Extension

This guide walks through building a new source extension from scratch, using
the three bundled providers — [`royalroad.js`](../extensions/royalroad.js),
[`scribblehub.js`](../extensions/scribblehub.js), and
[`freewebnovel.js`](../extensions/freewebnovel.js) — as worked examples.

Read [`EXTENSION_SPEC.md`](./EXTENSION_SPEC.md) first for the exact contract.

---

## 1. Pick a source and a slug

Choose a public novel site. Decide on an `id`: lowercase, `^[a-z0-9-]+$`,
unique in `index.json`. The id is permanent — it keys a user's library — so
pick it carefully (`royalroad`, not `rr` or `RoyalRoad`).

Naming conventions:

| Field        | Convention                                        | Example              |
| ------------ | ------------------------------------------------- | -------------------- |
| `id`         | lowercase, hyphenated, no spaces                  | `scribblehub`        |
| `name`       | the site's own branding                           | `Scribble Hub`       |
| file         | `extensions/<id>.js`                              | `extensions/scribblehub.js` |
| test file    | `test/<id>.test.js`                              | `test/scribblehub.test.js`  |

---

## 2. Inspect the site's HTML

You are scraping, so the first job is reverse-engineering the markup. Work from
the terminal — it is faster than DevTools for finding the exact bytes you'll
match.

```bash
# Dump a listing page and look at the card markup.
node --input-type=module -e '
  const r = await fetch("https://example.com/popular/1/", {
    headers: { "User-Agent": "Mozilla/5.0 ... Chrome/124 Safari/537.36" }
  });
  const html = await r.text();
  console.log("status", r.status, "len", html.length);
  // Print the first card so you can see its structure.
  console.log(html.match(/<div class="li-row">[\s\S]{0,600}/)?.[0]);
'
```

Things to find for each endpoint:

- **Listing pages** — the repeating "card" element and, inside it, the title
  link (`<a href>`), cover (`<img src>`), and optional blurb.
- **Novel page** — title, cover, author, status, genres, and how the chapter
  list is delivered (inline `<ul>`, a `<table>`, an embedded JSON blob, or an
  AJAX call).
- **Chapter page** — the single container element that holds the body text.

> **Tip:** Many sites embed clean metadata in `<meta property="og:...">` tags
> or a `window.__DATA__ = {...}` blob. These are far more stable than visual
> DOM selectors — prefer them. FreeWebNovel, for example, exposes
> `og:novel:author`, `og:novel:genre`, and `og:novel:status`.

---

## 3. Scaffold the extension

Start from this skeleton and import what you need from the SDK:

```js
import {
  fetchHtml, fetchJson, postForm,
  buildUrl, absoluteUrl,
  cleanText, cleanMultiline, extractNumber, parseRelativeDate,
  getAttr, selectBlocks, selectFirst, matchAll,
} from "../lib/codex-extension-sdk.js";

const BASE_URL = "https://example.com";

export default {
  id: "example",
  name: "Example",
  lang: "en",
  baseUrl: BASE_URL,
  version: "1.0.0",
  nsfw: false,

  async search(query, page = 1) { /* ... */ },
  async getPopular(page = 1)    { /* ... */ },
  async getLatest(page = 1)     { /* ... */ },
  async getNovelInfo(novelUrl)  { /* ... */ },
  async getChapterContent(url)  { /* ... */ },
};
```

---

## 4. Using the SDK helpers

The SDK ([`lib/codex-extension-sdk.js`](../lib/codex-extension-sdk.js)) is a
dependency-free, regex-based toolkit. Key helpers:

### Networking

```js
const { html } = await fetchHtml(url);        // GET + sane browser headers
const data     = await fetchJson(url);         // GET + JSON.parse
const fragment = await postForm(url, {         // POST x-www-form-urlencoded
  action: "wi_getchapters", pageid: id,
});
```

### Selecting elements (the regex "DOM")

There is no real DOM, so selection is depth-aware block extraction:

```js
// Every <div class="li-row">...</div>, nested divs handled correctly.
const cards = selectBlocks(html, "div", { className: "li-row" });

// First <ul id="idData">...</ul>, or null.
const list = selectFirst(html, "ul", { id: "idData" });

// Read an attribute off an element's opening tag.
const href = getAttr('<a href="/x" class="con">', "href"); // "/x"
```

`selectBlocks` / `selectFirst` accept `{ className, id, limit }`. `className`
matches a whole class token (so `"li"` won't match `"li-row"`).

You can also wrap html in the chainable `Dom` helper:

```js
const { dom } = await fetchHtml(url);
const card = dom.select("div", { className: "li-row" });
card.select("h3", { className: "tit" }).text();          // decoded text
card.select("a").absAttr("href");                         // absolute URL
```

### Text & values

```js
cleanText("  Hi&nbsp;&amp; bye ");  // "Hi & bye"  (decode + collapse ws)
cleanMultiline(htmlFragment);        // keep paragraph breaks
extractNumber("Chapter 42: ...");    // 42
parseRelativeDate("2 days ago");     // ISO string
absoluteUrl(BASE_URL, "/x/y");       // "https://example.com/x/y"
buildUrl(BASE_URL, "/search", { q: "a b", page: 2 });
```

---

## 5. Common scraping patterns

### Listing → `{ results, hasMore }`

```js
function parseListing(html) {
  const results = selectBlocks(html, "div", { className: "li-row" }).map((row) => {
    const a = (row.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/i) || [])[0] || "";
    const img = (row.match(/<img\b[^>]*>/i) || [])[0] || "";
    return {
      title: getAttr(a, "title") || cleanText(a.replace(/<[^>]+>/g, " ")),
      url: absoluteUrl(BASE_URL, getAttr(a, "href")),
      cover: absoluteUrl(BASE_URL, getAttr(img, "src") || ""),
      description: "",
    };
  }).filter((r) => r.title && r.url);

  const hasMore = /class=["'][^"']*\bnext\b[^"']*["']/i.test(html) && results.length > 0;
  return { results, hasMore };
}
```

### Status normalization

Always map onto the four enum values:

```js
function normalizeStatus(raw) {
  const s = (raw || "").toLowerCase();
  if (s.includes("complet")) return "completed";
  if (s.includes("hiatus"))  return "hiatus";
  if (s.includes("ongoing")) return "ongoing";
  return "unknown";
}
```

### Pagination

`page` is 1-based. Mirror the site's scheme:

- Path-based: `buildUrl(BASE_URL, \`/latest-novel/${page}/\`)`
- Query-based: `buildUrl(BASE_URL, "/", { orderby: "rating", pg: page })`
- No pagination (e.g. a fixed "most popular" list): accept `page`, serve page 1,
  and return `hasMore: false` for `page > 1`.

### AJAX / admin-ajax endpoints

WordPress sites (Scribble Hub) deliver search and chapter lists through
`admin-ajax.php`. Use `postForm`:

```js
const fragment = await postForm(
  "https://example.com/wp-admin/admin-ajax.php",
  { action: "wi_getchapters", pageid: id }
);
// fragment is an HTML fragment of <li> rows — parse it like any listing.
```

When a chapter list is delivered newest-first, `reverse()` it so chapter 1
comes first.

### Embedded JSON / meta tags (preferred when available)

```js
const status = metaContent(html, "og:novel:status"); // robust, layout-proof
const blob = html.match(/window\.chapters\s*=\s*(\[[\s\S]*?\]);/);
const chapters = blob ? JSON.parse(blob[1]) : [];
```

---

## 6. Handling anti-bot protection

If the site is behind Cloudflare or another WAF, a plain `fetch` from a server
returns `403`. You cannot solve the challenge in pure JS — instead set
`"hasCloudflare": true` in your `index.json` descriptor. Codex clients then
route the source's requests through a webview that clears the challenge. Write
your selectors normally; they'll run once the client supplies cleared HTML.

---

## 7. Write a test suite

Create `test/<id>.test.js` mirroring the existing suites. Each case runs a real
request and validates the shape with the shared validators:

```js
import extension from "../extensions/example.js";
import { validateListing, validateNovel, validateChapter } from "./runner.js";

export default {
  name: "Example",
  cases: [
    { name: 'search("x", 1)', async run(v) {
        validateListing(v, await extension.search("x", 1), "search"); } },
    // ...getPopular, getLatest, getNovelInfo, getChapterContent
  ],
};
```

Pick a **stable, known** novel URL for the novel/chapter cases. Run it:

```bash
node test/runner.js example
```

See [`TESTING_EXTENSIONS.md`](./TESTING_EXTENSIONS.md) for details.

---

## 8. Submit to the registry

1. Add your extension to `extensions/<id>.js`.
2. Add your test suite to `test/<id>.test.js` and wire a
   `"test:<id>"` script in `package.json`.
3. Add a descriptor object to `index.json` (keep it alphabetical-ish; match the
   field values to your extension's exports).
4. Run the full suite locally: `npm test`. Fix any failures (Cloudflare-blocked
   sources may legitimately `SKIP`).
5. Open a pull request. Fill in the checklist in
   [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) —
   every box must be ticked.

A maintainer will review selectors, run the suite, and merge. Once merged, the
extension is live for every Codex client that points at this registry's
`index.json`.
