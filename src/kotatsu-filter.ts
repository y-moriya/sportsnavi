export type KotatsuFilterMode = "block" | "shadow" | "off";

export type KotatsuMediaSource = "tv" | "radio" | "youtube" | "sns";

export type KotatsuSource = KotatsuMediaSource | "field" | "official" | "unknown";

export type KotatsuRuleVerdict =
  | { kind: "pass"; reason: string }
  | { kind: "reject"; reason: string; source: KotatsuMediaSource }
  | { kind: "ambiguous"; signals: string[] };

export interface KotatsuLlmResult {
  verdict: "kotatsu" | "reported";
  source: KotatsuSource;
  evidence: string;
}

export type KotatsuDecision =
  | {
      kind: "allow";
      stage: "off" | "rule" | "llm" | "fallback";
      source: KotatsuSource;
      reason: string;
    }
  | {
      kind: "kotatsu";
      stage: "rule" | "llm";
      source: KotatsuSource;
      reason: string;
    };

export interface KotatsuArticleInput {
  title: string;
  body: string;
}

export interface KotatsuLlmClassifier {
  classifyKotatsu(input: {
    media: string;
    title: string;
    content: string;
  }): Promise<KotatsuLlmResult>;
}

interface StrongKotatsuPattern {
  readonly source: KotatsuMediaSource;
  readonly label: string;
  readonly pattern: RegExp;
}

interface NamedPattern {
  readonly label: string;
  readonly pattern: RegExp;
}

const STRONG_KOTATSU_CHAR_LIMIT = 800;
const STRONG_REPORTED_CHAR_LIMIT = 600;
const WEAK_SIGNAL_CHAR_LIMIT = 1000;

const STRONG_KOTATSU_PATTERNS: readonly StrongKotatsuPattern[] = [
  {
    source: "radio",
    label: "radio_appearance",
    pattern:
      /ラジオ(?:番組)?(?:に|へ)(?:生)?出演|(?:ニッポン放送|文化放送|TBSラジオ|MBSラジオ|ABCラジオ|ラジオ大阪|ラジオ関西)[^。\n]{0,30}(?:に|へ)(?:生)?出演/,
  },
  {
    source: "radio",
    label: "radio_comment",
    pattern: /ラジオ(?:番組)?で(?:明かし|語っ|発言|振り返っ|言及|告白し)/,
  },
  {
    source: "youtube",
    label: "youtube_channel_post",
    pattern:
      /(?:公式|自身の)?(?:YouTube|ユーチューブ)(?:チャンネル)?(?:を|に|へ|で)(?:更新|出演|公開|配信|登場|明かし|語っ|発言|振り返っ)/i,
  },
  {
    source: "youtube",
    label: "youtube_video_post",
    pattern: /(?:YouTube|ユーチューブ)動画(?:を|に|で)(?:公開|更新|投稿|配信)/i,
  },
  {
    source: "sns",
    label: "sns_post_update",
    pattern:
      /(?:公式|自身の)?(?:インスタグラム|Instagram|インスタ|TikTok|ティックトック|ブログ)(?:を|に|で)(?:更新|投稿|配信|公開|明かし)/i,
  },
  {
    source: "sns",
    label: "sns_insta_live",
    pattern: /インスタライブ(?:で|を|に)/,
  },
  {
    source: "sns",
    label: "sns_own_x_update",
    pattern: /自身の(?:X|Ｘ|ツイッター)(?:（[^）]*）)?(?:を|に|で)(?:更新|投稿)/,
  },
  {
    source: "tv",
    label: "tv_live_appearance",
    pattern: /に生出演/,
  },
  {
    source: "tv",
    label: "tv_station_appearance",
    pattern:
      /(?:朝日放送|ABCテレビ|読売テレビ|関西テレビ|カンテレ|毎日放送|MBSテレビ|サンテレビ|テレビ大阪|KBS京都|GAORA|スカイ・?A|フジテレビ|日本テレビ|日テレ|TBS|テレビ朝日|テレ朝|テレビ東京|テレ東|NHK|BS[0-9０-９]*|CS)[^。\n]{0,40}(?:に|へ)(?:生)?出演/,
  },
  {
    source: "tv",
    label: "tv_program_appearance",
    pattern:
      /(?:テレビ|TV|ＴＶ)(?:番組)?(?:に|へ)(?:生)?出演|番組(?:（[^）]*）)?(?:に|へ)(?:生)?出演|放送の[^。\n]{0,30}(?:に|へ)(?:生)?出演/,
  },
  {
    source: "tv",
    label: "tv_station_comment",
    pattern:
      /(?:テレビ|TV|ＴＶ|番組)で(?:明かし|語っ|発言|振り返っ|言及|予想し|告白し)/,
  },
];

const STRONG_REPORTED_PATTERNS: readonly NamedPattern[] = [
  {
    label: "press_interview",
    pattern:
      /取材に応じ|報道陣の取材|報道陣に対し|報道陣を前に|囲み取材|記者会見|入団会見|引退会見|就任会見|会見を開き|会見し/,
  },
  {
    label: "contract_or_official",
    pattern:
      /契約更改(?:交渉)?|球団(?:が|は)?発表|球団事務所|登録抹消|出場選手登録|ドラフト会議|人事(?:を|異動)|戦力外通告|入団が決まっ|就任が決まっ/,
  },
  {
    label: "field_training_or_game",
    pattern:
      /自主トレを公開|練習を公開|ブルペン(?:入り|で)|シート打撃|紅白戦|オープン戦|春季キャンプ|秋季キャンプ|試合後|お立ち台|ヒーローインタビュー|甲子園(?:球場)?で|鳴尾浜(?:球場)?で|安芸(?:市)?で|宜野座(?:村)?で/,
  },
  {
    label: "on_site_event",
    pattern:
      /野球教室(?:に|で|へ)|トークショー(?:に|で|へ)|表彰式(?:に|で|へ)|ファン感謝デー|入寮/,
  },
];

