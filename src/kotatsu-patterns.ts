import type { KotatsuMediaSource } from "./kotatsu-filter.js";

/**
 * こたつ記事（番組や SNS での発言を書き起こしただけの記事）の判定に使うパターン。
 * 増やすときは、当てはまる表に1行足す。
 */

/** 番組や SNS が情報源だと分かる表現。label は除外したときのログに出る */
export const MEDIA_SOURCED_PATTERNS: ReadonlyArray<{
  source: KotatsuMediaSource;
  label: string;
  pattern: RegExp;
}> = [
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

/** 記者が現場で取材したと分かる表現 */
export const REPORTED_PATTERNS: readonly RegExp[] = [
  // 取材と会見
  /取材に応じ|報道陣の取材|報道陣に対し|報道陣を前に|囲み取材|記者会見|入団会見|引退会見|就任会見|会見を開き|会見し/,
  // 契約更改と球団発表
  /契約更改(?:交渉)?|球団(?:が|は)?発表|球団事務所|登録抹消|出場選手登録|ドラフト会議|人事(?:を|異動)|戦力外通告|入団が決まっ|就任が決まっ/,
  // 練習と試合の現場
  /自主トレを公開|練習を公開|ブルペン(?:入り|で)|シート打撃|紅白戦|オープン戦|春季キャンプ|秋季キャンプ|試合後|お立ち台|ヒーローインタビュー|甲子園(?:球場)?で|鳴尾浜(?:球場)?で|安芸(?:市)?で|宜野座(?:村)?で/,
  // イベントの現場
  /野球教室(?:に|で|へ)|トークショー(?:に|で|へ)|表彰式(?:に|で|へ)|ファン感謝デー|入寮/,
];

/** 番組や SNS に触れているが、それだけでは決められない表現。取材記事でも LLM に確かめる */
export const MEDIA_MENTION_PATTERNS: readonly RegExp[] = [
  /に出演|が登場/,
  /YouTube|ユーチューブ|テレビ|ラジオ|番組|生放送|配信された|チャンネル|インスタグラム|Instagram|インスタ|TikTok|ブログ/i,
];

/** 発言のまとめ記事に多い書き方。取材と分かる表現が無いときだけ LLM に確かめる */
export const QUOTE_STYLE_PATTERNS: readonly RegExp[] = [
  /氏「|氏が[^。\n]{0,20}(?:語っ|明かし|予想|苦笑い|言及)|秘話明かす|秘話を明かし/,
];
