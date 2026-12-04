import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  VectorStorage,
  LEGACY_EMBEDDING_MODEL,
  cosineSimilarity,
  type StoredArticle,
} from "./vector-storage.js";

const TEST_MODEL = "gemini-embedding-2";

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

      const deletedCount = storage.cleanup(7 * 24 * 60 * 60 * 1000);
      expect(deletedCount).toBe(1);

      const remaining = storage.getRecentArticles(TEST_MODEL);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe("new-1");
    });

    it("isolates similarity search across embedding models", () => {
      storage.saveArticle({
        id: "legacy-1",
        url: "https://example.com/legacy-1",
        title: "旧モデル記事",
        media_name: "デイリースポーツ",
        vector: [1, 0, 0],
        timestamp: Date.now(),
        model: LEGACY_EMBEDDING_MODEL,
      });

      expect(storage.findMostSimilar([1, 0, 0], TEST_MODEL, 0.5)).toBeNull();

      const legacyMatch = storage.findMostSimilar(
        [1, 0, 0],
        LEGACY_EMBEDDING_MODEL,
        0.5,
      );
      expect(legacyMatch).not.toBeNull();
      expect(legacyMatch!.article.id).toBe("legacy-1");
    });

    it("migrates legacy DB without model column idempotently", () => {
      const legacyDbPath = path.join(tmpDir, "legacy-vectors.db");
      const rawDb = new Database(legacyDbPath);
      const now = Date.now();
      const expired = now - 10 * 24 * 60 * 60 * 1000;
      rawDb.exec(`
        CREATE TABLE article_vectors (
          id TEXT PRIMARY KEY,
          url TEXT NOT NULL,
          title TEXT NOT NULL,
          media_name TEXT NOT NULL,
          vector TEXT NOT NULL,
          timestamp INTEGER NOT NULL
        );
      `);
      const insert = rawDb.prepare(
        "INSERT INTO article_vectors (id, url, title, media_name, vector, timestamp) VALUES (?, ?, ?, ?, ?, ?)",
      );
      insert.run(
        "old-legacy",
        "https://example.com/old-legacy",
        "期限切れ旧記事",
        "デイリースポーツ",
        JSON.stringify([1, 0, 0]),
        expired,
      );
      insert.run(
        "fresh-legacy",
        "https://example.com/fresh-legacy",
        "直近旧記事",
        "デイリースポーツ",
        JSON.stringify([1, 0, 0]),
        now,
      );
      rawDb.close();

      const firstOpen = new VectorStorage(legacyDbPath);
      firstOpen.close();

      const secondOpen = new VectorStorage(legacyDbPath);
      try {
        expect(secondOpen.findMostSimilar([1, 0, 0], TEST_MODEL, 0.5)).toBeNull();

        const recentLegacy = secondOpen.getRecentArticles(LEGACY_EMBEDDING_MODEL);
        expect(recentLegacy).toHaveLength(1);
        expect(recentLegacy[0].id).toBe("fresh-legacy");
        expect(recentLegacy[0].model).toBe(LEGACY_EMBEDDING_MODEL);

        const deleted = secondOpen.cleanup(7 * 24 * 60 * 60 * 1000);
        expect(deleted).toBe(1);
      } finally {
        secondOpen.close();
      }
    });
  });
});
