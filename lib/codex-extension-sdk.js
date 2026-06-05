/**
 * Codex Extension SDK
 * -------------------
 * A dependency-free utility belt for Codex source extensions.
 *
 * Hard constraints (do not break these):
 *   - Pure JavaScript. No `require()`, no Node built-ins, no npm packages.
 *   - Only the following globals are assumed to exist in the sandbox:
 *       fetch, URL, URLSearchParams, btoa, atob, console, setTimeout
 *   - Must run identically under Node's `vm`/ESM loader and inside a
 *     QuickJS / JavaScriptCore runtime (Flutter clients).
 *
 * Extensions consume the SDK in one of two ways:
 *   1. `import { fetchHtml, cleanText } from "../lib/codex-extension-sdk.js";`
 *      (used by the test runner and by bundlers).
 *   2. Copy-paste the functions you need directly into a single-file
 *      extension when the target runtime has no module loader.
 *
 * Everything here is intentionally written with regex / string ops only —
 * there is no cheerio, jsdom, or DOMParser in the sandbox.
 */

// ---------------------------------------------------------------------------
// HTML entity handling
// ---------------------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  middot: "·",
  bull: "•",
  laquo: "«",
  raquo: "»",
  eacute: "é",
  egrave: "è",
  agrave: "à",
  ccedil: "ç",
};

/**
 * Decode HTML entities (named + numeric, decimal and hex) to plain text.
 * @param {string} str
 * @returns {string}
 */
export function decodeEntities(str) {
  if (!str) return "";
  return str.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body) => {
    if (body[0] === "#") {
      const isHex = body[1] === "x" || body[1] === "X";
      const code = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code > 0) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    const named = NAMED_ENTITIES[body] || NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : match;
  });
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/**
 * Remove all HTML tags from a fragment, leaving text content.
 * @param {string} html
 * @returns {string}
 */
export function stripTags(html) {
  if (!html) return "";
  return html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, " ")
    .replace(/<br\s*\/?>(?=)/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
}

/**
 * Trim, collapse runs of whitespace, and decode HTML entities.
 * @param {string} str
 * @returns {string}
 */
