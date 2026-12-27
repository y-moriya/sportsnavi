import { fetchWithRetry } from "./http.js";
import type { KotatsuLlmResult, KotatsuSource } from "./kotatsu-filter.js";

export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-2";
export const DEFAULT_KOTATSU_MODEL = "gemini-3.5-flash-lite";

const KOTATSU_MAX_BODY_CHARS = 800;

const VALID_KOTATSU_VERDICTS = new Set<string>(["kotatsu", "reported"]);
const VALID_KOTATSU_SOURCES = new Set<string>([
  "tv",
  "radio",
  "youtube",
  "sns",
  "field",
  "official",
  "unknown",
]);

const KOTATSU_SYSTEM_INSTRUCTION = [
  "あなたはスポーツニュース記事の取材形態を分類する判定器です。",
  "次の基準で verdict を判定し、JSON のみを返してください。",
  "- kotatsu: 記者が現場取材や直接インタビューをしておらず、テレビ番組・ラジオ番組・YouTube動画・SNS投稿での発言や投稿内容を視聴・閲覧して切り取っただけの記事（OBや解説者の番組発言まとめ、選手の番組出演やSNS投稿の書き起こしを含む）。",
  "- reported: 記者による現場取材、囲み取材、記者会見、試合取材、球団公式発表、イベント現場取材、データ分析記事。取材の受け答えの中で選手がテレビやYouTubeに言及しているだけの場合も reported とする。",
  "- 根拠が曖昧で一次取材の可能性がある場合は誤除外を避けるため reported にする。",
  "- evidence は判定理由を25文字以内の日本語で簡潔に記す。",
].join("\n");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseKotatsuLlmResponse(raw: unknown): KotatsuLlmResult {
  if (!isRecord(raw)) {
    throw new Error("Kotatsu LLM response is not a JSON object");
  }

  const { verdict, source, evidence } = raw;
  if (typeof verdict !== "string" || !VALID_KOTATSU_VERDICTS.has(verdict)) {
    throw new Error(`Invalid kotatsu verdict: ${String(verdict)}`);
  }
  if (typeof source !== "string" || !VALID_KOTATSU_SOURCES.has(source)) {
    throw new Error(`Invalid kotatsu source: ${String(source)}`);
  }
  if (typeof evidence !== "string") {
    throw new Error(`Invalid kotatsu evidence: ${String(evidence)}`);
  }

  return {
    verdict: verdict as KotatsuLlmResult["verdict"],
    source: source as KotatsuSource,
    evidence: evidence.trim().slice(0, 60),
  };
}

export interface GeminiClientOptions {
  embeddingModel?: string;
  kotatsuModel?: string;
}

export class GeminiClient {
  readonly model: string;
  readonly kotatsuModel: string;
  private apiKey: string;
  private baseUrl: string;
  private kotatsuBaseUrl: string;

  constructor(apiKey: string, options: GeminiClientOptions = {}) {
    const embeddingModel = options.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
    const kotatsuModel = options.kotatsuModel ?? DEFAULT_KOTATSU_MODEL;
    this.apiKey = apiKey;
    this.model = embeddingModel;
    this.kotatsuModel = kotatsuModel;
    this.baseUrl = `https://generativelanguage.googleapis.com/v1beta/models/${embeddingModel}:embedContent`;
    this.kotatsuBaseUrl = `https://generativelanguage.googleapis.com/v1beta/models/${kotatsuModel}:generateContent`;
  }

  /**
   * テキストの埋め込みベクトル（768次元）を生成
   */
  async generateEmbedding(text: string): Promise<number[]> {
    if (!this.apiKey) {
      throw new Error("GEMINI_API_KEY is not configured");
    }

    const url = `${this.baseUrl}?key=${this.apiKey}`;
    const response = await fetchWithRetry(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: {
            parts: [{ text }],
          },
          outputDimensionality: 768,
        }),
      },
      {
        timeoutMs: 10_000,
        retries: 3,
        label: "Gemini embedding",
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini API Error: ${response.status} ${errorText}`);
    }

    const data = (await response.json()) as {
      embedding?: { values?: number[] };
    };

    if (!data.embedding?.values) {
      throw new Error("Gemini API returned no embedding values");
    }

    return data.embedding.values;
  }

  async classifyKotatsu(input: {
    media: string;
    title: string;
    content: string;
  }): Promise<KotatsuLlmResult> {
    if (!this.apiKey) {
      throw new Error("GEMINI_API_KEY is not configured");
    }

    const truncatedBody = input.content.slice(0, KOTATSU_MAX_BODY_CHARS);
    const prompt = `媒体: ${input.media}\nタイトル: ${input.title}\n本文冒頭:\n${truncatedBody}`;
    const url = `${this.kotatsuBaseUrl}?key=${this.apiKey}`;

    const response = await fetchWithRetry(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: KOTATSU_SYSTEM_INSTRUCTION }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 120,
            thinkingConfig: { thinkingLevel: "minimal" },
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                verdict: { type: "STRING", enum: ["kotatsu", "reported"] },
                source: {
                  type: "STRING",
                  enum: [
                    "tv",
                    "radio",
                    "youtube",
                    "sns",
                    "field",
                    "official",
                    "unknown",
                  ],
                },
                evidence: { type: "STRING" },
              },
              required: ["verdict", "source", "evidence"],
            },
          },
        }),
      },
      {
        timeoutMs: 10_000,
        retries: 2,
        label: "Gemini kotatsu classification",
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini Kotatsu API Error: ${response.status} ${errorText}`);
    }

    const data: unknown = await response.json();
    const text = extractCandidateText(data);
    if (!text) {
      throw new Error("Gemini Kotatsu API returned no response text");
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch (err) {
      throw new Error(`Gemini Kotatsu API returned invalid JSON: ${String(err)}`);
    }

    return parseKotatsuLlmResponse(parsedJson);
  }
}

function extractCandidateText(data: unknown): string | undefined {
  if (!isRecord(data) || !Array.isArray(data.candidates)) {
    return undefined;
  }
  const firstCandidate = data.candidates[0];
  if (!isRecord(firstCandidate) || !isRecord(firstCandidate.content)) {
    return undefined;
  }
  const parts = firstCandidate.content.parts;
  if (!Array.isArray(parts)) {
    return undefined;
  }
  const firstPart = parts[0];
  if (!isRecord(firstPart) || typeof firstPart.text !== "string") {
    return undefined;
  }
  return firstPart.text;
}
