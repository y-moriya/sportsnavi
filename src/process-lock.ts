import fs from "node:fs";
import path from "node:path";

const STALE_LOCK_MS = 30 * 60 * 1000;

/**
 * 前回の実行が終わる前に次の cron が始まったとき、重複実行を防ぐファイルロック
 */
export class ProcessLock {
  constructor(private readonly lockFilePath: string) {
    fs.mkdirSync(path.dirname(lockFilePath), { recursive: true });
  }

  /**
   * ロックを取得する。異常終了で残ったロックは、30分たつと上書きする
   */
  acquire(): boolean {
    if (this.isHeld()) return false;
    try {
      fs.writeFileSync(
        this.lockFilePath,
        JSON.stringify({ pid: process.pid, timestamp: Date.now() }),
      );
      return true;
    } catch {
      return false;
    }
  }

  release(): void {
    fs.rmSync(this.lockFilePath, { force: true });
  }

  private isHeld(): boolean {
    try {
      const { timestamp } = JSON.parse(
        fs.readFileSync(this.lockFilePath, "utf-8"),
      );
      return Date.now() - timestamp < STALE_LOCK_MS;
    } catch {
      return false;
    }
  }
}
