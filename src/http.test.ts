import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchWithRetry } from "./http.js";

describe("http utility", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe("fetchWithRetry", () => {
    it("succeeds on first attempt without retrying", async () => {
      let callCount = 0;
      globalThis.fetch = vi.fn(async () => {
        callCount++;
        return new Response("ok", { status: 200 });
      }) as unknown as typeof fetch;

      const res = await fetchWithRetry("https://example.com");
      expect(callCount).toBe(1);
      expect(res.status).toBe(200);
    });

    it("retries on 503 and returns ok on second attempt", async () => {
      let callCount = 0;
      globalThis.fetch = vi.fn(async () => {
        callCount++;
        if (callCount === 1) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response("ok", { status: 200 });
      }) as unknown as typeof fetch;

      const res = await fetchWithRetry("https://example.com", undefined, {
        retries: 3,
      });

      expect(callCount).toBe(2);
      expect(res.status).toBe(200);
    });

    it("does not retry 404 and returns response immediately", async () => {
      let callCount = 0;
      globalThis.fetch = vi.fn(async () => {
        callCount++;
        return new Response("Not Found", { status: 404 });
      }) as unknown as typeof fetch;

      const res = await fetchWithRetry("https://example.com", undefined, {
        retries: 3,
      });

      expect(callCount).toBe(1);
      expect(res.status).toBe(404);
    });

    it("throws if all retries are exhausted", async () => {
      let callCount = 0;
      globalThis.fetch = vi.fn(async () => {
        callCount++;
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch;

      await expect(
        fetchWithRetry("https://example.com", undefined, {
          retries: 3,
          }),
      ).rejects.toThrow("fetch failed");

      expect(callCount).toBe(3);
    });
  });
});
