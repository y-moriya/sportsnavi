import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "./logger.js";
import {
  findNgKeyword,
  loadRules,
  parseRuleList,
  selectCandidates,
  type Rules,
} from "./rules.js";
import type { NewsItem } from "./types.js";

const rules: Rules = {
  requiredTitles: ["阪神"],
  ngTitles: ["阪神大学"],
  ngCredits: ["note"],
  ngKeywords: ["川藤", "X(旧"],
};

const item = (overrides: Partial<NewsItem>): NewsItem => ({
  title: "阪神が勝利",
  credit: "デイリースポーツ",
  url: "https://news.yahoo.co.jp/articles/1",
  ...overrides,
});

describe("parseRuleList", () => {
  it("reads one word per line and skips comments, blank lines and stray whitespace", () => {
    expect(parseRuleList("\uFEFF# 説明\r\n\r\n  川藤 \r\nAERA dot.\n#中畑\n")).toEqual([
      "川藤",
      "AERA dot.",
    ]);
  });
});

describe("loadRules", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-test-"));
    fs.writeFileSync(path.join(dir, "require-title.txt"), "阪神\n");
    fs.writeFileSync(path.join(dir, "ng-title.txt"), "");
    fs.writeFileSync(path.join(dir, "ng-credit.txt"), "");
    fs.writeFileSync(path.join(dir, "ng-keyword.txt"), "# まだ無い\n");
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("picks up a keyword as soon as it is added to the file", () => {
    expect(findNgKeyword("川藤氏の解説", loadRules(dir))).toBeUndefined();
    fs.appendFileSync(path.join(dir, "ng-keyword.txt"), "川藤\n");
    expect(findNgKeyword("川藤氏の解説", loadRules(dir))).toBe("川藤");
  });

  it("fails loudly when a list is missing or no title can match", () => {
    fs.writeFileSync(path.join(dir, "require-title.txt"), "# 空\n");
    expect(() => loadRules(dir)).toThrow(/require-title/);
    fs.rmSync(path.join(dir, "require-title.txt"));
    expect(() => loadRules(dir)).toThrow(/require-title/);
  });

  it("loads the lists shipped in rules/", () => {
    expect(loadRules().requiredTitles.length).toBeGreaterThan(0);
  });
});

describe("selectCandidates", () => {
  it("keeps only items that pass every title, credit and URL rule", () => {
    const log = new Logger({ appName: "test" });
    const info = vi.spyOn(log, "info").mockImplementation(() => {});
    const allowed = item({});
    const partialCredit = item({ credit: "note編集部" });

    expect(
      selectCandidates(
        [
          allowed,
          partialCredit,
          item({ title: "巨人が勝利" }),
          item({ title: "阪神大学野球" }),
          item({ credit: "note" }),
          item({ url: "https://news.yahoo.co.jp/expert/articles/1" }),
        ],
        rules,
        log,
      ),
    ).toEqual([allowed, partialCredit]);
    expect(info).toHaveBeenCalledWith("Filtered out news items by title", {
      ignoredTitles: ["阪神大学野球"],
    });
  });
});

describe("findNgKeyword", () => {
  it("returns the keyword found anywhere in the text, treating symbols literally", () => {
    expect(findNgKeyword("一行目\n川藤氏", rules)).toBe("川藤");
    expect(findNgKeyword("X(旧Twitter)で", rules)).toBe("X(旧");
    expect(findNgKeyword("通常の試合速報です", rules)).toBeUndefined();
  });
});
