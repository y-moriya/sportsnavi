export interface NewsItem {
  title: string;
  credit: string;
  url: string;
}

export interface Article {
  /** 記事ページの見出し。取れなかったときは空文字 */
  title: string;
  /** 見出し、全ページの本文、URL をつなげた通知用の文章 */
  fullContent: string;
  /** 1ページ目だけの文章。重複判定に使う */
  page1Text: string;
}
