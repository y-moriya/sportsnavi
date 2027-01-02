import { fetchWithRetry } from "./http.js";
import {
  KOTATSU_LLM_VERDICTS,
  KOTATSU_SOURCES,
  type KotatsuLlmClassifier,
  type KotatsuLlmResult,
} from "./kotatsu-filter.js";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const EMBEDDING_MODEL = "gemini-embedding-2";
const EMBEDDING_DIMENSIONS = 768;
export const DEFAULT_KOTATSU_MODEL = "gemini-3.5-flash-lite";

const KOTATSU_MAX_BODY_CHARS = 800;

const KOTATSU_SYSTEM_INSTRUCTION = [
  "あなたはスポーツニュース記事の取材形態を分類する判定器です。",
  "次の基準で verdict を判定し、JSON のみを返してください。",
  "- kotatsu: 記者が現場取材や直接インタビューをしておらず、テレビ番組・ラジオ番組・YouTube動画・SNS投稿での発言や投稿内容を視聴・閲覧して切り取っただけの記事（OBや解説者の番組発言まとめ、選手の番組出演やSNS投稿の書き起こしを含む）。",
  "- reported: 記者による現場取材、囲み取材、記者会見、試合取材、球団公式発表、イベント現場取材、データ分析記事。取材の受け答えの中で選手がテレビやYouTubeに言及しているだけの場合も reported とする。",
  "- 根拠が曖昧で一次取材の可能性がある場合は誤除外を避けるため reported にする。",
  "- evidence は判定理由を25文字以内の日本語で簡潔に記す。",
].join("\n");

const KOTATSU_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    verdict: { type: "STRING", enum: KOTATSU_LLM_VERDICTS },
    source: { type: "STRING", enum: KOTATSU_SOURCES },
    evidence: { type: "STRING" },
  },
  required: ["verdict", "source", "evidence"],
};

function oneOf<T extends string>(
  allowed: readonly T[],
  value: unknown,
  name: string,
): T {
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) {
    throw new Error(`Invalid kotatsu ${name}: ${String(value)}`);
  }
  return match;
}

export function parseKotatsuLlmResponse(raw: unknown): KotatsuLlmResult {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Kotatsu LLM response is not a JSON object");
  }
  const { verdict, source, evidence } = raw as Record<string, unknown>;
  if (typeof evidence !== "string") {
    throw new Error(`Invalid kotatsu evidence: ${String(evidence)}`);
  }
  return {
    verdict: oneOf(KOTATSU_LLM_VERDICTS, verdict, "verdict"),
    source: oneOf(KOTATSU_SOURCES, source, "source"),
    evidence: evidence.trim().slice(0, 60),
  };
}

export class GeminiClient implements KotatsuLlmClassifier {
  readonly model = EMBEDDING_MODEL;

  constructor(
    private readonly apiKey: string,
    readonly kotatsuModel = DEFAULT_KOTATSU_MODEL,
  ) {}

  async generateEmbedding(text: string): Promise<number[]> {
    const data = (await this.post(
      `${this.model}:embedContent`,
      {
        content: { parts: [{ text }] },
        outputDimensionality: EMBEDDING_DIMENSIONS,
      },
      3,
    )) as { embedding?: { values?: number[] } };

    const values = data.embedding?.values;
    if (!values) throw new Error("Gemini API returned no embedding values");
    return values;
  }

  async classifyKotatsu(input: {
    media: string;
    title: string;
    content: string;
  }): Promise<KotatsuLlmResult> {
    const body = input.content.slice(0, KOTATSU_MAX_BODY_CHARS);
    const prompt = `媒体: ${input.media}\nタイトル: ${input.title}\n本文冒頭:\n${body}`;

    const data = (await this.post(
      `${this.kotatsuModel}:generateContent`,
      {
        systemInstruction: { parts: [{ text: KOTATSU_SYSTEM_INSTRUCTION }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 120,
          thinkingConfig: { thinkingLevel: "minimal" },
          responseMimeType: "application/json",
          responseSchema: KOTATSU_RESPONSE_SCHEMA,
        },
      },
      2,
    )) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Gemini Kotatsu API returned no response text");
    return parseKotatsuLlmResponse(JSON.parse(text));
  }

  private async post(
    endpoint: string,
    body: unknown,
    retries: number,
  ): Promise<unknown> {
    const response = await fetchWithRetry(
      `${API_BASE}/${endpoint}?key=${this.apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { retries },
    );
    if (!response.ok) {
      throw new Error(
        `Gemini API Error: ${response.status} ${await response.text()}`,
      );
    }
    return response.json();
  }
}