const WEAK_KOTATSU_PATTERNS: readonly NamedPattern[] = [
  { label: "weak_appearance", pattern: /に出演|が登場/ },
  {
    label: "weak_media_mention",
    pattern:
      /YouTube|ユーチューブ|テレビ|ラジオ|番組|生放送|配信された|チャンネル|インスタグラム|Instagram|インスタ|TikTok|ブログ/i,
  },
  {
    label: "weak_quote_style",
    pattern: /氏「|氏が[^。\n]{0,20}(?:語っ|明かし|予想|苦笑い|言及)|秘話明かす|秘話を明かし/,
  },
];

const VALID_KOTATSU_MODES = new Set<string>(["block", "shadow", "off"]);

export function parseKotatsuFilterMode(raw: string | undefined): KotatsuFilterMode {
  const normalized = raw?.trim().toLowerCase();
  if (normalized && VALID_KOTATSU_MODES.has(normalized)) {
    return normalized as KotatsuFilterMode;
  }
  return "block";
}

export function stripArticleScaffold(rawText: string, title: string): string {
  const withoutTrailingUrl = rawText.replace(/\n?<https?:\/\/[^>\s]+>\s*$/, "").trim();
  if (title && withoutTrailingUrl.startsWith(title)) {
    return withoutTrailingUrl.slice(title.length).trim();
  }
  return withoutTrailingUrl;
}

export function evaluateKotatsuByRules(
  input: KotatsuArticleInput,
): KotatsuRuleVerdict {
  const title = input.title.trim();
  const body = stripArticleScaffold(input.body, title);

  const kotatsuWindow = `${title}\n${body.slice(0, STRONG_KOTATSU_CHAR_LIMIT)}`;
  const reportedWindow = `${title}\n${body.slice(0, STRONG_REPORTED_CHAR_LIMIT)}`;
  const weakWindow = `${title}\n${body.slice(0, WEAK_SIGNAL_CHAR_LIMIT)}`;

  const kotatsuMatches = STRONG_KOTATSU_PATTERNS.filter((entry) =>
    entry.pattern.test(kotatsuWindow),
  );
  const reportedMatches = STRONG_REPORTED_PATTERNS.filter((entry) =>
    entry.pattern.test(reportedWindow),
  );
  const weakMatches = WEAK_KOTATSU_PATTERNS.filter((entry) =>
    entry.pattern.test(weakWindow),
  );

  if (kotatsuMatches.length > 0 && reportedMatches.length === 0) {
    return {
      kind: "reject",
      source: kotatsuMatches[0].source,
      reason: kotatsuMatches.map((m) => m.label).join(","),
    };
  }

  if (kotatsuMatches.length > 0 && reportedMatches.length > 0) {
    return {
      kind: "ambiguous",
      signals: [
        ...kotatsuMatches.map((m) => m.label),
        ...reportedMatches.map((m) => m.label),
      ],
    };
  }

  if (reportedMatches.length > 0) {
    const hasMediaWeakSignal = weakMatches.some(
      (m) => m.label === "weak_appearance" || m.label === "weak_media_mention",
    );
    if (hasMediaWeakSignal) {
      return {
        kind: "ambiguous",
        signals: [
          ...reportedMatches.map((m) => m.label),
          ...weakMatches.map((m) => m.label),
        ],
      };
    }
    return {
      kind: "pass",
      reason: reportedMatches.map((m) => m.label).join(","),
    };
  }

  if (weakMatches.length > 0) {
    return {
      kind: "ambiguous",
      signals: weakMatches.map((m) => m.label),
    };
  }

  return { kind: "pass", reason: "no_kotatsu_signals" };
}

export async function resolveAmbiguousKotatsu(options: {
  classifier?: KotatsuLlmClassifier;
  media: string;
  title: string;
  body: string;
  signals: string[];
  onError?: (err: unknown) => void;
}): Promise<KotatsuDecision> {
  const { classifier, media, title, body, signals, onError } = options;
  if (!classifier) {
    return {
      kind: "allow",
      stage: "fallback",
      source: "unknown",
      reason: `llm_unavailable:${signals.join(",")}`,
    };
  }

  try {
    const cleanedBody = stripArticleScaffold(body, title);
    const result = await classifier.classifyKotatsu({
      media,
      title,
      content: cleanedBody,
    });
    if (result.verdict === "kotatsu") {
      return {
        kind: "kotatsu",
        stage: "llm",
        source: result.source,
        reason: result.evidence,
      };
    }
    return {
      kind: "allow",
      stage: "llm",
      source: result.source,
      reason: result.evidence,
    };
  } catch (err) {
    onError?.(err);
    return {
      kind: "allow",
      stage: "fallback",
      source: "unknown",
      reason: "llm_error_fail_open",
    };
  }
}
