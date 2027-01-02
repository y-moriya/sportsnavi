import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  VectorStorage,
  cosineSimilarity,
  type StoredArticle,
} from "./vector-storage.js";

const TEST_MODEL = "gemini-embedding-2";
const OTHER_MODEL = "gemini-embedding-001";

describe("VectorStorage", () => {
  let tmpDir: string;
  let dbPath: string;
  let storage: VectorStorage;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vector-test-"));
    dbPath = path.join(tmpDir, "vectors.db");
    storage = new VectorStorage(dbPath);
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("cosineSimilarity", () => {
    it("computes similarity correctly", () => {
      expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
      expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 5);
      expect(cosineSimilarity([], [])).toBe(0);
    });
  });

  describe("SQLite persistence and vector search", () => {
    it("saves and finds most similar article", () => {
      const article: StoredArticle = {
        id: "art-1",
        url: "https://example.com/1",
        title: "阪神タイガースの勝利",
        media_name: "デイリースポーツ",
        vector: [0.99, 0.05, 0],
        timestamp: Date.now(),
        model: TEST_MODEL,
      };

      storage.saveArticle(article);

      const match = storage.findMostSimilar([1, 0, 0], TEST_MODEL, 0.8);
      expect(match).not.toBeNull();
      expect(match!.article.id).toBe("art-1");
      expect(match!.score).toBeGreaterThan(0.95);
    });

    it("returns null when similarity is below threshold", () => {
      const article: StoredArticle = {
        id: "art-2",
        url: "https://example.com/2",
        title: "別チームの話題",
        media_name: "デイリースポーツ",
        vector: [0, 1, 0],
        timestamp: Date.now(),
        model: TEST_MODEL,
      };

      storage.saveArticle(article);

      const match = storage.findMostSimilar([1, 0, 0], TEST_MODEL, 0.8);
      expect(match).toBeNull();
    });

    it("cleans up expired articles", () => {
      const oldTime = Date.now() - 10 * 24 * 60 * 60 * 1000;
      storage.saveArticle({
        id: "old-1",
        url: "https://example.com/old",
        title: "古い記事",
        media_name: "デイリースポーツ",
        vector: [1, 0, 0],
        timestamp: oldTime,
        model: TEST_MODEL,
      });

      storage.saveArticle({
        id: "new-1",
        url: "https://example.com/new",
        title: "新しい記事",
        media_name: "デイリースポーツ",
        vector: [1, 0, 0],
        timestamp: Date.now(),
        model: TEST_MODEL,
      });

      const deletedCount = storage.cleanup();
      expect(deletedCount).toBe(1);

      const remaining = storage.getRecentArticles(TEST_MODEL);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe("new-1");
    });

    it("reports only unregistered URLs until their retention expires", () => {
      const hour = 60 * 60 * 1000;
      const items = [{ url: "expired" }, { url: "recent" }, { url: "new" }];
      storage.registerUrl("expired", Date.now() - 50 * hour);
      storage.registerUrl("recent", Date.now() - 47 * hour);
      expect(storage.filterUnregistered(items)).toEqual([{ url: "new" }]);

      storage.cleanup();
      expect(storage.filterUnregistered(items)).toEqual([
        { url: "expired" },
        { url: "new" },
      ]);
    });

    it("isolates similarity search across embedding models", () => {
      storage.saveArticle({
        id: "legacy-1",
        url: "https://example.com/legacy-1",
        title: "旧モデル記事",
        media_name: "デイリースポーツ",
        vector: [1, 0, 0],
        timestamp: Date.now(),
        model: OTHER_MODEL,
      });

      expect(storage.findMostSimilar([1, 0, 0], TEST_MODEL, 0.5)).toBeNull();

      const legacyMatch = storage.findMostSimilar([1, 0, 0], OTHER_MODEL, 0.5);
      expect(legacyMatch).not.toBeNull();
      expect(legacyMatch!.article.id).toBe("legacy-1");
    });
  });
});
