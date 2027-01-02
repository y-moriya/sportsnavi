import { loadConfig } from "./config.js";
import { GeminiClient } from "./gemini.js";
import { delay } from "./http.js";
import { Logger } from "./logger.js";
import { processArticle } from "./notifier.js";
import { ProcessLock } from "./process-lock.js";
import { rotateLogFile } from "./rotator.js";
import { loadRules, selectCandidates } from "./rules.js";
import { fetchNewsList } from "./scraper.js";
import { VectorStorage } from "./vector-storage.js";

const MAX_ARTICLES_PER_RUN = 5;

export async function runBatch(): Promise<void> {
  const config = loadConfig();
  const log = new Logger({
    appName: "sportsnavi",
    dataset: config.axiomDataset,
    token: config.axiomToken,
  });

  const lock = new ProcessLock(config.lockFilePath);
  if (!lock.acquire()) {
    log.info("Previous sportsnavi batch job is still running, skipping.");
    await log.flush();
    return;
  }

  log.info("Started sportsnavi batch job");

  let storage: VectorStorage | undefined;
  try {
    if (!config.webhookUrl) {
      throw new Error("WEBHOOK_URL is not configured in environment or .env");
    }
    const rules = loadRules();

    rotateLogFile(
      {
        logFilePath: config.cronLogPath,
        maxSizeBytes: config.maxLogSizeBytes,
        maxFiles: config.maxLogFiles,
      },
      log,
    );

    storage = new VectorStorage(config.vectorDbPath);
    const expiredCount = storage.cleanup();
    if (expiredCount > 0) {
      log.info("Cleaned up expired vector records", { count: expiredCount });
    }

    const items = await fetchNewsList(log);
    if (items.length === 0) {
      log.info("No news items found.");
      return;
    }

    const candidates = selectCandidates(items, rules, log);
    const newItems = storage.filterUnregistered(candidates);
    log.info("News items prepared for notification", {
      rawCount: items.length,
      filteredCount: candidates.length,
      unregisteredCount: newItems.length,
    });
    if (newItems.length === 0) {
      log.info("No new articles to notify.");
      return;
    }

    const context = {
      webhookUrl: config.webhookUrl,
      rules,
      storage,
      similarityThreshold: config.similarityThreshold,
      kotatsuFilterMode: config.kotatsuFilterMode,
      gemini: config.geminiApiKey
        ? new GeminiClient(config.geminiApiKey, config.kotatsuLlmModel)
        : undefined,
      log,
    };

    const targets = newItems.slice(0, MAX_ARTICLES_PER_RUN);
    for (const [i, item] of targets.entries()) {
      // 途中で異常終了しても二重に通知しないよう、処理の前に既読にする
      storage.registerUrl(item.url);
      const notified = await processArticle(item, context);

      const isLast = i === targets.length - 1;
      if (notified && !isLast && config.notifyIntervalMs > 0) {
        log.info(
          "Waiting for Discord rate limit protection before checking next article",
          { intervalMs: config.notifyIntervalMs },
        );
        await delay(config.notifyIntervalMs);
      }
    }

    log.info("sportsnavi batch job completed successfully.");
  } catch (err) {
    log.error("sportsnavi batch job encountered an error", err);
  } finally {
    storage?.close();
    lock.release();
    await log.flush();
  }
}
