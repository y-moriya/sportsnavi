import { fetchWithRetry, logRetries } from "./http.js";
import type { Logger } from "./logger.js";
import { parseArticleHtml, parseNewsListHtml } from "./parser.js";
import { normalizeNewlines } from "./text.js";
import type { Article, NewsItem } from "./types.js";

const NEWS_LIST_URL =
  "https://sports.yahoo.co.jp/list/news/npb?genre=npb&team=5";
const MAX_ARTICLE_PAGES = 5;

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
  "Sec-CH-UA":
    '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  "Sec-CH-UA-Mobile": "?0",
  "Sec-CH-UA-Platform": '"Windows"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

/**
 * HTML を取得する。失敗したときは警告を記録して null を返す
 */
async function fetchHtml(
  url: string,
  what: string,
  log: Logger,
  logData?: Record<string, unknown>,
): Promise<string | null> {
  try {
    const response = await fetchWithRetry(
      url,
      { headers: BROWSER_HEADERS },
      { onRetry: logRetries(log, `${what} fetch`, logData) },
    );
    if (response.ok) return await response.text();
    log.warn(`Failed to fetch ${what}: HTTP ${response.status}`, {
      ...logData,
      status: response.status,
    });
  } catch (err) {
    log.warn(`Network error while fetching ${what}`, {
      ...logData,
      error: String(err),
    });
  }
  return null;
}

export async function fetchNewsList(log: Logger): Promise<NewsItem[]> {
  const html = await fetchHtml(NEWS_LIST_URL, "news list", log);
  return html === null ? [] : parseNewsListHtml(html);
}

/**
 * 記事の全ページを取得してつなげる。2ページ目以降の取得に失敗したら、そこまでの内容を返す
 */
export async function fetchArticle(
  articleUrl: string,
  log: Logger,
): Promise<Article | null> {
  const fetchPage = async (page: number) => {
    const url = `${articleUrl}?page=${page}`;
    const html = await fetchHtml(url, `article page ${page}`, log, { url });
    return html === null ? null : parseArticleHtml(html, page, articleUrl);
  };

  const first = await fetchPage(1);
  if (!first) return null;

  const page1Content = (first.title ? `${first.title} \n\n\n` : "") + first.body;
  let content = page1Content;
  let hasNextPage = first.hasNextPage;
  for (let page = 2; page <= MAX_ARTICLE_PAGES && hasNextPage; page++) {
    const next = await fetchPage(page);
    if (!next?.body) break;
    content += `\n\n${next.body}`;
    hasNextPage = next.hasNextPage;
  }

  return {
    title: first.title,
    fullContent: `${normalizeNewlines(content)}\n<${articleUrl}>`,
    page1Text: `${page1Content}\n<${articleUrl}>`,
  };
}
