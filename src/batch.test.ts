import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBatch } from "./batch.js";

const listHtml = (ids: string[]) =>
  ids
    .map(
      (id) => `
      <div class="cm-timeLine__item">
        <a class="cm-timeLine__itemArticleLink" href="https://news.yahoo.co.jp/articles/${id}">
          <h2 class="cm-timeLine__itemTitle">阪神の記事${id}</h2>
        </a>
        <span class="cm-timeLine__itemCredit">デイリースポーツ</span>
      </div>`,
    )
    .join("");

const articleHtml = (body: string) =>
  `<article id="uamods"><header><h1>阪神の記事</h1></header><div><div><p>${body}</p></div></div></article>`;

describe("runBatch", () => {
  let dir: string;
  let cronLog: string;
  let sent: string[];
  let listed: string[];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "batch-test-"));
    cronLog = path.join(dir, "cron.log");
    sent = [];
    listed = [];
    vi.stubEnv("DATA_DIR", dir);
    vi.stubEnv("CRON_LOG_PATH", cronLog);
    vi.stubEnv("WEBHOOK_URL", "https://discord.com/api/webhooks/dummy");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("NOTIFY_INTERVAL_MS", "0");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("discord.com")) {
          sent.push(JSON.parse(String(init?.body)).content);
          return new Response("ok");
        }
        if (url.includes("sports.yahoo.co.jp")) {
          return new Response(listHtml(listed));
        }
        const id = url.match(/articles\/(\w+)/)?.[1];
        return new Response(
          articleHtml(id === "ng" ? "川藤氏が語った。" : `本文${id}。`),
        );
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("notifies each new article once, at most five per run", async () => {
    listed = ["a1", "a2", "a3", "a4", "a5", "a6"];
    await runBatch();
    expect(sent).toHaveLength(5);
    await runBatch();
    expect(sent).toHaveLength(6);
    await runBatch();
    expect(sent).toHaveLength(6);
    expect(sent[5]).toContain("本文a6。");
  });

  it("drops articles that contain a keyword from rules/ng-keyword.txt", async () => {
    listed = ["ng", "ok"];
    await runBatch();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("本文ok。");
  });

  it("skips the run while another one holds the lock", async () => {
    listed = ["a1"];
    fs.writeFileSync(
      path.join(dir, "process.lock"),
      JSON.stringify({ pid: 1, timestamp: Date.now() }),
    );
    await runBatch();
    expect(sent).toHaveLength(0);
  });

  it("rotates an oversized cron.log", async () => {
    vi.stubEnv("MAX_LOG_SIZE_BYTES", "200");
    fs.writeFileSync(cronLog, "A".repeat(500));
    await runBatch();
    expect(fs.readFileSync(`${cronLog}.1`, "utf-8")).toBe("A".repeat(500));
    expect(fs.statSync(cronLog).size).toBe(0);
  });
});
