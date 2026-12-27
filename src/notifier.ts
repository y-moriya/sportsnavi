import type { NewsItem } from "./types.js";
import { fetchFullArticleContent } from "./scraper.js";
import { containsIgnoredKeywords, evaluateNewsMetadata } from "./filters.js";
import { splitContentIntoChunks, sendDiscordMessage } from "./discord.js";
import {
  lookupLocalDuplicate,
  saveArticleVector,
  type DuplicateLookupResult,
} from "./deduplicator.js";
import {
  evaluateKotatsuByRules,
  resolveAmbiguousKotatsu,
  type KotatsuFilterMode,
  type KotatsuRuleVerdict,
} from "./kotatsu-filter.js";
import type { Logger } from "./logger.js";
import type { GeminiClient } from "./gemini.js";
import type { VectorStorage } from "./vector-storage.js";

export {
  splitContentIntoChunks,
  sendDiscordMessage,
};

export interface ProcessItemContext {
  gemini?: GeminiClient;
  vectorStorage?: VectorStorage;
  similarityThreshold?: number;
  kotatsuFilterMode?: KotatsuFilterMode;
}

export async function processAndNotifyItem(
  newsItem: NewsItem,
  webhookUrl: string,
  log?: Logger,
  context?: ProcessItemContext,
): Promise<boolean> {
  const kotatsuMode: KotatsuFilterMode = context?.kotatsuFilterMode ?? "block";

  const metaCheck = evaluateNewsMetadata(newsItem);
  if (!metaCheck.allowed) {
    if (metaCheck.reason === "expert_author") {
      log?.info("Ignored expert news item", { url: newsItem.url });
    }
    return false;
  }

  const article = await fetchFullArticleContent(newsItem.url, log);
  if (!article) {
    return false;
  }

  if (
    containsIgnoredKeywords(article.page1Text) ||
    containsIgnoredKeywords(article.fullContent)
  ) {
    log?.info("Ignored news item due to keywords", { title: newsItem.title });
    return false;
  }

  const articleTitle = article.title || newsItem.title;
  let ruleVerdict: KotatsuRuleVerdict | undefined;
  if (kotatsuMode !== "off") {
    ruleVerdict = evaluateKotatsuByRules({
      title: articleTitle,
      body: article.fullContent,
    });

    if (ruleVerdict.kind === "reject") {
      if (kotatsuMode === "block") {
        log?.info("Skipped kotatsu article", {
          title: newsItem.title,
          credit: newsItem.credit,
          stage: "rule",
          source: ruleVerdict.source,
          reason: ruleVerdict.reason,
        });
        return false;
      }
      log?.info("Shadow kotatsu article detected", {
        title: newsItem.title,
        credit: newsItem.credit,
        stage: "rule",
        source: ruleVerdict.source,
        reason: ruleVerdict.reason,
      });
    }
  }

  let duplicateLookup: DuplicateLookupResult | undefined;
  if (context?.gemini && context?.vectorStorage) {
    duplicateLookup = await lookupLocalDuplicate({
      gemini: context.gemini,
      storage: context.vectorStorage,
      newsItem,
      content: article.page1Text,
      threshold: context.similarityThreshold ?? 0.9,
      log,
    });

    if (duplicateLookup.kind === "duplicate") {
      log?.info("Skipped duplicate news item", { title: newsItem.title });
      return false;
    }
  }

  if (kotatsuMode !== "off" && ruleVerdict?.kind === "ambiguous") {
    const decision = await resolveAmbiguousKotatsu({
      classifier: context?.gemini,
      media: newsItem.credit,
      title: articleTitle,
      body: article.fullContent,
      signals: ruleVerdict.signals,
      onError: (err) => {
        log?.warn("Failed to classify kotatsu article via Gemini API", {
          title: newsItem.title,
          error: String(err),
        });
      },
    });

    if (decision.kind === "kotatsu") {
      if (kotatsuMode === "block") {
        log?.info("Skipped kotatsu article", {
          title: newsItem.title,
          credit: newsItem.credit,
          stage: decision.stage,
          source: decision.source,
          reason: decision.reason,
        });
        return false;
      }
      log?.info("Shadow kotatsu article detected", {
        title: newsItem.title,
        credit: newsItem.credit,
        stage: decision.stage,
        source: decision.source,
        reason: decision.reason,
      });
    } else if (decision.stage === "llm") {
      log?.info("Kotatsu LLM check passed", {
        title: newsItem.title,
        credit: newsItem.credit,
        source: decision.source,
        reason: decision.reason,
      });
    }
  }

  if (
    duplicateLookup?.kind === "unique" &&
    context?.gemini &&
    context?.vectorStorage
  ) {
    saveArticleVector({
      storage: context.vectorStorage,
      newsItem,
      vector: duplicateLookup.vector,
      model: context.gemini.model,
      log,
    });
  }

  try {
    const chunks = splitContentIntoChunks(article.fullContent);
    for (const chunk of chunks) {
      await sendDiscordMessage(webhookUrl, chunk, newsItem, log);
    }
    return true;
  } catch (err) {
    log?.error("Failed to deliver Discord notification for article", err, {
      title: newsItem.title,
      url: newsItem.url,
    });
    return false;
  }
}
