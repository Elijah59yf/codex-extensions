/**
 * Scribble Hub — Codex source extension
 * -------------------------------------
 * Site: https://www.scribblehub.com
 *
 * Pure-JS scraper. Uses only sandbox globals plus the Codex Extension SDK.
 *
 * Scribble Hub is a WordPress site:
 *   - Listing pages (`/?orderby=...`) render `.search_main_box` cards.
 *   - Series search and the chapter list are served by `admin-ajax.php`
 *     POST endpoints (`wi_search`, `wi_getchapters`).
 *   - Series pages expose `.fic_title`, `.fic_image`, `.wi_fic_desc`, etc.
 *   - Chapter pages render the body inside `.chapter-content` (`#chp_raw`).
 */

import {
  fetchHtml,
  postForm,
  buildUrl,
  cleanText,
  cleanMultiline,
  absoluteUrl,
  extractNumber,
  parseRelativeDate,
  getAttr,
  selectBlocks,
  selectFirst,
  matchAll,
} from "../lib/codex-extension-sdk.js";

const BASE_URL = "https://www.scribblehub.com";
const AJAX_URL = "https://www.scribblehub.com/wp-admin/admin-ajax.php";

/**
 * Parse a `.search_main_box` listing page into the standard results shape.
 * @param {string} html
 * @returns {{ results: Array, hasMore: boolean }}
 */
function parseListing(html) {
  const boxes = selectBlocks(html, "div", { className: "search_main_box" });
  const results = [];

  for (const box of boxes) {
    const titleBlock = selectFirst(box, "div", { className: "search_title" });
    const anchor = titleBlock
      ? (titleBlock.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/i) || [])[0]
      : null;
    if (!anchor) continue;
    const href = getAttr(anchor, "href");
    const title = cleanText(anchor.replace(/<[^>]+>/g, " "));
    if (!href || !title) continue;

    const imgBlock = selectFirst(box, "div", { className: "search_img" });
    const imgTag = imgBlock ? (imgBlock.match(/<img\b[^>]*>/i) || [])[0] || "" : "";
    const cover =
      getAttr(imgTag, "src") || getAttr(imgTag, "data-src") || "";

    const descBlock = selectFirst(box, "div", { className: "search_body" });
    const description = descBlock
      ? cleanText(stripInner(descBlock))
      : "";

    results.push({
      title,
      cover: cover ? absoluteUrl(BASE_URL, cover) : "",
      url: absoluteUrl(BASE_URL, href),
      description,
    });
  }

  // The pager renders a `.simple-pagination` block with a "next" link.
  const hasMore =
    /class=["'][^"']*\bnext\b[^"']*["']/i.test(html) && results.length > 0;

  return { results, hasMore };
}

