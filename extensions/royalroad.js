/**
 * Royal Road — Codex source extension
 * -----------------------------------
 * Site: https://www.royalroad.com
 *
 * Pure-JS scraper. Uses only the sandbox globals (fetch, URL, ...) plus the
 * Codex Extension SDK. No external dependencies, no Node APIs.
 *
 * Royal Road serves classic server-rendered HTML, so every endpoint here is
 * scraped from markup. The selectors below were derived from the live DOM:
 *   - Listing pages render `.fiction-list-item` cards.
 *   - Fiction pages embed a `<table id="chapters">` plus a `window.chapters`
 *     JSON blob; we read the table and fall back to the JSON.
 *   - Chapter pages render the body inside `.chapter-inner.chapter-content`.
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

const BASE_URL = "https://www.royalroad.com";

/**
 * Parse a `.fiction-list-item` listing page (search / best-rated /
 * latest-updates all share this layout) into the standard results shape.
 * @param {string} html
 * @returns {{ results: Array, hasMore: boolean }}
 */
function parseListing(html) {
  const items = selectBlocks(html, "div", { className: "fiction-list-item" });
  const results = [];

  for (const item of items) {
    // Title + url live in the <h2 class="fiction-title"> anchor.
    const titleBlock =
      selectFirst(item, "h2", { className: "fiction-title" }) || item;
    const anchor = (titleBlock.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/i) || [])[0] || "";
    const href = getAttr(anchor, "href");
    const title = cleanText(anchor.replace(/<[^>]+>/g, " "));
    if (!href || !title) continue;

    // Cover image — the <figure> holds the card thumbnail.
    const figure = selectFirst(item, "figure") || item;
    const imgTag = (figure.match(/<img\b[^>]*>/i) || [])[0] || "";
    const cover =
      getAttr(imgTag, "src") || getAttr(imgTag, "data-src") || "";

    // Description is rendered inside `.fiction-description` / `.hidden-content`.
    const descBlock =
      selectFirst(item, "div", { className: "fiction-description" }) ||
      selectFirst(item, "div", { className: "hidden-content" });
    const description = descBlock ? cleanText(descBlock.replace(/<[^>]+>/g, " ")) : "";

    results.push({
      title,
      cover: cover ? absoluteUrl(BASE_URL, cover) : "",
      url: absoluteUrl(BASE_URL, href),
      description,
    });
  }

  // Royal Road shows a pager; if a "next" page link exists, there is more.
  const hasMore = /rel=["']next["']|page=\d+["'][^>]*>\s*(?:Next|»)/i.test(html) ||
    /class=["'][^"']*\bpagination\b[^"']*["']/i.test(html) &&
      results.length > 0;

  return { results, hasMore: Boolean(hasMore) && results.length > 0 };
}

/**
 * Map a Royal Road status label to the Codex status enum.
 * @param {string} raw
 * @returns {'ongoing'|'completed'|'hiatus'|'unknown'}
 */
function normalizeStatus(raw) {
  const s = (raw || "").toLowerCase();
  if (s.includes("complet")) return "completed";
  if (s.includes("hiatus")) return "hiatus";
  if (s.includes("ongoing")) return "ongoing";
  if (s.includes("dropped")) return "hiatus";
  return "unknown";
}

