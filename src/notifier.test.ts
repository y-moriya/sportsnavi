import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiClient } from "./gemini.js";
import { Logger } from "./logger.js";
import { processArticle, type NotifyContext } from "./notifier.js";
import type { NewsItem } from "./types.js";
import { VectorStorage } from "./vector-storage.js";

describe("processArticle", () => {
  let dir: string;
  let storage: VectorStorage;
  let sent: number;
  let body: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "notifier-test-"));
    storage = new VectorStorage(path.join(dir, "vectors.db"));
    sent = 0;
    body = "本文です。";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("discord.com")) {
          sent++;
          return new Response("ok");
        }
        return new Response(
          `<article id="uamods"><header><h1>阪神佐藤が活躍</h1></header><div><div><p>${body}</p></div></div></article>`,
        );
      }),
    );
  });

  afterEach(() => {
    storage.close();
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const context = (gemini?: GeminiClient): NotifyContext => ({
    webhookUrl: "https://discord.com/webhook",
    rules: {
      requiredTitles: ["阪神"],
      ngTitles: [],
      ngCredits: [],
      ngKeywords: ["川藤"],
    },
    storage,
    similarityThreshold: 0.9,
    kotatsuFilterMode: "block",
    gemini,
    log: new Logger({ appName: "test" }),
  });

  const item = (id: string): NewsItem => ({
    title: `阪神ニュース${id}`,
    credit: "デイリースポーツ",
    url: `https://news.yahoo.co.jp/articles/${id}`,
  });

  it("skips an article with an NG keyword and sends the same article without it", async () => {
    body = "川藤氏が語った。";
    expect(await processArticle(item("1"), context())).toBe(false);
    expect(sent).toBe(0);

    body = "監督が語った。";
    expect(await processArticle(item("1"), context())).toBe(true);
    expect(sent).toBe(1);
  });

  it("sends only the first of two similar articles", async () => {
    const gemini = new GeminiClient("dummy-key");
    vi.spyOn(gemini, "generateEmbedding").mockResolvedValue([1, 0, 0]);

    expect(await processArticle(item("1"), context(gemini))).toBe(true);
    expect(await processArticle(item("2"), context(gemini))).toBe(false);
    expect(sent).toBe(1);
  });
});
