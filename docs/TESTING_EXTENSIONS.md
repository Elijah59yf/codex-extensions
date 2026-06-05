# Testing Codex Extensions

Extensions scrape live websites, so the test runner makes **real HTTP
requests** and validates that each provider function returns the shape defined
in [`EXTENSION_SPEC.md`](./EXTENSION_SPEC.md). There are no mocks — if the test
passes, the selectors actually work against the live site.

---

## 1. Running tests locally

Requires **Node 18+** (for global `fetch`). No `npm install` is needed — the
project has zero dependencies.

```bash
# Run every suite plus the index.json validation.
npm test

# Run one provider.
npm run test:royalroad
npm run test:scribblehub
npm run test:freewebnovel

# Or call the runner directly.
node test/runner.js royalroad

# Only lint index.json (no network).
node test/runner.js --validate-index
```

### What you'll see

```
▶ Royal Road
  PASS search("fantasy", 1) (3510ms)
  PASS getPopular(1) (771ms)
  PASS getLatest(1) (558ms)
  PASS getNovelInfo(known) (812ms)
  PASS getChapterContent(known) (722ms)

── Summary ──
  6 passed, 0 failed, 0 skipped, 11 total
```

The runner exits with code `1` if anything **fails** (skips do not fail the
run).

---

## 2. What each result means

| Result | Meaning                                                                 |
| ------ | ----------------------------------------------------------------------- |
| `PASS` | The function returned, and every field matched the spec.                |
| `FAIL` | A field was missing/wrong, or the function threw a non-network error.   |
| `SKIP` | The site blocked the request (Cloudflare/WAF `403`, rate-limit `429`).  |

A `SKIP` is **not** a code defect — it means the site is behind anti-bot
protection that a datacenter IP can't clear. Scribble Hub is the bundled
example: it returns `403` to server requests and is marked
`"hasCloudflare": true`, so the runner reports `SKIP` instead of `FAIL`. On a
real Codex client the request is routed through a webview that solves the
challenge, and the same selectors run normally.

---

## 3. What the validators check

Defined in [`test/runner.js`](../test/runner.js):

- **`validateListing`** — `results` is a non-empty array; `hasMore` is a
  boolean; the first card has a non-empty `title`, an absolute `url`, an
  optional string `description`, and (if present) an absolute `cover`.
- **`validateNovel`** — `title` and `author` are non-empty; `status` is one of
  `ongoing|completed|hiatus|unknown`; `genres` is an array; `chapters` is a
  non-empty array whose first entry has a `title` and an absolute `url`.
- **`validateChapter`** — `content` is a string longer than 50 characters.

`--validate-index` additionally checks that every `index.json` descriptor has
the required fields, a lowercase unique `id`, that the referenced file imports,
exports a matching `id`, and implements all five functions.

---

## 4. Testing while you develop

The fastest loop is a one-off inline script that calls your functions and
prints what comes back, so you can eyeball the parsed values:

```bash
node --input-type=module -e '
  import ext from "./extensions/freewebnovel.js";
  const info = await ext.getNovelInfo(
    "https://freewebnovel.com/novel/lord-of-the-frozen-winter-starting-with-daily-intelligence-reports"
  );
  console.log("title  :", info.title);
  console.log("author :", info.author);
  console.log("status :", info.status);
  console.log("genres :", info.genres.join(", "));
  console.log("chapters:", info.chapters.length);
  console.log("first  :", JSON.stringify(info.chapters[0]));
'
```

Iterate on the selectors until every field looks right, then formalise it as a
case in your `test/<id>.test.js`.

---

## 5. Testing in the Codex server sandbox

The CLI test runner uses Node's `fetch`, but the production runtime is a
restricted sandbox (QuickJS / JavaScriptCore on mobile, a `vm` context on the
server). To catch issues that only show up there:

- **Only use the sandbox globals.** `fetch`, `URL`, `URLSearchParams`, `btoa`,
  `atob`, `console`, `setTimeout`. If you accidentally rely on a Node built-in,
  it'll pass `npm test` but fail in the client.
- **No Node-only fetch options.** Don't pass `agent`, `compress`, or other
  node-fetch extensions; stick to standard `RequestInit`.
- **Validate index loading.** `node test/runner.js --validate-index` imports
  every extension exactly as the server does and confirms the exports.

To dry-run a single extension the way the server loads it:

```bash
node --input-type=module -e '
  const ext = (await import("./extensions/royalroad.js")).default;
  console.log(ext.id, ext.version, Object.keys(ext));
'
```

---

## 6. Common issues and fixes

| Symptom                                              | Cause / Fix                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `403 Forbidden` / `SKIP`                             | Site is behind Cloudflare. Set `"hasCloudflare": true`; it'll work on-device via webview.   |
| `cover` is a placeholder like `.../nocover.png`      | You matched `src` inside an `onerror="this.src='...'"` handler. Use the SDK's `getAttr`, which only matches attributes preceded by whitespace, or read `data-src`. |
| `results` empty but the page clearly has novels      | The card class changed, or `className` matched a partial token. `selectBlocks` matches whole class tokens — check the exact class string in the HTML. |
| `author` is `"Unknown"`                              | Byline markup has tags between "by" and the link. Match the author anchor directly (e.g. the first `/profile/` or `/author/` link), or read an `og:novel:author` meta tag. |
| Chapters in reverse order                            | Site lists newest-first. `reverse()` the list before returning.                             |
| `getChapterContent` includes ads/scripts            | Return only the body container and strip `<script>` / anti-theft `<style>` blocks. The server sanitizes the rest. |
| `date` is `null`                                     | The timestamp was relative ("2 days ago") or an odd format — pass it through `parseRelativeDate`. |
| Works in `npm test`, fails on a client              | You used a Node API. Re-read §5 and remove it.                                              |

If a previously-passing suite starts failing, the site likely changed its
markup. Update the selectors, bump the extension's **patch** version in both
the file and `index.json`, and open a PR.
