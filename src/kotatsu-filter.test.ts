import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  evaluateKotatsuByRules,
  parseKotatsuFilterMode,
  resolveAmbiguousKotatsu,
} from "./kotatsu-filter.js";
import {
  GeminiClient,
  DEFAULT_KOTATSU_MODEL,
  parseKotatsuLlmResponse,
} from "./gemini.js";
import { VectorStorage } from "./vector-storage.js";
import { processAndNotifyItem } from "./notifier.js";
import { Logger } from "./logger.js";
import type { NewsItem } from "./types.js";

describe("kotatsu filter rules", () => {
  it("parses KOTATSU_FILTER_MODE safely with block fallback", () => {
    expect(parseKotatsuFilterMode("block")).toBe("block");
    expect(parseKotatsuFilterMode("SHADOW")).toBe("shadow");
    expect(parseKotatsuFilterMode(" off ")).toBe("off");
    expect(parseKotatsuFilterMode("invalid")).toBe("block");
    expect(parseKotatsuFilterMode(undefined)).toBe("block");
  });

  it("rejects obvious TV, radio, YouTube, and SNS summary articles without LLM", () => {
    const tvVerdict = evaluateKotatsuByRules({
      title: "【阪神】工藤泰成、朝日放送「おはよう朝日です」に生出演",
      body: "阪神の工藤泰成投手が26日、朝日放送の朝の情報番組に生出演し、来季の意気込みを語った。\n<https://news.yahoo.co.jp/articles/tv1>",
    });
    expect(tvVerdict.kind).toBe("reject");
    if (tvVerdict.kind === "reject") {
      expect(tvVerdict.source).toBe("tv");
    }

    const radioVerdict = evaluateKotatsuByRules({
      title: "阪神OBがラジオで来季順位を予想",
      body: "元阪神の解説者が25日、MBSラジオの番組に出演し、来季のセ・リーグ順位を予想した。",
    });
    expect(radioVerdict.kind).toBe("reject");
    if (radioVerdict.kind === "reject") {
      expect(radioVerdict.source).toBe("radio");
    }

    const ytVerdict = evaluateKotatsuByRules({
      title: "元阪神エースが阪神打線を分析",
      body: "元阪神の投手が自身のYouTubeチャンネルを更新し、来季の打線について語った。",
    });
    expect(ytVerdict.kind).toBe("reject");
    if (ytVerdict.kind === "reject") {
      expect(ytVerdict.source).toBe("youtube");
    }

    const snsVerdict = evaluateKotatsuByRules({
      title: "阪神・佐藤輝明がオフの写真を公開",
      body: "阪神の佐藤輝明内野手が26日、自身のインスタグラムを更新し、食事の様子を投稿した。",
    });
    expect(snsVerdict.kind).toBe("reject");
    if (snsVerdict.kind === "reject") {
      expect(snsVerdict.source).toBe("sns");
    }
  });

  it("passes clear field reporting, official announcements, and game articles without LLM", () => {
    const fieldVerdict = evaluateKotatsuByRules({
      title: "阪神ドラ２の馬場が自主トレを公開",
      body: "阪神のドラフト2位・馬場が27日、鳴尾浜球場で自主トレを公開し、報道陣の取材に応じた。",
    });
    expect(fieldVerdict.kind).toBe("pass");

    const contractVerdict = evaluateKotatsuByRules({
      title: "【阪神】中野拓夢が契約更改",
      body: "阪神の中野拓夢内野手が西宮市内の球団事務所で契約更改交渉に臨み、現状維持でサインした。",
    });
    expect(contractVerdict.kind).toBe("pass");

    const officialVerdict = evaluateKotatsuByRules({
      title: "【阪神】西勇輝氏がSA就任　来年1月1日付人事",
      body: "阪神は26日、来年1月1日付の球団人事を発表した。",
    });
    expect(officialVerdict.kind).toBe("pass");
  });

  it("routes mixed or indirect quote articles to ambiguous for LLM inspection", () => {
    const mixedVerdict = evaluateKotatsuByRules({
      title: "【阪神】高橋遥人が自主トレを公開",
      body: "阪神の高橋遥人投手が27日、鳴尾浜球場で自主トレを公開。報道陣の取材に応じ「YouTubeでメジャー投手の動画を見てフォームを研究している」と話した。",
    });
    expect(mixedVerdict.kind).toBe("ambiguous");

    const indirectVerdict = evaluateKotatsuByRules({
      title: "鳥谷敬氏「何でなんでしょうね～」オフにコーチ退団相次いだ阪神に苦笑い",
      body: "元阪神の鳥谷敬氏がオフのコーチ陣入れ替えについて言及し、苦笑いを浮かべた。",
    });
    expect(indirectVerdict.kind).toBe("ambiguous");
  });
});

