import type { Logger } from "./logger.js";

const BASE_DELAY_MS = process.env.VITEST ? 10 : 1000;
const MAX_DELAY_MS = 5000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export interface RetryOptions {
  /** 最初の1回を含む試行回数 */
  retries?: number;
  timeoutMs?: number;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 再試行のたびに `Retrying <what> (attempt N) in Nms` と記録する onRetry を作る
 */
export function logRetries(
  log: Logger,
  what: string,
  data?: Record<string, unknown>,
): RetryOptions["onRetry"] {
  return (error, attempt, delayMs) =>
    log.info(`Retrying ${what} (attempt ${attempt}) in ${delayMs}ms`, {
      ...data,
      error: String(error),
    });
}

/**
 * 通信エラーと一時的な HTTP エラーを、間隔を倍に延ばしながら再試行する fetch
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  { retries = 3, timeoutMs = 10_000, onRetry }: RetryOptions = {},
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let failure: unknown;
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (attempt >= retries || !RETRYABLE_STATUSES.has(response.status)) {
        return response;
      }
      failure = new Error(`HTTP ${response.status}`);
    } catch (err) {
      if (attempt >= retries) throw err;
      failure = err;
    }

    const delayMs = Math.round(
      Math.min(
        BASE_DELAY_MS * 2 ** (attempt - 1) + Math.random() * 50,
        MAX_DELAY_MS,
      ),
    );
    onRetry?.(failure, attempt, delayMs);
    await delay(delayMs);
  }
}
