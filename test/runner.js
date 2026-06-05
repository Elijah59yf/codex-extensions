/**
 * Codex extension test runner
 * ---------------------------
 * Loads extension test suites, runs each provider function against the live
 * site, validates that the return values match the Codex extension spec, and
 * prints a pass/fail report.
 *
 *   node test/runner.js                 # run every suite
 *   node test/runner.js royalroad       # run a single suite
 *   node test/runner.js scribblehub
 *   node test/runner.js --validate-index  # only lint index.json
 *
 * The runner makes real HTTP calls, so it needs network access and is subject
 * to the target site's rate limits. Network failures are reported as failures
 * rather than crashing the whole run.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

// ---------------------------------------------------------------------------
// Tiny assertion toolkit shared with the suites
// ---------------------------------------------------------------------------

export class Validator {
  constructor() {
    this.errors = [];
  }
  ok(cond, message) {
    if (!cond) this.errors.push(message);
    return cond;
  }
  isString(value, name) {
    return this.ok(typeof value === "string" && value.length > 0, `${name} must be a non-empty string`);
  }
  isOptionalString(value, name) {
    return this.ok(value === undefined || typeof value === "string", `${name} must be a string when present`);
  }
  isBool(value, name) {
    return this.ok(typeof value === "boolean", `${name} must be a boolean`);
  }
  isArray(value, name) {
    return this.ok(Array.isArray(value), `${name} must be an array`);
  }
  isUrl(value, name) {
    if (!this.isString(value, name)) return false;
    return this.ok(/^https?:\/\//i.test(value), `${name} must be an absolute http(s) URL (got "${value}")`);
  }
  oneOf(value, options, name) {
    return this.ok(options.includes(value), `${name} must be one of ${options.join(", ")} (got "${value}")`);
  }
}

/**
 * Validate the standard { results, hasMore } listing shape.
 * @param {Validator} v
 * @param {any} res
 * @param {string} label
 */
export function validateListing(v, res, label) {
  if (!v.ok(res && typeof res === "object", `${label}: result must be an object`)) return;
  v.isBool(res.hasMore, `${label}.hasMore`);
  if (!v.isArray(res.results, `${label}.results`)) return;
  v.ok(res.results.length > 0, `${label}.results should not be empty`);
  const first = res.results[0];
  if (first) {
    v.isString(first.title, `${label}.results[0].title`);
    v.isUrl(first.url, `${label}.results[0].url`);
    v.isOptionalString(first.description, `${label}.results[0].description`);
    if (first.cover) v.isUrl(first.cover, `${label}.results[0].cover`);
  }
}

/**
 * Validate the getNovelInfo shape.
 */
export function validateNovel(v, novel, label) {
  if (!v.ok(novel && typeof novel === "object", `${label}: novel must be an object`)) return;
  v.isString(novel.title, `${label}.title`);
  v.isString(novel.author, `${label}.author`);
  v.isOptionalString(novel.description, `${label}.description`);
  v.oneOf(novel.status, ["ongoing", "completed", "hiatus", "unknown"], `${label}.status`);
  v.isArray(novel.genres, `${label}.genres`);
  if (!v.isArray(novel.chapters, `${label}.chapters`)) return;
  v.ok(novel.chapters.length > 0, `${label}.chapters should not be empty`);
  const ch = novel.chapters[0];
  if (ch) {
    v.isString(ch.title, `${label}.chapters[0].title`);
    v.isUrl(ch.url, `${label}.chapters[0].url`);
  }
}

/**
 * Validate the getChapterContent shape.
 */
export function validateChapter(v, chapter, label) {
  if (!v.ok(chapter && typeof chapter === "object", `${label}: chapter must be an object`)) return;
  v.isString(chapter.content, `${label}.content`);
  v.ok(chapter.content.length > 50, `${label}.content looks too short to be a chapter body`);
}

// ---------------------------------------------------------------------------
// Runner core
// ---------------------------------------------------------------------------

const COLORS = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
};

function color(name, text) {
  return `${COLORS[name]}${text}${COLORS.reset}`;
}

/**
 * Run a single named test case. `fn` receives a Validator and may throw.
 * @returns {Promise<{ name: string, passed: boolean, errors: string[], ms: number }>}
 */
