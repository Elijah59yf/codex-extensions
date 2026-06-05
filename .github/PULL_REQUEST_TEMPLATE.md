# Extension Pull Request

<!--
Thanks for contributing to the Codex extension registry!
Fill in the summary, then tick every box. PRs with unchecked boxes will not be
merged. See docs/CREATING_EXTENSIONS.md for the full guide.
-->

## Summary

- **Extension id:** `<your-id>`
- **Site:** <https://example.com>
- **New extension** / **Update to existing extension** (delete one)
- **What changed:**

## Checklist

- [ ] `id` is unique and lowercase (`^[a-z0-9-]+$`)
- [ ] All 5 required functions implemented (`search`, `getPopular`, `getLatest`, `getNovelInfo`, `getChapterContent`)
- [ ] Returns the correct shapes (per `docs/EXTENSION_SPEC.md`)
- [ ] No external dependencies (pure JS — no `require()`, no npm, no Node built-ins)
- [ ] Tested locally with the test runner (`node test/runner.js <id>`)
- [ ] `index.json` updated (descriptor matches the extension's exports)
- [ ] No hardcoded credentials (no API keys, cookies, or accounts in code)
- [ ] `nsfw` flag set correctly
- [ ] `hasCloudflare` flag set correctly

## Test output

<!-- Paste the output of `node test/runner.js <id>`. SKIP is acceptable for
     Cloudflare-protected sources; FAIL is not. -->

```
<paste here>
```