export function cleanText(str) {
  if (str == null) return "";
  return decodeEntities(String(str))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Like cleanText but preserves paragraph breaks (single newlines).
 * Useful for multi-paragraph descriptions.
 * @param {string} html
 * @returns {string}
 */
export function cleanMultiline(html) {
  if (html == null) return "";
  return decodeEntities(stripTags(String(html)))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .trim();
}

/**
 * Extract the first integer or decimal number found in a string.
 * "Chapter 42: The End" -> 42, "1,234 followers" -> 1234, "4.5 stars" -> 4.5
 * @param {string} str
 * @returns {number|null}
 */
export function extractNumber(str) {
  if (str == null) return null;
  const match = String(str).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

// ---------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------

/**
 * Safely join a base, a path, and a set of query params into a URL string.
 * @param {string} base   e.g. "https://www.royalroad.com"
 * @param {string} [path] e.g. "/fictions/search"
 * @param {Object<string, any>} [params]
 * @returns {string}
 */
export function buildUrl(base, path = "", params = {}) {
  let url;
  try {
    url = new URL(path || "", base.endsWith("/") || !path ? base : base + "/");
    // The line above keeps absolute paths working; normalize explicitly:
    url = new URL(path || base, base);
  } catch {
    // Fallback for runtimes with a strict URL constructor.
    const trimmedBase = base.replace(/\/+$/, "");
    const trimmedPath = path ? "/" + path.replace(/^\/+/, "") : "";
    url = new URL(trimmedBase + trimmedPath);
  }

  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/**
 * Resolve a possibly-relative href against a base URL.
 * @param {string} base
 * @param {string} href
 * @returns {string}
 */
export function absoluteUrl(base, href) {
  if (!href) return "";
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

// ---------------------------------------------------------------------------
// Relative date parsing
// ---------------------------------------------------------------------------

const UNIT_MS = {
  second: 1000,
  minute: 60 * 1000,
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
  year: 365 * 24 * 60 * 60 * 1000,
};

/**
 * Convert a relative or loose date string to an ISO-8601 date string.
 * Handles: "2 days ago", "1 hour ago", "just now", "yesterday",
 * "today", "a minute ago", and anything `Date` can already parse.
 * Returns null if it cannot be understood.
 * @param {string} str
 * @param {Date} [now]
 * @returns {string|null}
 */
export function parseRelativeDate(str, now = new Date()) {
  if (!str) return null;
  const text = cleanText(str).toLowerCase();

  if (!text) return null;
  if (text === "just now" || text === "now") return now.toISOString();
  if (text === "today") return now.toISOString();
  if (text === "yesterday") {
    return new Date(now.getTime() - UNIT_MS.day).toISOString();
  }

  // "2 days ago", "an hour ago", "a few seconds ago"
  const rel = text.match(
    /(?:about\s+)?(\d+|a|an|few)\s+(second|minute|hour|day|week|month|year)s?\s+ago/
  );
  if (rel) {
    const rawAmount = rel[1];
    const amount =
      rawAmount === "a" || rawAmount === "an"
        ? 1
        : rawAmount === "few"
        ? 3
        : parseInt(rawAmount, 10);
    const unit = UNIT_MS[rel[2]];
    if (unit && Number.isFinite(amount)) {
      return new Date(now.getTime() - amount * unit).toISOString();
    }
  }

  // Fall back to the native parser ("Jan 5, 2024", "2024-01-05", ISO, etc.)
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();

  return null;
}

// ---------------------------------------------------------------------------
// Lightweight regex-based "DOM"
// ---------------------------------------------------------------------------

/**
 * Read an attribute value from a single element's opening tag.
 * @param {string} tagHtml the element's html (or just its opening tag)
 * @param {string} attr    attribute name, e.g. "href"
 * @returns {string|null}
 */
export function getAttr(tagHtml, attr) {
  if (!tagHtml) return null;
  // Only look at the first tag in the fragment.
  const open = tagHtml.match(/<[^>]+>/);
  const scope = open ? open[0] : tagHtml;
  // Require the attribute name to be preceded by whitespace (or the start of
  // the scope) so we don't match attribute-like fragments inside inline JS,
  // e.g. the `this.src='...'` inside an onerror handler.
  const re = new RegExp(
    `(?:^|\\s)${attr}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i"
  );
  const m = scope.match(re);
  if (!m) return null;
  const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
  return value !== undefined ? decodeEntities(value) : null;
}

/**
 * Return every regex match as an array of match objects (g flag enforced).
 * @param {RegExp} regex
 * @param {string} str
 * @returns {RegExpMatchArray[]}
 */
export function matchAll(regex, str) {
  if (!str) return [];
  const flags = regex.flags.includes("g") ? regex.flags : regex.flags + "g";
  const re = new RegExp(regex.source, flags);
  const out = [];
  let m;
  while ((m = re.exec(str)) !== null) {
    out.push(m);
    if (m.index === re.lastIndex) re.lastIndex++; // guard against zero-width
  }
  return out;
}

/**
 * Depth-aware extraction of every `<tag ...>...</tag>` block, optionally
 * filtered by a class name (whole-word match against the class attribute)
 * or by an `id`. Handles nested elements of the same tag correctly.
 *
 * @param {string} html
 * @param {string} tag         e.g. "div", "li", "tr"
 * @param {Object} [opts]
 * @param {string} [opts.className]  class token that must be present
 * @param {string} [opts.id]         id attribute that must match
 * @param {number} [opts.limit]      stop after N matches
 * @returns {string[]} array of outerHTML strings
 */
export function selectBlocks(html, tag, opts = {}) {
  if (!html) return [];
  const { className, id, limit = Infinity } = opts;
  const results = [];
  const openRe = new RegExp(`<${tag}(\\s[^>]*?)?>`, "gi");
  const selfClosing = new RegExp(`<${tag}(\\s[^>]*?)?/>`, "i");

  let match;
  while ((match = openRe.exec(html)) !== null) {
    const startIndex = match.index;
    const openTag = match[0];

    if (selfClosing.test(openTag)) continue;

    if (className && !hasClass(openTag, className)) continue;
    if (id && getAttr(openTag, "id") !== id) continue;

    const block = readBalanced(html, startIndex, tag);
    if (block) {
      results.push(block);
      if (results.length >= limit) break;
      openRe.lastIndex = startIndex + block.length;
    }
  }
  return results;
}

/**
 * Convenience: first matching block or null.
 */
export function selectFirst(html, tag, opts = {}) {
  const blocks = selectBlocks(html, tag, { ...opts, limit: 1 });
  return blocks.length ? blocks[0] : null;
}

function hasClass(openTag, className) {
  const cls = getAttr(openTag, "class");
  if (!cls) return false;
  return cls.split(/\s+/).includes(className);
}

/**
 * Starting at the opening tag located at `from`, walk forward counting
 * nested open/close tags of the same name and return the full block.
 */
function readBalanced(html, from, tag) {
  const tagRe = new RegExp(`<(/?)${tag}(\\s[^>]*?)?(/?)>`, "gi");
  tagRe.lastIndex = from;
  let depth = 0;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const isClose = m[1] === "/";
    const isSelfClose = m[3] === "/";
    if (isClose) {
      depth--;
      if (depth === 0) {
        return html.slice(from, tagRe.lastIndex);
      }
    } else if (!isSelfClose) {
      depth++;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------

const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

/**
 * Fetch a URL and return the response body as text plus a small DOM-like
 * helper bound to that html.
 *
 * @param {string} url
 * @param {RequestInit & {headers?: Object}} [options]
 * @returns {Promise<{ url: string, status: number, html: string, dom: Dom }>}
 */
export async function fetchHtml(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { ...DEFAULT_HEADERS, ...(options.headers || {}) },
  });
  if (!res.ok) {
    throw new Error(`fetchHtml ${res.status} ${res.statusText} for ${url}`);
  }
  const html = await res.text();
  return {
    url: res.url || url,
    status: res.status,
    html,
    dom: new Dom(html, res.url || url),
  };
}

/**
 * Fetch a URL and parse the response as JSON.
 * @param {string} url
 * @param {RequestInit & {headers?: Object}} [options]
 * @returns {Promise<any>}
 */
export async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      ...DEFAULT_HEADERS,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`fetchJson ${res.status} ${res.statusText} for ${url}`);
  }
  return res.json();
}

/**
 * Build an `application/x-www-form-urlencoded` body and POST it, returning
 * the response text. Convenience around the common WordPress admin-ajax call.
 * @param {string} url
 * @param {Object<string, any>} form
 * @param {Object} [options]
 * @returns {Promise<string>}
 */
export async function postForm(url, form = {}, options = {}) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) {
    if (value === undefined || value === null) continue;
    body.set(key, String(value));
  }
  const res = await fetch(url, {
    method: "POST",
    ...options,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      ...DEFAULT_HEADERS,
      ...(options.headers || {}),
    },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`postForm ${res.status} ${res.statusText} for ${url}`);
  }
  return res.text();
}

/**
 * Small DOM-like wrapper over an html string. All selection is regex based.
 * Methods that return elements return new `Dom` instances so calls chain.
 */
export class Dom {
  /**
   * @param {string} html
   * @param {string} [baseUrl] used to resolve relative links
   */
  constructor(html, baseUrl = "") {
    this.html = html || "";
    this.baseUrl = baseUrl;
  }

  /**
   * Select all elements matching tag + optional { className, id }.
   * @returns {Dom[]}
   */
  selectAll(tag, opts = {}) {
    return selectBlocks(this.html, tag, opts).map(
      (block) => new Dom(block, this.baseUrl)
    );
  }

  /**
   * First element matching tag + optional { className, id }, or null.
   * @returns {Dom|null}
   */
  select(tag, opts = {}) {
    const block = selectFirst(this.html, tag, opts);
    return block ? new Dom(block, this.baseUrl) : null;
  }

  /** Read an attribute from this element's first/opening tag. */
  attr(name) {
    return getAttr(this.html, name);
  }

  /** Resolve an href-like attribute to an absolute URL. */
  absAttr(name) {
    const v = this.attr(name);
    return v ? absoluteUrl(this.baseUrl, v) : null;
  }

  /** Inner text of this element, entities decoded and whitespace collapsed. */
  text() {
    return cleanText(stripTags(this.html));
  }

  /** Inner text preserving paragraph breaks. */
  multilineText() {
    return cleanMultiline(this.html);
  }

  /** Raw inner html (strips the outermost element's own tags). */
  innerHtml() {
    const m = this.html.match(/^<[^>]+>([\s\S]*)<\/[^>]+>\s*$/);
    return m ? m[1] : this.html;
  }
}

export default {
  fetchHtml,
  fetchJson,
  postForm,
  parseRelativeDate,
  cleanText,
  cleanMultiline,
  buildUrl,
  absoluteUrl,
  extractNumber,
  decodeEntities,
  stripTags,
  getAttr,
  matchAll,
  selectBlocks,
  selectFirst,
  Dom,
};
