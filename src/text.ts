/**
 * 空白だけの行を空行にし、連続する空行を1行にまとめる
 */
export function normalizeNewlines(text: string): string {
  return text.replace(/^[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
}
