import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProcessLock } from "./process-lock.js";

describe("ProcessLock", () => {
  let dir: string;
  let lockFile: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lock-test-"));
    lockFile = path.join(dir, "data/process.lock");
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("blocks a second run until the first releases", () => {
    const first = new ProcessLock(lockFile);
    const second = new ProcessLock(lockFile);
    expect(first.acquire()).toBe(true);
    expect(second.acquire()).toBe(false);
    first.release();
    expect(second.acquire()).toBe(true);
  });

  it("takes over a lock that is stale or unreadable", () => {
    const lock = new ProcessLock(lockFile);
    const age = (minutes: number) =>
      JSON.stringify({ pid: 1, timestamp: Date.now() - minutes * 60_000 });

    fs.writeFileSync(lockFile, age(29));
    expect(lock.acquire()).toBe(false);
    fs.writeFileSync(lockFile, age(31));
    expect(lock.acquire()).toBe(true);
    fs.writeFileSync(lockFile, "broken");
    expect(lock.acquire()).toBe(true);
  });
});
