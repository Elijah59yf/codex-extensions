# Codex Extension Specification

This document defines the contract every Codex source extension must satisfy.
An extension is a single JavaScript file that scrapes one novel website and
exposes a uniform interface so that all Codex clients (Android, Desktop,
Server) can browse and read from it.

- **Version:** 1.0.0
- **Status:** Stable

---

## 1. File format

An extension is one ES module that `export default`s a single object. The file
must be **pure JavaScript**:

- No `require()`, no `import` of npm packages, no Node.js built-ins
  (`fs`, `path`, `crypto`, `http`, …).
- It may `import` from the Codex Extension SDK (`lib/codex-extension-sdk.js`),
  which is itself pure JS, or inline the helpers it needs.
- It must run unchanged in **Node's ESM loader / `vm`** and in a
  **QuickJS / JavaScriptCore** runtime (the Flutter mobile and desktop
  clients).

### Sandbox environment

The runtime exposes only these globals. Assume nothing else exists:

| Global             | Notes                                            |
| ------------------ | ------------------------------------------------ |
| `fetch`            | WHATWG fetch. Your only way to make requests.    |
| `URL`              | URL parsing / building.                          |
| `URLSearchParams`  | Query-string and form-body building.             |
| `btoa` / `atob`    | Base64 encode / decode.                          |
| `console`          | `console.log` / `console.error` for debugging.   |
| `setTimeout`       | For delays / simple rate limiting.               |

There is **no** `document`, `DOMParser`, `window` (beyond what a page embeds in
its own HTML), `localStorage`, `process`, `Buffer`, or module loader. All HTML
parsing is done with string / regex operations — see the SDK.

---

## 2. The extension object

```ts
interface Extension {
  /** Lowercase, unique, URL-safe registry id. Matches index.json. */
  id: string;
  /** Human-readable display name. */
  name: string;
  /** BCP-47 language code of the site's content, e.g. "en", "es", "zh". */
  lang: string;
  /** Site origin, no trailing slash, e.g. "https://www.royalroad.com". */
  baseUrl: string;
  /** Semantic version of this extension. */
  version: string;
  /** Whether the source primarily hosts adult content. */
  nsfw: boolean;

  search(query: string, page?: number): Promise<Listing>;
  getPopular(page?: number): Promise<Listing>;
  getLatest(page?: number): Promise<Listing>;
  getNovelInfo(novelUrl: string): Promise<Novel>;
  getChapterContent(chapterUrl: string): Promise<Chapter>;
}
```

All five methods are **required** and **async** (return a `Promise`). Do not
use async generators.

---

## 3. Return shapes

### 3.1 `Listing` — returned by `search`, `getPopular`, `getLatest`

```ts
interface Listing {
  results: NovelCard[];
  /** True if a subsequent page (page + 1) would return more results. */
  hasMore: boolean;
}

interface NovelCard {
  title: string;        // required, non-empty
  cover: string;        // absolute image URL ("" allowed if none)
  url: string;          // absolute URL to the novel's detail page
  description?: string; // short blurb, optional
}
```

- `page` is 1-based. If a site has no pagination for an endpoint, accept the
  argument, serve page 1, and return `hasMore: false` for any `page > 1`.
- All URLs in `cover` and `url` **must be absolute** (`https://…`). Resolve
  relative links against `baseUrl` (`absoluteUrl` in the SDK).

### 3.2 `Novel` — returned by `getNovelInfo(novelUrl)`

```ts
interface Novel {
  title: string;
  cover: string;
  description: string;
  author: string;        // "Unknown" if not listed
  status: NovelStatus;
  genres: string[];
  chapters: ChapterRef[];
}

type NovelStatus = "ongoing" | "completed" | "hiatus" | "unknown";

interface ChapterRef {
  title: string;
  url: string;            // absolute URL to the chapter
  date?: string;          // ISO-8601 date string, optional
  chapterNumber?: number; // optional, 1-based ordering hint
}
```