describe("GeminiClient kotatsu classification", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("validates structured JSON response at boundary", () => {
    expect(
      parseKotatsuLlmResponse({
        verdict: "kotatsu",
        source: "tv",
        evidence: "テレビ番組出演発言の書き起こし",
      }),
    ).toEqual({
      verdict: "kotatsu",
      source: "tv",
      evidence: "テレビ番組出演発言の書き起こし",
    });

    expect(() =>
      parseKotatsuLlmResponse({ verdict: "maybe", source: "tv", evidence: "" }),
    ).toThrow(/Invalid kotatsu verdict/);
    expect(() => parseKotatsuLlmResponse("not-an-object")).toThrow();
  });

  it("calls gemini-3.5-flash-lite with truncated body and minimal thinkingConfig", async () => {
    let capturedUrl = "";
    let capturedBody = "";

    globalThis.fetch = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        verdict: "kotatsu",
                        source: "youtube",
                        evidence: "YouTube発言のまとめ記事",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
    ) as unknown as typeof fetch;

    const client = new GeminiClient("test-key");
    const longBody = "あ".repeat(2000);
    const result = await client.classifyKotatsu({
      media: "日刊スポーツ",
      title: "鳥谷敬氏、阪神を語る",
      content: longBody,
    });

    expect(client.kotatsuModel).toBe(DEFAULT_KOTATSU_MODEL);
    expect(capturedUrl).toContain(`/models/${DEFAULT_KOTATSU_MODEL}:generateContent`);
    const parsedRequest = JSON.parse(capturedBody) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
      generationConfig: {
        thinkingConfig: { thinkingLevel: string };
        responseMimeType: string;
      };
    };
    expect(parsedRequest.generationConfig.thinkingConfig.thinkingLevel).toBe("minimal");
    expect(parsedRequest.generationConfig.responseMimeType).toBe("application/json");
    expect(parsedRequest.contents[0].parts[0].text.length).toBeLessThan(950);
    expect(result).toEqual({
      verdict: "kotatsu",
      source: "youtube",
      evidence: "YouTube発言のまとめ記事",
    });
  });

  it("fails open when LLM throws an error", async () => {
    const onError = vi.fn();
    const decision = await resolveAmbiguousKotatsu({
      classifier: {
        classifyKotatsu: async () => {
          throw new Error("503 Service Unavailable");
        },
      },
      media: "日刊スポーツ",
      title: "テスト記事",
      body: "テスト本文",
      signals: ["weak_quote_style"],
      onError,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(decision.kind).toBe("allow");
    expect(decision.stage).toBe("fallback");
  });
});

