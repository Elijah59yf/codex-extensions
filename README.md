# Codex Extensions

The official extension registry for **Codex**, the open novel reader for
Android, Desktop, and Server. Each extension is a single, dependency-free
JavaScript file that teaches Codex how to browse and read from one novel
website. This repository hosts the registry index (`index.json`), the provider
files, a shared SDK, tests, and documentation.

---

## Available extensions

| Source                                          | id             | Lang | NSFW | Cloudflare | Description                                          |
| ----------------------------------------------- | -------------- | ---- | ---- | ---------- | ---------------------------------------------------- |
| [Royal Road](https://www.royalroad.com)         | `royalroad`    | en   | No   | No         | Western novels and original fiction                  |
| [Scribble Hub](https://www.scribblehub.com)     | `scribblehub`  | en   | No   | Yes        | Community-driven fiction platform                    |
| [FreeWebNovel](https://freewebnovel.com)        | `freewebnovel` | en   | No   | Yes        | Large collection of translated and original webnovels |

---

## Adding this registry to Codex

In the Codex app, open **Settings → Extensions → Repositories → Add** and paste
the raw URL of this repository's `index.json`:

```
https://raw.githubusercontent.com/codex-reader/codex-extensions/main/index.json
```

Codex fetches the index, lists the available sources, and downloads each
provider file on demand. Extensions update automatically when their `version`
is bumped here.

> Provider files are resolved relative to the index, e.g.
> `https://raw.githubusercontent.com/codex-reader/codex-extensions/main/extensions/royalroad.js`.

---

## Repository layout

```
codex-extensions/
├── index.json                    Registry index (array of descriptors)
├── extensions/
│   ├── royalroad.js              Royal Road provider
│   ├── scribblehub.js            Scribble Hub provider
│   └── freewebnovel.js           FreeWebNovel provider
├── lib/
│   └── codex-extension-sdk.js    Shared, dependency-free helper utilities
├── docs/
│   ├── EXTENSION_SPEC.md          The extension contract (read this first)
│   ├── CREATING_EXTENSIONS.md     Step-by-step guide to writing a provider
│   └── TESTING_EXTENSIONS.md      Running and writing tests
├── test/
│   ├── runner.js                  Shape-validating, live-network test runner
│   ├── royalroad.test.js
│   ├── scribblehub.test.js
│   └── freewebnovel.test.js
├── .github/PULL_REQUEST_TEMPLATE.md
├── package.json
└── README.md
```

---

## How it works

Every extension `export default`s an object that implements five async
functions:

```js
search(query, page)        // → { results: NovelCard[], hasMore }
getPopular(page)           // → { results, hasMore }
getLatest(page)            // → { results, hasMore }
getNovelInfo(novelUrl)     // → { title, cover, description, author, status, genres, chapters }
getChapterContent(url)     // → { content }  (HTML, sanitized by the server)
```

Extensions are **pure JavaScript**. The runtime exposes only `fetch`, `URL`,
`URLSearchParams`, `btoa`, `atob`, `console`, and `setTimeout` — no Node APIs,
no DOM, no npm packages — so the same file runs identically on the server
(`vm`) and on mobile/desktop (QuickJS / JavaScriptCore). HTML is parsed with
the regex-based helpers in [`lib/codex-extension-sdk.js`](lib/codex-extension-sdk.js).

See [`docs/EXTENSION_SPEC.md`](docs/EXTENSION_SPEC.md) for the full contract.

---

## Running the tests

Requires **Node 18+** (for global `fetch`). No install step — the project has
zero dependencies.

```bash
npm test                    # all suites + index validation (live HTTP)
npm run test:royalroad      # a single provider
npm run test:scribblehub
npm run test:freewebnovel
node test/runner.js --validate-index   # lint index.json only (no network)
```

Tests hit the live sites and validate return shapes. A `SKIP` means the source
is behind Cloudflare and blocked the datacenter request — it still works on a
real client. See [`docs/TESTING_EXTENSIONS.md`](docs/TESTING_EXTENSIONS.md).

---

## Contributing

1. Read [`docs/CREATING_EXTENSIONS.md`](docs/CREATING_EXTENSIONS.md).
2. Add `extensions/<id>.js`, `test/<id>.test.js`, a `test:<id>` script, and an
   `index.json` descriptor.
3. Run `npm test` and make sure your suite passes (Cloudflare sources may
   `SKIP`).
4. Open a PR and complete the
   [checklist](.github/PULL_REQUEST_TEMPLATE.md) — every box must be ticked.

---

## Legal notice

Codex and these extensions are tools for accessing content that is already
publicly available on the internet. This repository hosts **no novel content**
of any kind — only code that knows how to navigate publicly accessible web
pages, exactly as a browser does.

- All novels, cover images, and related content remain the property of their
  respective authors, translators, and the websites that host them. Copyright
  belongs to those rights holders.
- Extensions are provided for **personal, non-commercial** use. Support the
  authors and the source sites directly wherever possible.
- The maintainers of this repository are not affiliated with, endorsed by, or
  sponsored by any of the listed websites. Site names and logos belong to their
  owners.
- Extensions are expected to respect each site's `robots.txt` and rate limits,
  and to send a genuine `User-Agent`.
- If you are a rights holder and want a source removed from this registry, open
  an issue and it will be taken down promptly.

This project is released under the [MIT License](LICENSE). The license covers
the extension and SDK **code only**, not any third-party content the code may
retrieve.
