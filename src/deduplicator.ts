import type { NewsItem } from "./types.js";
import type { Logger } from "./logger.js";
import type { GeminiClient } from "./gemini.js";
import type { VectorStorage } from "./vector-storage.js";

/**
 * 類似度判定用のテキスト前処理
 */
export function preprocessContent(
  media: string,
  title: string,
  content: string,
): string {
  const truncatedContent = content.slice(0, 500);
  return `Media: ${media}\nTitle: ${title}\nContent: ${truncatedContent}`;
}

export interface LocalDeduplicateOptions {
  gemini: GeminiClient;
  storage: VectorStorage;
  newsItem: NewsItem;
  content: string;
  threshold?: number;
  log?: Logger;
}

export type DuplicateLookupResult =
  | { kind: "duplicate"; score: number }
  | { kind: "unique"; vector: number[] }
  | { kind: "unavailable" };

export async function lookupLocalDuplicate(
  options: LocalDeduplicateOptions,
): Promise<DuplicateLookupResult> {
  const { gemini, storage, newsItem, content, threshold = 0.9, log } = options;

  const textToEmbed = preprocessContent(
    newsItem.credit,
    newsItem.title,
    content,
  );

  let vector: number[];
  try {
    vector = await gemini.generateEmbedding(textToEmbed);
  } catch (err) {
    log?.warn("Failed to generate embedding via Gemini API", {
      title: newsItem.title,
      error: String(err),
    });
    return { kind: "unavailable" };
  }

  const match = storage.findMostSimilar(vector, gemini.model, threshold);
  if (match) {
    log?.info("Duplicate check completed", {
      title: newsItem.title,
      isDuplicate: true,
      score: match.score,
      matchedTitle: match.article.title,
      matchedMedia: match.article.media_name,
    });
    return { kind: "duplicate", score: match.score };
  }

  return { kind: "unique", vector };
}

export function saveArticleVector(options: {
  storage: VectorStorage;
  newsItem: NewsItem;
  vector: number[];
  model: string;
  log?: Logger;
}): void {
  const { storage, newsItem, vector, model, log } = options;

  storage.saveArticle({
    id: crypto.randomUUID(),
    url: newsItem.url,
    title: newsItem.title,
    media_name: newsItem.credit,
    vector,
    timestamp: Date.now(),
    model,
  });

  log?.info("Duplicate check completed", {
    title: newsItem.title,
    isDuplicate: false,
    score: 0,
  });
}