export default {
  id: "royalroad",
  name: "Royal Road",
  lang: "en",
  baseUrl: BASE_URL,
  version: "1.0.0",
  nsfw: false,

  async search(query, page = 1) {
    const url = buildUrl(BASE_URL, "/fictions/search", {
      title: query,
      page,
    });
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getPopular(page = 1) {
    const url = buildUrl(BASE_URL, "/fictions/best-rated", { page });
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getLatest(page = 1) {
    const url = buildUrl(BASE_URL, "/fictions/latest-updates", { page });
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getNovelInfo(novelUrl) {
    const { html } = await fetchHtml(novelUrl);

    // --- Title ---------------------------------------------------------
    const titleMatch =
      html.match(/<h1[^>]*property=["']name["'][^>]*>([\s\S]*?)<\/h1>/i) ||
      html.match(/<h1[^>]*class=["'][^"']*font-white[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
      html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const title = titleMatch ? cleanText(titleMatch[1].replace(/<[^>]+>/g, " ")) : "";

    // --- Cover ---------------------------------------------------------
    const coverMatch =
      html.match(/<img[^>]*class=["'][^"']*thumbnail[^"']*["'][^>]*>/i) ||
      html.match(/<img[^>]*class=["'][^"']*cover[^"']*["'][^>]*>/i);
    const cover = coverMatch
      ? absoluteUrl(BASE_URL, getAttr(coverMatch[0], "src") || "")
      : "";

    // --- Author --------------------------------------------------------
    // The byline renders `<span>by </span><a href="/profile/{id}">name</a>`,
    // so the first profile anchor on the page is the author.
    const authorMatch = html.match(
      /<a[^>]*href=["']\/profile\/\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/i
    );
    const author = authorMatch
      ? cleanText(authorMatch[1].replace(/<[^>]+>/g, " "))
      : "Unknown";

    // --- Description ---------------------------------------------------
    const descBlock =
      selectFirst(html, "div", { className: "description" }) ||
      selectFirst(html, "div", { property: "description" });
    const hidden = descBlock
      ? selectFirst(descBlock, "div", { className: "hidden-content" }) || descBlock
      : null;
    const description = hidden ? cleanMultiline(hidden) : "";

    // --- Status --------------------------------------------------------
    const statusMatch = html.match(
      /<span[^>]*class=["'][^"']*label[^"']*["'][^>]*>\s*(ONGOING|COMPLETED|HIATUS|STUB|DROPPED)\s*<\/span>/i
    );
    const status = normalizeStatus(statusMatch ? statusMatch[1] : "");

    // --- Genres / tags -------------------------------------------------
    const genres = matchAll(
      /<a[^>]*class=["'][^"']*\bfiction-tag\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi,
      html
    )
      .map((m) => cleanText(m[1].replace(/<[^>]+>/g, " ")))
      .filter(Boolean);

    // --- Chapters ------------------------------------------------------
    const chapters = parseChapters(html, novelUrl);

    return {
      title,
      cover,
      description,
      author,
      status,
      genres: [...new Set(genres)],
      chapters,
    };
  },

  async getChapterContent(chapterUrl) {
    const { html } = await fetchHtml(chapterUrl);
    const block =
      selectFirst(html, "div", { className: "chapter-content" }) ||
      selectFirst(html, "div", { className: "chapter-inner" });
    let content = block || "";

    // Royal Road injects hidden anti-theft paragraphs via <style> rules;
    // strip <style> tags so they don't render inside the reader.
    content = content.replace(/<style[\s\S]*?<\/style>/gi, "");

    return { content: content.trim() };
  },
};

/**
 * Parse the chapter list from a fiction page. Prefers the rendered
 * `<table id="chapters">`, falling back to the embedded `window.chapters`
 * JSON if the table is absent.
 * @param {string} html
 * @param {string} novelUrl
 * @returns {Array}
 */
function parseChapters(html, novelUrl) {
  const out = [];

  const table = selectFirst(html, "table", { id: "chapters" });
  if (table) {
    const rows = selectBlocks(table, "tr");
    let index = 0;
    for (const row of rows) {
      const anchor =
        (row.match(/<a\b[^>]*href=["'][^"']*\/chapter\/[^"']+["'][^>]*>[\s\S]*?<\/a>/i) || [])[0];
      if (!anchor) continue;
      const href = getAttr(anchor, "href");
      const title = cleanText(anchor.replace(/<[^>]+>/g, " "));
      if (!href || !title) continue;
      index += 1;

      const timeTag = (row.match(/<time\b[^>]*>/i) || [])[0] || "";
      const datetime = getAttr(timeTag, "datetime");

      out.push({
        title,
        url: absoluteUrl(BASE_URL, href),
        date: datetime || undefined,
        chapterNumber: extractNumber(title) ?? index,
      });
    }
    if (out.length) return out;
  }

  // Fallback: window.chapters = [ { id, title, url, date, order }, ... ]
  const jsonMatch = html.match(/window\.chapters\s*=\s*(\[[\s\S]*?\]);/);
  if (jsonMatch) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      data.forEach((c, i) => {
        out.push({
          title: cleanText(c.title || `Chapter ${i + 1}`),
          url: absoluteUrl(BASE_URL, c.url || ""),
          date: c.date ? new Date(c.date * 1000 || c.date).toISOString() : undefined,
          chapterNumber: typeof c.order === "number" ? c.order : i + 1,
        });
      });
    } catch {
      /* ignore malformed blob */
    }
  }

  return out;
}
