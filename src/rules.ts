import fs from "node:fs";
import path from "node:path";
import type { Logger } from "./logger.js";
import type { NewsItem } from "./types.js";

const RULES_DIR = path.join(import.meta.dirname, "../rules");

/** `rules/*.txt` の内容 */
export interface Rules {
  requiredTitles: readonly string[];
  ngTitles: readonly string[];
  ngCredits: readonly string[];
  ngKeywords: readonly string[];
}

/**
 * 1行に1語のリストを読む。空行と # で始まる行は無視する
 */
export function parseRuleList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

export function loadRules(dir = RULES_DIR): Rules {
  const read = (name: string) =>
    parseRuleList(fs.readFileSync(path.join(dir, name), "utf-8"));

  const requiredTitles = read("require-title.txt");
  if (requiredTitles.length === 0) {
    throw new Error("require-title.txt is empty, so no article can ever match");
  }
  return {
    requiredTitles,
    ngTitles: read("ng-title.txt"),
    ngCredits: read("ng-credit.txt"),
    ngKeywords: read("ng-keyword.txt"),
  };
}

const findIn = (text: string, words: readonly string[]) =>
  words.find((word) => text.includes(word));

/**
 * 一覧の時点で分かる情報だけを使い、通知の候補を選ぶ
 */
export function selectCandidates(
  items: NewsItem[],
  rules: Rules,
  log: Logger,
): NewsItem[] {
  const ignoredTitles: string[] = [];
  const candidates = items.filter((item) => {
    if (item.url.includes("expert")) return false;
    if (!findIn(item.title, rules.requiredTitles)) return false;
    if (findIn(item.title, rules.ngTitles)) {
      ignoredTitles.push(item.title);
      return false;
    }
    return !rules.ngCredits.includes(item.credit);
  });

  if (ignoredTitles.length > 0) {
    log.info("Filtered out news items by title", { ignoredTitles });
  }
  return candidates;
}

/**
 * 記事の全文に含まれる NG キーワードのうち、リストで最も上にあるものを返す
 */
export function findNgKeyword(text: string, rules: Rules): string | undefined {
  return findIn(text, rules.ngKeywords);
}
