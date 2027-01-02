import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const HOUR_MS = 60 * 60 * 1000;
const VECTOR_RETENTION_MS = 7 * 24 * HOUR_MS;
const URL_RETENTION_MS = 48 * HOUR_MS;

type Vector = ArrayLike<number>;

export interface StoredArticle {
  id: string;
  url: string;
  title: string;
  media_name: string;
  vector: Vector;
  timestamp: number;
  model: string;
}

function serializeVector(vector: Vector): Buffer {
  return Buffer.from(Float32Array.from(vector).buffer);
}

function deserializeVector(raw: Buffer): Float32Array {
  return new Float32Array(
    raw.buffer,
    raw.byteOffset,
    raw.byteLength / Float32Array.BYTES_PER_ELEMENT,
  );
}

export function cosineSimilarity(a: Vector, b: Vector): number {
  if (a.length !== b.length) return 0;

  let dotProduct = 0;
  let normSqA = 0;
  let normSqB = 0;
  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normSqA += a[i] * a[i];
    normSqB += b[i] * b[i];
  }
  if (normSqA === 0 || normSqB === 0) return 0;

  return dotProduct / (Math.sqrt(normSqA) * Math.sqrt(normSqB));
}

/**
 * 通知済み URL と、重複判定に使う記事ベクトルを保存する SQLite ストレージ
 */
export class VectorStorage {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS article_vectors (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        media_name TEXT NOT NULL,
        vector BLOB NOT NULL,
        timestamp INTEGER NOT NULL,
        model TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_article_vectors_timestamp ON article_vectors(timestamp);
      CREATE INDEX IF NOT EXISTS idx_article_vectors_model_timestamp ON article_vectors(model, timestamp);

      CREATE TABLE IF NOT EXISTS url_history (
        url TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_url_history_timestamp ON url_history(timestamp);
    `);
  }

  saveArticle(article: StoredArticle): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO article_vectors (id, url, title, media_name, vector, timestamp, model)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        article.id,
        article.url,
        article.title,
        article.media_name,
        serializeVector(article.vector),
        article.timestamp,
        article.model,
      );
  }

  /**
   * 保持期間内の記事を新しい順に返す
   */
  getRecentArticles(model: string): StoredArticle[] {
    const rows = this.db
      .prepare(
        `SELECT id, url, title, media_name, vector, timestamp, model
         FROM article_vectors
         WHERE model = ? AND timestamp >= ?
         ORDER BY timestamp DESC`,
      )
      .all(model, Date.now() - VECTOR_RETENTION_MS) as Array<
      StoredArticle & { vector: Buffer }
    >;

    return rows.map((row) => ({
      ...row,
      vector: deserializeVector(row.vector),
    }));
  }

  /**
   * しきい値以上で最も似ている記事を返す
   */
  findMostSimilar(
    queryVector: Vector,
    model: string,
    threshold: number,
  ): { article: StoredArticle; score: number } | null {
    let best: { article: StoredArticle; score: number } | null = null;
    for (const article of this.getRecentArticles(model)) {
      const score = cosineSimilarity(queryVector, article.vector);
      if (score >= threshold && (!best || score > best.score)) {
        best = { article, score };
      }
    }
    return best;
  }

  registerUrl(url: string, timestamp = Date.now()): void {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO url_history (url, timestamp) VALUES (?, ?)",
      )
      .run(url, timestamp);
  }

  filterUnregistered<T extends { url: string }>(items: T[]): T[] {
    const isRegistered = this.db
      .prepare("SELECT 1 FROM url_history WHERE url = ?")
      .pluck();
    return items.filter((item) => !isRegistered.get(item.url));
  }

  /**
   * 保持期間を過ぎたデータを消し、消した記事ベクトルの件数を返す
   */
  cleanup(): number {
    const now = Date.now();
    this.db
      .prepare("DELETE FROM url_history WHERE timestamp < ?")
      .run(now - URL_RETENTION_MS);
    return this.db
      .prepare("DELETE FROM article_vectors WHERE timestamp < ?")
      .run(now - VECTOR_RETENTION_MS).changes;
  }

  close(): void {
    this.db.close();
  }
}
