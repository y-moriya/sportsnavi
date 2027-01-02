import { lookupDuplicate, type DuplicateLookup } from "./deduplicator.js";
import { sendDiscordMessage, splitContentIntoChunks } from "./discord.js";
import type { GeminiClient } from "./gemini.js";
import {
  evaluateKotatsuByRules,
  resolveAmbiguousKotatsu,
  type KotatsuFilterMode,
  type KotatsuRuleVerdict,
} from "./kotatsu-filter.js";
import type { Logger } from "./logger.js";
import { findNgKeyword, type Rules } from "./rules.js";
import { fetchArticle } from "./scraper.js";
import type { NewsItem } from "./types.js";
import type { VectorStorage } from "./vector-storage.js";

export interface NotifyContext {
  webhookUrl: string;
  rules: Rules;
  storage: VectorStorage;
  similarityThreshold: number;
  kotatsuFilterMode: KotatsuFilterMode;
  /** 無いときは、重複判定と LLM によるこたつ記事判定を省く */
  gemini?: GeminiClient;
  log: Logger;
}

/**
 * 記事を取得し、除外の条件に当てはまらなければ Discord に通知する。通知したら true を返す。
 * 判定は安い順に並べる。通信しないもの、埋め込み、LLM の順。
 */
export async function processArticle(
  newsItem: NewsItem,
  context: NotifyContext,
): Promise<boolean> {
  const { gemini, storage, log } = context;
  const { title, credit, url } = newsItem;

  const article = await fetchArticle(url, log);
  if (!article) return false;

  const keyword = findNgKeyword(article.fullContent, context.rules);
  if (keyword) {
    log.info("Ignored news item due to keywords", { title, keyword });
    return false;
  }

  const kotatsuInput = {
    title: article.title || title,
    body: article.fullContent,
  };
  /** こたつ記事だと分かったことを記録し、通知を止めるかを返す */
  const blocksKotatsu = (finding: {
    stage: "rule" | "llm";
    source: string;
    reason: string;
  }): boolean => {
    const { stage, source, reason } = finding;
    const blocks = context.kotatsuFilterMode === "block";
    log.info(
      blocks ? "Skipped kotatsu article" : "Shadow kotatsu article detected",
      { title, credit, stage, source, reason },
    );
    return blocks;
  };

  const ruleVerdict: KotatsuRuleVerdict =
    context.kotatsuFilterMode === "off"
      ? { kind: "pass" }
      : evaluateKotatsuByRules(kotatsuInput);
  if (
    ruleVerdict.kind === "reject" &&
    blocksKotatsu({ stage: "rule", ...ruleVerdict })
  ) {
    return false;
  }

  const duplicate: DuplicateLookup = gemini
    ? await lookupDuplicate({
        gemini,
        storage,
        newsItem,
        content: article.page1Text,
        threshold: context.similarityThreshold,
        log,
      })
    : { kind: "unavailable" };
  if (duplicate.kind === "duplicate") {
    log.info("Skipped duplicate news item", { title });
    return false;
  }

  if (ruleVerdict.kind === "ambiguous") {
    const decision = await resolveAmbiguousKotatsu({
      ...kotatsuInput,
      classifier: gemini,
      media: credit,
      onError: (err) =>
        log.warn("Failed to classify kotatsu article via Gemini API", {
          title,
          error: String(err),
        }),
    });
    if (decision.stage === "llm") {
      if (decision.kind === "kotatsu") {
        if (blocksKotatsu(decision)) return false;
      } else {
        log.info("Kotatsu LLM check passed", {
          title,
          credit,
          source: decision.source,
          reason: decision.reason,
        });
      }
    }
  }

  if (gemini && duplicate.kind === "unique") {
    storage.saveArticle({
      id: crypto.randomUUID(),
      url,
      title,
      media_name: credit,
      vector: duplicate.vector,
      timestamp: Date.now(),
      model: gemini.model,
    });
    log.info("Duplicate check completed", {
      title,
      isDuplicate: false,
      score: 0,
    });
  }

  try {
    for (const chunk of splitContentIntoChunks(article.fullContent)) {
      await sendDiscordMessage(context.webhookUrl, chunk, newsItem, log);
    }
    return true;
  } catch (err) {
    log.error("Failed to deliver Discord notification for article", err, {
      title,
      url,
    });
    return false;
  }
}
