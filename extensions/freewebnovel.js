/**
 * FreeWebNovel — Codex source extension
 * -------------------------------------
 * Site: https://freewebnovel.com
 *
 * Pure-JS scraper. Uses only sandbox globals plus the Codex Extension SDK.
 *
 * Notes from the live DOM (June 2026):
 *   - Listing pages render `.li-row` cards (`.pic > a > img`, `h3.tit > a`).
 *   - The "most popular" list lives at `/sort/most-popular` (single page);
 *     "latest" lives at `/latest-novel/{page}/`. The legacy
 *     `/most-popular-novel/` and `/latest-release-novel/` paths now 404, so
 *     this extension targets the current routes.
 *   - Novel pages are served under `/novel/{slug}/` and expose everything via
 *     Open Graph meta tags (`og:novel:author`, `og:novel:genre`,
 *     `og:novel:status`, ...). The full chapter list is rendered inline in
 *     `<ul id="idData">`, so no admin-ajax round-trip is needed.
 *   - Chapter bodies render inside `<div id="article">`.
 */

import {
  fetchHtml,
  buildUrl,
  cleanText,
  cleanMultiline,
  absoluteUrl,
  extractNumber,
  getAttr,
  selectBlocks,
  selectFirst,
  matchAll,
} from "../lib/codex-extension-sdk.js";

const BASE_URL = "https://freewebnovel.com";

/** Read an Open Graph / meta tag's content attribute by property/name. */
function metaContent(html, key) {
  const re = new RegExp(
    `<meta[^>]*(?:property|name)=["']${key.replace(/[:]/g, "\\$&")}["'][^>]*>`,
    "i"
  );
  const tag = html.match(re);
  return tag ? cleanText(getAttr(tag[0], "content") || "") : "";
}

/**
 * Parse a `.li-row` listing page into the standard results shape.
 * @param {string} html
 * @returns {{ results: Array, hasMore: boolean }}
 */
function parseListing(html) {
  const rows = selectBlocks(html, "div", { className: "li-row" });
  const results = [];

  for (const row of rows) {
    const titleBlock = selectFirst(row, "h3", { className: "tit" }) || row;
    const anchor =
      (titleBlock.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/i) || [])[0] || "";
    const href = getAttr(anchor, "href");
    const title =
      getAttr(anchor, "title") || cleanText(anchor.replace(/<[^>]+>/g, " "));
    if (!href || !title) continue;

    const imgTag = (row.match(/<img\b[^>]*>/i) || [])[0] || "";
    const cover = getAttr(imgTag, "src") || getAttr(imgTag, "data-src") || "";

    const descBlock = selectFirst(row, "div", { className: "desc" });
    const description = descBlock
      ? cleanText(descBlock.replace(/<[^>]+>/g, " "))
      : "";

    results.push({
      title,
      cover: cover ? absoluteUrl(BASE_URL, cover) : "",
      url: absoluteUrl(BASE_URL, href),
      description,
    });
  }

  // Pagination renders an <a class="next"> when more pages exist.
  const hasMore =
    /class=["'][^"']*\bnext\b[^"']*["']/i.test(html) && results.length > 0;

  return { results, hasMore };
}

/**
 * Map a FreeWebNovel status label to the Codex status enum.
 * @param {string} raw
 * @returns {'ongoing'|'completed'|'hiatus'|'unknown'}
 */
function normalizeStatus(raw) {
  const s = (raw || "").toLowerCase();
  if (s.includes("complet")) return "completed";
  if (s.includes("hiatus")) return "hiatus";
  if (s.includes("ongoing") || s.includes("on going")) return "ongoing";
  return "unknown";
}

export default {
  id: "freewebnovel",
  name: "FreeWebNovel",
  lang: "en",
  baseUrl: BASE_URL,
  version: "1.0.0",
  nsfw: false,

  async search(query, page = 1) {
    const url = buildUrl(BASE_URL, "/search/", { searchkey: query });
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getPopular(page = 1) {
    // The most-popular ranking is a single, un-paginated page.
    if (page > 1) return { results: [], hasMore: false };
    const url = buildUrl(BASE_URL, "/sort/most-popular");
    const { html } = await fetchHtml(url);
    const { results } = parseListing(html);
    return { results, hasMore: false };
  },

  async getLatest(page = 1) {
    const url = buildUrl(BASE_URL, `/latest-novel/${page}/`);
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getNovelInfo(novelUrl) {
    const { html } = await fetchHtml(novelUrl);

    // Open Graph meta tags carry the clean metadata for the series.
    const title =
      metaContent(html, "og:novel:novel_name") ||
      metaContent(html, "og:title") ||
      cleanText((html.match(/<h1[^>]*class=["']tit["'][^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "");

    const cover = absoluteUrl(BASE_URL, metaContent(html, "og:image"));
    const author = metaContent(html, "og:novel:author") || "Unknown";
    const status = normalizeStatus(metaContent(html, "og:novel:status"));

    const genres = (metaContent(html, "og:novel:genre") || "")
      .split(",")
      .map((g) => cleanText(g))
      .filter(Boolean);

    // The on-page description is richer than the truncated og:description.
    const descBlock = selectFirst(html, "div", { className: "inner" });
    const description = descBlock
      ? cleanMultiline(descBlock)
      : metaContent(html, "og:description");

    const chapters = parseChapters(html);

    return {
      title,
      cover,
      description,
      author,
      status,
      genres,
      chapters,
    };
  },

  async getChapterContent(chapterUrl) {
    const { html } = await fetchHtml(chapterUrl);
    const block =
      selectFirst(html, "div", { id: "article" }) ||
      selectFirst(html, "div", { id: "chapter-content" }) ||
      selectFirst(html, "div", { className: "chapter-content" }) ||
      selectFirst(html, "div", { className: "txt" });
    let content = block || "";

    content = content.replace(/<script[\s\S]*?<\/script>/gi, "");

    return { content: content.trim() };
  },
};

/**
 * Parse the inline chapter list from `<ul id="idData">`.
 * @param {string} html
 * @returns {Array}
 */
function parseChapters(html) {
  const list = selectFirst(html, "ul", { id: "idData" });
  if (!list) return [];

  const out = [];
  const anchors = matchAll(
    /<a\b[^>]*href=["']([^"']*\/chapter-[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
    list
  );
  anchors.forEach((m, index) => {
    const href = m[1];
    const tag = (list.match(new RegExp(`<a[^>]*href=["']${m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`, "i")) || [])[0] || "";
    const title =
      getAttr(tag, "title") || cleanText(m[2].replace(/<[^>]+>/g, " "));
    if (!href || !title) return;
    out.push({
      title,
      url: absoluteUrl(BASE_URL, href),
      chapterNumber: extractNumber(href.replace(/.*\/chapter-/, "")) ?? index + 1,
    });
  });

  return out;
}
