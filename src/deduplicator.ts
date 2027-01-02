import type { GeminiClient } from "./gemini.js";
import type { Logger } from "./logger.js";
import type { NewsItem } from "./types.js";
import type { VectorStorage } from "./vector-storage.js";

const EMBEDDED_CONTENT_CHARS = 500;

export type DuplicateLookup =
  | { kind: "duplicate" }
  | { kind: "unique"; vector: number[] }
  | { kind: "unavailable" };

/**
 * 通知済みの記事と似ているかを、埋め込みベクトルで判定する
 */
export async function lookupDuplicate(options: {
  gemini: GeminiClient;
  storage: VectorStorage;
  newsItem: NewsItem;
  content: string;
  threshold: number;
  log: Logger;
}): Promise<DuplicateLookup> {
  const { gemini, storage, newsItem, content, threshold, log } = options;
  const { title, credit } = newsItem;

  let vector: number[];
  try {
    vector = await gemini.generateEmbedding(
      `Media: ${credit}\nTitle: ${title}\nContent: ${content.slice(0, EMBEDDED_CONTENT_CHARS)}`,
    );
  } catch (err) {
    log.warn("Failed to generate embedding via Gemini API", {
      title,
      error: String(err),
    });
    return { kind: "unavailable" };
  }

  const match = storage.findMostSimilar(vector, gemini.model, threshold);
  if (!match) return { kind: "unique", vector };

  log.info("Duplicate check completed", {
    title,
    isDuplicate: true,
    score: match.score,
    matchedTitle: match.article.title,
    matchedMedia: match.article.media_name,
  });
  return { kind: "duplicate" };
}