describe("processAndNotifyItem kotatsu pipeline integration", () => {
  const originalFetch = globalThis.fetch;
  let tmpDir: string;
  let vectorDb: VectorStorage;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sportsnavi-kotatsu-"));
    vectorDb = new VectorStorage(path.join(tmpDir, "vectors.db"));
  });

  afterEach(() => {
    vectorDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("skips Stage 1 rejected kotatsu articles before embedding, LLM, and vector save", async () => {
    const gemini = new GeminiClient("dummy-key");
    const embedSpy = vi.spyOn(gemini, "generateEmbedding");
    const classifySpy = vi.spyOn(gemini, "classifyKotatsu");
    let discordCalls = 0;

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("discord.com")) {
        discordCalls++;
        return new Response("ok", { status: 200 });
      }
      return new Response(
        "<article id='uamods'><header><h1>【阪神】工藤泰成、朝日放送「おはよう朝日です」に生出演</h1></header><div><div><p>阪神の工藤泰成投手が26日、朝日放送の情報番組に生出演し、来季の抱負を語った。</p></div></div></article>",
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const item: NewsItem = {
      title: "【阪神】工藤泰成、朝日放送「おはよう朝日です」に生出演",
      credit: "スポーツ報知",
      url: "https://news.yahoo.co.jp/articles/kotatsu-stage1",
    };

    const notified = await processAndNotifyItem(
      item,
      "https://discord.com/api/webhooks/test",
      new Logger({ appName: "test" }),
      { gemini, vectorStorage: vectorDb, kotatsuFilterMode: "block" },
    );

    expect(notified).toBe(false);
    expect(embedSpy).not.toHaveBeenCalled();
    expect(classifySpy).not.toHaveBeenCalled();
    expect(discordCalls).toBe(0);
    expect(vectorDb.getRecentArticles(gemini.model)).toHaveLength(0);
  });

  it("does not pollute vector storage when Stage 2 LLM rejects an ambiguous kotatsu article", async () => {
    const gemini = new GeminiClient("dummy-key");
    vi.spyOn(gemini, "generateEmbedding").mockResolvedValue([1, 0, 0]);
    const classifySpy = vi
      .spyOn(gemini, "classifyKotatsu")
      .mockResolvedValueOnce({
        verdict: "kotatsu",
        source: "tv",
        evidence: "テレビ番組の発言切り取り",
      })
      .mockResolvedValueOnce({
        verdict: "reported",
        source: "field",
        evidence: "記者による現地取材",
      });

    let discordCalls = 0;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes("discord.com")) {
        discordCalls++;
        return new Response("ok", { status: 200 });
      }
      if (urlStr.includes("kotatsu-first")) {
        return new Response(
          "<article id='uamods'><header><h1>鳥谷敬氏「難しいんじゃないですか」阪神の来季予想</h1></header><div><div><p>元阪神の鳥谷敬氏が来季の阪神について言及した。</p></div></div></article>",
          { status: 200 },
        );
      }
      return new Response(
        "<article id='uamods'><header><h1>【阪神】高橋遥人が自主トレを公開</h1></header><div><div><p>阪神の高橋遥人投手が27日、鳴尾浜球場で自主トレを公開。報道陣の取材に応じ「YouTubeでフォーム研究している」と話した。</p></div></div></article>",
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const log = new Logger({ appName: "test" });

    const firstNotified = await processAndNotifyItem(
      {
        title: "鳥谷敬氏「難しいんじゃないですか」阪神の来季予想",
        credit: "日刊スポーツ",
        url: "https://news.yahoo.co.jp/articles/kotatsu-first",
      },
      "https://discord.com/api/webhooks/test",
      log,
      { gemini, vectorStorage: vectorDb, kotatsuFilterMode: "block" },
    );

    expect(firstNotified).toBe(false);
    expect(discordCalls).toBe(0);
    expect(vectorDb.getRecentArticles(gemini.model)).toHaveLength(0);

    const secondNotified = await processAndNotifyItem(
      {
        title: "【阪神】高橋遥人が自主トレを公開",
        credit: "デイリースポーツ",
        url: "https://news.yahoo.co.jp/articles/reported-second",
      },
      "https://discord.com/api/webhooks/test",
      log,
      { gemini, vectorStorage: vectorDb, kotatsuFilterMode: "block" },
    );

    expect(secondNotified).toBe(true);
    expect(classifySpy).toHaveBeenCalledTimes(2);
    expect(discordCalls).toBe(1);
    expect(vectorDb.getRecentArticles(gemini.model)).toHaveLength(1);
  });

  it("skips Stage 2 LLM when an ambiguous article is already a duplicate", async () => {
    const gemini = new GeminiClient("dummy-key");
    vi.spyOn(gemini, "generateEmbedding").mockResolvedValue([0, 1, 0]);
    const classifySpy = vi.spyOn(gemini, "classifyKotatsu");

    vectorDb.saveArticle({
      id: "existing-1",
      url: "https://news.yahoo.co.jp/articles/existing",
      title: "既存記事",
      media_name: "デイリースポーツ",
      vector: [0, 1, 0],
      timestamp: Date.now(),
      model: gemini.model,
    });

    globalThis.fetch = vi.fn(async () => {
      return new Response(
        "<article id='uamods'><header><h1>鳥谷敬氏「難しいんじゃないですか」阪神の来季予想</h1></header><div><div><p>元阪神の鳥谷敬氏が来季の阪神について言及した。</p></div></div></article>",
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const notified = await processAndNotifyItem(
      {
        title: "鳥谷敬氏「難しいんじゃないですか」阪神の来季予想",
        credit: "日刊スポーツ",
        url: "https://news.yahoo.co.jp/articles/dup-ambiguous",
      },
      "https://discord.com/api/webhooks/test",
      new Logger({ appName: "test" }),
      { gemini, vectorStorage: vectorDb, kotatsuFilterMode: "block" },
    );

    expect(notified).toBe(false);
    expect(classifySpy).not.toHaveBeenCalled();
  });

  it("notifies kotatsu articles in shadow mode while still recording decisions", async () => {
    const gemini = new GeminiClient("dummy-key");
    vi.spyOn(gemini, "generateEmbedding").mockResolvedValue([0.5, 0.5, 0]);
    let discordCalls = 0;

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("discord.com")) {
        discordCalls++;
        return new Response("ok", { status: 200 });
      }
      return new Response(
        "<article id='uamods'><header><h1>【阪神】工藤泰成、朝日放送「おはよう朝日です」に生出演</h1></header><div><div><p>阪神の工藤泰成投手が26日、朝日放送の情報番組に生出演した。</p></div></div></article>",
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const notified = await processAndNotifyItem(
      {
        title: "【阪神】工藤泰成、朝日放送「おはよう朝日です」に生出演",
        credit: "スポーツ報知",
        url: "https://news.yahoo.co.jp/articles/kotatsu-shadow",
      },
      "https://discord.com/api/webhooks/test",
      new Logger({ appName: "test" }),
      { gemini, vectorStorage: vectorDb, kotatsuFilterMode: "shadow" },
    );

    expect(notified).toBe(true);
    expect(discordCalls).toBe(1);
    expect(vectorDb.getRecentArticles(gemini.model)).toHaveLength(1);
  });
});
