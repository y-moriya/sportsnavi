import {
  MEDIA_MENTION_PATTERNS,
  MEDIA_SOURCED_PATTERNS,
  QUOTE_STYLE_PATTERNS,
  REPORTED_PATTERNS,
} from "./kotatsu-patterns.js";

export type KotatsuFilterMode = "block" | "shadow" | "off";

export type KotatsuMediaSource = "tv" | "radio" | "youtube" | "sns";

export const KOTATSU_SOURCES = [
  "tv",
  "radio",
  "youtube",
  "sns",
  "field",
  "official",
  "unknown",
] as const;
export type KotatsuSource = (typeof KOTATSU_SOURCES)[number];

export const KOTATSU_LLM_VERDICTS = ["kotatsu", "reported"] as const;

export interface KotatsuLlmResult {
  verdict: (typeof KOTATSU_LLM_VERDICTS)[number];
  source: KotatsuSource;
  evidence: string;
}

export interface KotatsuLlmClassifier {
  classifyKotatsu(input: {
    media: string;
    title: string;
    content: string;
  }): Promise<KotatsuLlmResult>;
}

export type KotatsuRuleVerdict =
  | { kind: "pass" }
  | { kind: "reject"; source: KotatsuMediaSource; reason: string }
  | { kind: "ambiguous" };

export type KotatsuDecision =
  | {
      kind: "allow" | "kotatsu";
      stage: "llm";
      source: KotatsuSource;
      reason: string;
    }
  | { kind: "allow"; stage: "fallback" };

const MEDIA_SOURCED_CHAR_LIMIT = 800;
const REPORTED_CHAR_LIMIT = 600;
const WEAK_SIGNAL_CHAR_LIMIT = 1000;

export function parseKotatsuFilterMode(
  raw: string | undefined,
): KotatsuFilterMode {
  const mode = raw?.trim().toLowerCase();
  return mode === "shadow" || mode === "off" ? mode : "block";
}

/**
 * 全文の先頭に付けた見出しと、末尾に付けた URL を取り除く
 */
function extractBody(fullContent: string, title: string): string {
  const body = fullContent.replace(/\n?<https?:\/\/[^>\s]+>\s*$/, "").trim();
  return title && body.startsWith(title)
    ? body.slice(title.length).trim()
    : body;
}

/**
 * 記事の冒頭に含まれる表現だけで判定する。決められない記事は ambiguous を返す
 */
export function evaluateKotatsuByRules(input: {
  title: string;
  body: string;
}): KotatsuRuleVerdict {
  const title = input.title.trim();
  const body = extractBody(input.body, title);
  const head = (limit: number) => `${title}\n${body.slice(0, limit)}`;
  const matchesAny = (patterns: readonly RegExp[], limit: number) => {
    const text = head(limit);
    return patterns.some((pattern) => pattern.test(text));
  };

  const mediaText = head(MEDIA_SOURCED_CHAR_LIMIT);
  const mediaSourced = MEDIA_SOURCED_PATTERNS.filter(({ pattern }) =>
    pattern.test(mediaText),
  );
  const isReported = matchesAny(REPORTED_PATTERNS, REPORTED_CHAR_LIMIT);

  if (mediaSourced.length > 0) {
    if (isReported) return { kind: "ambiguous" };
    return {
      kind: "reject",
      source: mediaSourced[0].source,
      reason: mediaSourced.map(({ label }) => label).join(","),
    };
  }
  if (matchesAny(MEDIA_MENTION_PATTERNS, WEAK_SIGNAL_CHAR_LIMIT)) {
    return { kind: "ambiguous" };
  }
  if (!isReported && matchesAny(QUOTE_STYLE_PATTERNS, WEAK_SIGNAL_CHAR_LIMIT)) {
    return { kind: "ambiguous" };
  }
  return { kind: "pass" };
}

/**
 * ルールで決められない記事を LLM で判定する。LLM が使えないときは通知する側に倒す
 */
export async function resolveAmbiguousKotatsu(options: {
  classifier?: KotatsuLlmClassifier;
  media: string;
  title: string;
  body: string;
  onError: (err: unknown) => void;
}): Promise<KotatsuDecision> {
  const { classifier, media, title, body, onError } = options;
  if (!classifier) return { kind: "allow", stage: "fallback" };

  try {
    const { verdict, source, evidence } = await classifier.classifyKotatsu({
      media,
      title,
      content: extractBody(body, title),
    });
    return {
      kind: verdict === "kotatsu" ? "kotatsu" : "allow",
      stage: "llm",
      source,
      reason: evidence,
    };
  } catch (err) {
    onError(err);
    return { kind: "allow", stage: "fallback" };
  }
}
