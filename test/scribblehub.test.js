/**
 * Scribble Hub test suite.
 *
 * Each case makes a live request and validates the return shape against the
 * Codex spec. KNOWN points at a stable series; update it if the series is
 * ever removed.
 */

import extension from "../extensions/scribblehub.js";
import { validateListing, validateNovel, validateChapter } from "./runner.js";

const KNOWN = {
  // "The Beginning After The End" — long-running, popular series.
  novelUrl: "https://www.scribblehub.com/series/12/the-perfect-run/",
};

export default {
  name: "Scribble Hub",
  cases: [
    {
      name: 'search("love", 1)',
      async run(v) {
        const res = await extension.search("love", 1);
        // Search is an AJAX fragment with no pagination.
        validateListing(v, res, "search");
      },
    },
    {
      name: "getPopular(1)",
      async run(v) {
        const res = await extension.getPopular(1);
        validateListing(v, res, "getPopular");
      },
    },
    {
      name: "getLatest(1)",
      async run(v) {
        const res = await extension.getLatest(1);
        validateListing(v, res, "getLatest");
      },
    },
    {
      name: "getNovelInfo(known)",
      async run(v) {
        const novel = await extension.getNovelInfo(KNOWN.novelUrl);
        validateNovel(v, novel, "getNovelInfo");
        if (novel.chapters && novel.chapters[0]) {
          KNOWN.chapterUrl = novel.chapters[0].url;
        }
      },
    },
    {
      name: "getChapterContent(known)",
      async run(v) {
        const url =
          KNOWN.chapterUrl ||
          (await extension.getNovelInfo(KNOWN.novelUrl)).chapters[0].url;
        const chapter = await extension.getChapterContent(url);
        validateChapter(v, chapter, "getChapterContent");
      },
    },
  ],
};
