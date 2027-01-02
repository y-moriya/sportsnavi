// slim は HTML の解析を htmlparser2 だけで行う。通常版より読み込みが約 90ms 速い
import * as cheerio from "cheerio/slim";
import { normalizeNewlines } from "./text.js";
import type { NewsItem } from "./types.js";

/** 行頭の【…】の中身がどれかに一致したら、写真の説明や関連リンクとみなして行ごと消す */
const REMOVED_TAG_PATTERNS: readonly RegExp[] = [
  /^(?:写真|フォト|連続写真|秘蔵写真|報道写真)(?:あり|を見る|見る|一覧|特集|まとめ|ギャラリー|ニュース)?$/i,
  /^(?:写真|フォト|連続写真)[・:：\s]/i,
  /^(?:動画|映像|ビデオ|ムービー|音声)(?:あり|を見る|見る|一覧|特集|まとめ|配信|中継)?$/i,
  /^(?:動画|映像|ビデオ)[・:：\s]/i,
  /^(?:イラスト|画像|図表|グラフ|チャート|インフォグラフィック|マップ|地図|図解|図版)(?:あり|を見る|見る|一覧)?$/i,
  /^図$/,
  /^(?:イラスト|画像|図表)[・:：\s]/i,
  /^関連(?:記事|写真|動画|画像|リンク|情報)(?:はこちら)?$/,
  /^過去(?:記事|ニュース)$/,
  /^(?:外部サイト|外部リンク)$/,
  /^(?:SNS|Twitter|ツイッター|Instagram|インスタ(?:グラム)?|YouTube|ユーチューブ|TikTok|ティックトック|Facebook|フェイスブック|X)$/i,
  /^(?:photos?|videos?|movies?|images?|illustrations?|graphics?|charts?|maps?)$/i,
  /^(?:.+リーグ)?順位表$/,
  /^一覧$/,
  /^まとめ$/,
];

function shouldRemoveBracketLine(line: string): boolean {
  const tag = line.trim().match(/^【([^】]+)】/)?.[1].trim();
  return (
    tag !== undefined &&
    REMOVED_TAG_PATTERNS.some((pattern) => pattern.test(tag))
  );
}

/**
 * 写真・動画・メディアキャプション行を除去（見出しや本文ブラケットは保持）
 */
export function filterPhotoLines(text: string): string {
  const lines = text.split("\n");
  const filteredLines = lines
    .map((line) => line.replace(/^[ \t]+|[ \t]+$/g, ""))
    .filter((line) => !shouldRemoveBracketLine(line));
  return filteredLines.join("\n");
}

/**
 * スポーツナビのニュース一覧HTMLをパース
 */
export function parseNewsListHtml(html: string): NewsItem[] {
  const $ = cheerio.load(html);
  const items: NewsItem[] = [];

  $(".cm-timeLine__item").each((_, el) => {
    const title = $(el).find(".cm-timeLine__itemTitle").text().trim();
    const credit = $(el).find(".cm-timeLine__itemCredit").text().trim();
    const url = $(el).find("a.cm-timeLine__itemArticleLink").attr("href")?.trim();

    if (title && credit && url) {
      items.push({ title, credit, url });
    }
  });

  return items;
}

/**
 * 記事詳細ページからタイトル、本文、自記事の次ページ存在有無を抽出
 */
export function parseArticleHtml(
  html: string,
  pageNumber = 1,
  articleBaseUrl = "",
): { title: string; body: string; hasNextPage: boolean } {
  const $ = cheerio.load(html);

  // 自記事の次ページリンク判定
  const articleIdMatch = articleBaseUrl.match(/articles\/([a-zA-Z0-9]+)/);
  const articleId = articleIdMatch ? articleIdMatch[1] : "";
  const nextPageNumber = pageNumber + 1;

  let hasNextPage = false;
  $(`a[href*="page=${nextPageNumber}"]`).each((_, el) => {
    const href = $(el).attr("href");
    if (href) {
      if (!articleId || href.includes(articleId)) {
        hasNextPage = true;
        return false;
      }
    }
  });

  // タイトル抽出
  const title = $(
    "article#uamods > header > h1, article#uamods-article > div > header > h1, article header h1",
  )
    .first()
    .text()
    .trim();

  // 写真・メディア関連リンクを DOM から除去
  $("article a, div a").each((_, el) => {
    const linkText = $(el).text().trim();
    if (shouldRemoveBracketLine(linkText)) {
      $(el).remove();
    }
  });

  // <br> タグを改行文字に置換（段落内改行および写真リンク前後の改行を復元）
  $("br").replaceWith("\n");

  // 本文抽出
  const paragraphs: string[] = [];
  const pageRegex = /\d+\/\d+ページ/;

  let $paragraphs = $(
    "article#uamods > div > div > p, article#uamods-article > div > section > div > p",
  );

  if ($paragraphs.length === 0) {
    $paragraphs = $(
      "article#uamods > div > div > *, article#uamods-article > div > section > div > *",
    );
  }

  if ($paragraphs.length === 0) {
    $paragraphs = $("article p");
  }

  $paragraphs.each((_, el) => {
    const rawText = $(el).text();
    const filteredText = filterPhotoLines(rawText).trim();
    if (filteredText.length > 0 && !pageRegex.test(filteredText)) {
      paragraphs.push(filteredText);
    }
  });

  const body = normalizeNewlines(paragraphs.join("\n"));

  return { title, body, hasNextPage };
}