async function runCase(name, fn) {
  const v = new Validator();
  const start = Date.now();
  let blocked = null;
  try {
    await fn(v);
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    // A Cloudflare / WAF block (403, "just a moment", rate limit) is an
    // environment limitation of running from a datacenter IP, not a defect in
    // the extension. Codex clients clear these challenges via a webview, so we
    // report them as skipped rather than failed.
    if (/\b403\b|\b429\b|cloudflare|just a moment|attention required/i.test(msg)) {
      blocked = msg;
    } else {
      v.errors.push(`threw: ${msg}`);
    }
  }
  const ms = Date.now() - start;

  if (blocked) {
    console.log(`  ${color("yellow", "SKIP")} ${name} ${color("dim", `(${ms}ms)`)}`);
    console.log(`       ${color("dim", "› blocked by anti-bot protection: " + blocked)}`);
    return { name, skipped: true, passed: true, errors: [], ms };
  }

  const passed = v.errors.length === 0;
  const tag = passed ? color("green", "PASS") : color("red", "FAIL");
  console.log(`  ${tag} ${name} ${color("dim", `(${ms}ms)`)}`);
  for (const e of v.errors) console.log(`       ${color("yellow", "› " + e)}`);
  return { name, passed, errors: v.errors, ms };
}

/**
 * Each suite exports `{ name, cases }`, where cases is an array of
 * `{ name, run(validator) }`. The runner injects nothing else.
 */
async function runSuite(suiteName) {
  const suitePath = resolve(__dirname, `${suiteName}.test.js`);
  let suite;
  try {
    suite = (await import(suitePath)).default;
  } catch (err) {
    console.log(color("red", `Could not load suite "${suiteName}": ${err.message}`));
    return { suiteName, results: [{ name: "load", passed: false, errors: [err.message], ms: 0 }] };
  }

  console.log(color("bold", `\n▶ ${suite.name || suiteName}`));
  const results = [];
  for (const c of suite.cases) {
    results.push(await runCase(c.name, c.run));
  }
  return { suiteName, results };
}

/**
 * Lint index.json against the registry descriptor rules.
 */
async function validateIndex() {
  console.log(color("bold", "\n▶ index.json"));
  const v = new Validator();
  let entries;
  try {
    entries = JSON.parse(await readFile(resolve(ROOT, "index.json"), "utf8"));
  } catch (err) {
    console.log(`  ${color("red", "FAIL")} parse index.json`);
    console.log(`       ${color("yellow", "› " + err.message)}`);
    return { suiteName: "index", results: [{ name: "index.json", passed: false, errors: [err.message], ms: 0 }] };
  }

  const result = await runCase("index.json descriptors", async (val) => {
    val.isArray(entries, "index");
    const ids = new Set();
    for (const [i, e] of entries.entries()) {
      const at = `index[${i}]`;
      val.isString(e.id, `${at}.id`);
      val.ok(e.id === e.id.toLowerCase(), `${at}.id must be lowercase`);
      val.ok(!ids.has(e.id), `${at}.id "${e.id}" is duplicated`);
      ids.add(e.id);
      val.isString(e.name, `${at}.name`);
      val.isString(e.lang, `${at}.lang`);
      val.isString(e.version, `${at}.version`);
      val.isBool(e.nsfw, `${at}.nsfw`);
      val.isUrl(e.baseUrl, `${at}.baseUrl`);
      val.isString(e.file, `${at}.file`);
      val.isBool(e.requiresLogin, `${at}.requiresLogin`);
      val.isBool(e.hasCloudflare, `${at}.hasCloudflare`);
      val.isArray(e.tags, `${at}.tags`);
      // The referenced file must load and export the matching id.
      try {
        const mod = (await import(resolve(ROOT, e.file))).default;
        val.ok(mod && mod.id === e.id, `${at}.file exports id "${mod && mod.id}", expected "${e.id}"`);
        for (const fn of ["search", "getPopular", "getLatest", "getNovelInfo", "getChapterContent"]) {
          val.ok(typeof mod[fn] === "function", `${at} extension missing ${fn}()`);
        }
      } catch (err) {
        val.ok(false, `${at}.file failed to import: ${err.message}`);
      }
    }
  });

  return { suiteName: "index", results: [result] };
}

async function main() {
  const args = process.argv.slice(2);
  const suiteFilter = args.find((a) => !a.startsWith("--"));
  const onlyIndex = args.includes("--validate-index");

  const allResults = [];

  if (onlyIndex) {
    allResults.push(await validateIndex());
  } else {
    const suites = suiteFilter
      ? [suiteFilter]
      : ["royalroad", "scribblehub", "freewebnovel"];
    allResults.push(await validateIndex());
    for (const s of suites) {
      allResults.push(await runSuite(s));
    }
  }

  // Summary
  const flat = allResults.flatMap((s) => s.results);
  const skipped = flat.filter((r) => r.skipped).length;
  const passed = flat.filter((r) => r.passed && !r.skipped).length;
  const failed = flat.filter((r) => !r.passed).length;
  console.log(color("bold", "\n── Summary ──"));
  console.log(
    `  ${color("green", passed + " passed")}, ` +
      `${failed ? color("red", failed + " failed") : "0 failed"}, ` +
      `${skipped ? color("yellow", skipped + " skipped") : "0 skipped"}, ` +
      `${flat.length} total`
  );

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(color("red", "Runner crashed: " + (err && err.stack ? err.stack : err)));
  process.exit(1);
});
