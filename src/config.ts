import path from "node:path";
import { DEFAULT_KOTATSU_MODEL } from "./gemini.js";
import {
  parseKotatsuFilterMode,
  type KotatsuFilterMode,
} from "./kotatsu-filter.js";

export interface Config {
  webhookUrl: string;
  geminiApiKey?: string;
  kotatsuFilterMode: KotatsuFilterMode;
  kotatsuLlmModel: string;
  vectorDbPath: string;
  similarityThreshold: number;
  notifyIntervalMs: number;
  lockFilePath: string;
  cronLogPath: string;
  maxLogSizeBytes: number;
  maxLogFiles: number;
  axiomToken?: string;
  axiomDataset?: string;
}

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  return raw ? Number.parseFloat(raw) : fallback;
}

/**
 * 環境変数から設定を組み立てる。`.env` は index.ts が先に読み込む
 */
export function loadConfig(): Config {
  const { env } = process;
  const dataDir = env.DATA_DIR || path.resolve("data");
  return {
    webhookUrl: env.WEBHOOK_URL || "",
    geminiApiKey: env.GEMINI_API_KEY,
    kotatsuFilterMode: parseKotatsuFilterMode(env.KOTATSU_FILTER_MODE),
    kotatsuLlmModel: env.KOTATSU_LLM_MODEL || DEFAULT_KOTATSU_MODEL,
    vectorDbPath: env.VECTOR_DB_PATH || path.join(dataDir, "vectors.db"),
    similarityThreshold: numberFromEnv("SIMILARITY_THRESHOLD", 0.9),
    notifyIntervalMs: numberFromEnv("NOTIFY_INTERVAL_MS", 1000),
    lockFilePath: path.join(dataDir, "process.lock"),
    cronLogPath: env.CRON_LOG_PATH || path.resolve("cron.log"),
    maxLogSizeBytes: numberFromEnv("MAX_LOG_SIZE_BYTES", 5 * 1024 * 1024),
    maxLogFiles: numberFromEnv("MAX_LOG_FILES", 3),
    axiomToken: env.AXIOM_TOKEN,
    axiomDataset: env.AXIOM_DATASET,
  };
}