- `status` **must** be one of the four enum values. Map the site's own labels
  (e.g. "Dropped", "Stub", "On Going") onto these.
- `chapters` should be ordered **first chapter first**. Reverse the site order
  if it lists newest-first.
- `date`, when provided, must be a valid ISO-8601 string. Use
  `parseRelativeDate` for "2 days ago"-style timestamps.

### 3.3 `Chapter` — returned by `getChapterContent(chapterUrl)`

```ts
interface Chapter {
  content: string; // HTML string
}
```

- `content` is an **HTML fragment**, not plain text. The Codex server
  sanitizes it (removing scripts, event handlers, tracking pixels) before it
  reaches the reader, so you do not need to fully clean it — but you **should**
  strip obvious junk you control, such as `<script>` and anti-scraping
  `<style>` blocks, and return only the chapter body container.

---

## 4. Registry descriptor (`index.json`)

`index.json` is an array of descriptors, one per extension. The descriptor is
metadata used for browsing and installing — it does not replace the values the
extension itself exports, but the overlapping fields (`id`, `name`, `lang`,
`version`, `nsfw`, `baseUrl`) **must match**.

```ts
interface Descriptor {
  id: string;            // lowercase, unique, matches extension.id
  name: string;
  lang: string;
  version: string;       // matches extension.version
  nsfw: boolean;
  baseUrl: string;
  description: string;   // one-line summary for the catalogue
  file: string;          // path relative to repo root, e.g. "extensions/foo.js"
  author: string;
  tags: string[];        // free-form discovery tags
  requiresLogin: boolean; // true if reading needs an authenticated session
  hasCloudflare: boolean; // true if the site is behind Cloudflare / a WAF
}
```

### Field requirements

- **`id`** — `^[a-z0-9-]+$`, globally unique across the registry. This is the
  stable key; never rename it once published.
- **`lang`** — BCP-47 (`en`, `es`, `pt-br`, `zh`, …). Drives language filters.
- **`nsfw`** — set `true` if the site is primarily adult content. Clients hide
  NSFW sources by default.
- **`requiresLogin`** — `true` only if a logged-out user cannot read chapters.
- **`hasCloudflare`** — `true` if the origin sits behind Cloudflare or another
  challenge-based WAF. Clients use this to route requests through a webview
  that can solve the challenge; a plain `fetch` from a server IP will otherwise
  get a `403`. Set this honestly — it is the difference between the source
  working and silently failing on a client.

---

## 5. Versioning

Extensions use [semantic versioning](https://semver.org):

- **patch** (`1.0.0 → 1.0.1`) — selector fixes, resilience tweaks; no shape
  change.
- **minor** (`1.0.0 → 1.1.0`) — new optional fields populated, new endpoints
  supported; backward compatible.
- **major** (`1.0.0 → 2.0.0`) — behavioural changes a client could notice
  (e.g. URL scheme for chapters changes).

Bump the version in **both** the extension file and its `index.json`
descriptor in the same change. Clients compare versions to offer updates.

---

## 6. Behavioural rules

1. **Be resilient.** Sites change markup. Prefer multiple fallbacks (meta tags,
   embedded JSON, then DOM selectors) over a single brittle regex. Never throw
   on a missing optional field — return `""`, `"Unknown"`, or omit it.
2. **Absolute URLs only** in every returned `url` / `cover`.
3. **Respect the site.** Send a real `User-Agent`, obey `robots.txt`, and don't
   hammer endpoints — one request per call, optional `setTimeout` backoff.
4. **No credentials in code.** Never hardcode API keys, cookies, or accounts.
5. **Deterministic shapes.** Always return the documented object, even when a
   page is empty (`{ results: [], hasMore: false }`).

See [`CREATING_EXTENSIONS.md`](./CREATING_EXTENSIONS.md) for a step-by-step
build guide and [`TESTING_EXTENSIONS.md`](./TESTING_EXTENSIONS.md) for how to
validate against these rules.