/** Pull the text of a card body, dropping nested stat widgets. */
function stripInner(block) {
  // Keep only the first descriptive paragraph / div text.
  return block
    .replace(/<div[^>]*class=["'][^"']*search_stats[^"']*["'][\s\S]*?<\/div>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

/**
 * Map a Scribble Hub status label to the Codex status enum.
 * @param {string} raw
 * @returns {'ongoing'|'completed'|'hiatus'|'unknown'}
 */
function normalizeStatus(raw) {
  const s = (raw || "").toLowerCase();
  if (s.includes("complet")) return "completed";
  if (s.includes("hiatus")) return "hiatus";
  if (s.includes("ongoing")) return "ongoing";
  return "unknown";
}

/** Extract the numeric series id from a /series/{id}/{slug}/ url. */
function seriesIdFromUrl(url) {
  const m = String(url).match(/\/series\/(\d+)\b/);
  return m ? m[1] : null;
}

export default {
  id: "scribblehub",
  name: "Scribble Hub",
  lang: "en",
  baseUrl: BASE_URL,
  version: "1.0.0",
  nsfw: false,

  async search(query, page = 1) {
    // Scribble Hub search is an admin-ajax POST that returns an HTML fragment
    // of <li> result rows. It is not paginated, so hasMore is always false.
    const fragment = await postForm(AJAX_URL, {
      action: "wi_search",
      searchkey: query,
    });

    const results = [];
    const anchors = matchAll(
      /<a\b[^>]*href=["']([^"']*\/series\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      fragment
    );
    for (const a of anchors) {
      const href = a[1];
      const inner = a[2];
      const imgTag = (inner.match(/<img\b[^>]*>/i) || [])[0] || "";
      const cover = getAttr(imgTag, "src") || getAttr(imgTag, "data-src") || "";
      const title = cleanText(inner.replace(/<[^>]+>/g, " "));
      if (!title) continue;
      results.push({
        title,
        cover: cover ? absoluteUrl(BASE_URL, cover) : "",
        url: absoluteUrl(BASE_URL, href),
        description: "",
      });
    }

    return { results, hasMore: false };
  },

  async getPopular(page = 1) {
    const url = buildUrl(BASE_URL, "/", {
      orderby: "rating",
      order: "desc",
      pg: page,
    });
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getLatest(page = 1) {
    const url = buildUrl(BASE_URL, "/", {
      orderby: "date",
      order: "desc",
      pg: page,
    });
    const { html } = await fetchHtml(url);
    return parseListing(html);
  },

  async getNovelInfo(novelUrl) {
    const { html } = await fetchHtml(novelUrl);

    // --- Title ---------------------------------------------------------
    const titleBlock = selectFirst(html, "div", { className: "fic_title" });
    const title = titleBlock
      ? cleanText(getAttr(titleBlock, "title") || stripInner(titleBlock))
      : cleanText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "");

    // --- Cover ---------------------------------------------------------
    const imgBlock = selectFirst(html, "div", { className: "fic_image" });
    const imgTag = imgBlock ? (imgBlock.match(/<img\b[^>]*>/i) || [])[0] || "" : "";
    const cover = absoluteUrl(BASE_URL, getAttr(imgTag, "src") || "");

    // --- Description ---------------------------------------------------
    const descBlock = selectFirst(html, "div", { className: "wi_fic_desc" });
    const description = descBlock ? cleanMultiline(descBlock) : "";

    // --- Author --------------------------------------------------------
    const authorMatch =
      html.match(/<span[^>]*class=["'][^"']*auth_name_fic[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) ||
      html.match(/<a[^>]*href=["'][^"']*\/profile\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const author = authorMatch
      ? cleanText(authorMatch[1].replace(/<[^>]+>/g, " "))
      : "Unknown";

    // --- Status --------------------------------------------------------
    const statusMatch = html.match(
      /<span[^>]*class=["'][^"']*widget_fic_similar[^"']*["'][\s\S]*?(Ongoing|Completed|Hiatus)/i
    ) || html.match(/(Ongoing|Completed|Hiatus)\s*<\/span>/i);
    const status = normalizeStatus(statusMatch ? statusMatch[1] : "");

    // --- Genres --------------------------------------------------------
    const genres = matchAll(
      /<a[^>]*class=["'][^"']*\bfic_genre\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi,
      html
    )
      .map((m) => cleanText(m[1].replace(/<[^>]+>/g, " ")))
      .filter(Boolean);

    // --- Chapters (admin-ajax) ----------------------------------------
    const chapters = await fetchChapters(novelUrl);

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
      selectFirst(html, "div", { id: "chp_raw" }) ||
      selectFirst(html, "div", { className: "chapter-content" }) ||
      selectFirst(html, "div", { className: "chp_raw" });
    let content = block || "";

    // Drop Scribble Hub's inline author-note toggles / scripts.
    content = content.replace(/<script[\s\S]*?<\/script>/gi, "");

    return { content: content.trim() };
  },
};

/**
 * Fetch a series' chapter list via the wi_getchapters admin-ajax endpoint.
 * @param {string} novelUrl
 * @returns {Promise<Array>}
 */
async function fetchChapters(novelUrl) {
  const id = seriesIdFromUrl(novelUrl);
  if (!id) return [];

  let fragment;
  try {
    fragment = await postForm(AJAX_URL, {
      action: "wi_getchapters",
      strSID: id,
      mypostid: id,
      pageid: id,
    });
  } catch {
    return [];
  }

  const items = selectBlocks(fragment, "li", { className: "toc_w" });
  const out = [];
  // The AJAX list is newest-first; reverse so chapter 1 comes first.
  items.reverse().forEach((li, index) => {
    const anchor =
      (li.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/i) || [])[0] || "";
    const href = getAttr(anchor, "href");
    const title = cleanText(anchor.replace(/<[^>]+>/g, " "));
    if (!href || !title) return;

    const dateTag = (li.match(/<span\b[^>]*class=["'][^"']*fic_date_pub[^"']*["'][^>]*>/i) || [])[0] || "";
    const dateRaw =
      getAttr(dateTag, "title") ||
      cleanText((li.match(/fic_date_pub[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || "");
    const date = parseRelativeDate(dateRaw) || undefined;

    out.push({
      title,
      url: absoluteUrl(BASE_URL, href),
      date,
      chapterNumber: extractNumber(title) ?? index + 1,
    });
  });

  return out;
}
