/**
 * Royal Road test suite.
 *
 * Each case makes a live request and validates the return shape against the
 * Codex spec. A known-good fiction is used for the novel/chapter cases; if
 * Royal Road retires it, update KNOWN below.
 */

import extension from "../extensions/royalroad.js";
import { validateListing, validateNovel, validateChapter } from "./runner.js";

// "The Wandering Inn" — long-running, stable fiction id.
const KNOWN = {
  novelUrl: "https://www.royalroad.com/fiction/21220/mother-of-learning",
};

export default {
  name: "Royal Road",
  cases: [
    {
      name: 'search("fantasy", 1)',
      async run(v) {
        const res = await extension.search("fantasy", 1);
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
        // Stash the first chapter url for the next case.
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
