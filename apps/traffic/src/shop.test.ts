import { expect, it, vi } from "vitest";
import { RateLimiter } from "./limiter.js";
import { ShopSession } from "./shop.js";
import { TrafficStats } from "./stats.js";

it("retries a shop outage through the rate limiter, separate from HTTP errors", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn()
    .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }))
    .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))
    .mockResolvedValueOnce(Response.json([{ id: "glow" }]))
    .mockResolvedValueOnce(Response.json({ subtotal: 4800 }))
    .mockResolvedValueOnce(Response.json({}, { status: 500 }));
  vi.stubGlobal("fetch", fetch);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const limiter = new RateLimiter({ rps: 25 });
    const acquire = vi.spyOn(limiter, "acquire");
    const stats = new TrafficStats();
    const session = new ShopSession({
      baseUrl: "http://localhost:4100", limiter, stats, discountRate: 0, random: () => 0.9,
    });
    const run = session.run({ identity: "test", cohort: "default" });
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(stats.snapshot(1000)).toMatchObject({ total: 0, totalErrors: 0, total5xx: 0, connectionFailures: 1 });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("shop unreachable, retrying"));
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/api/products", "/api/products", "/api/products", "/api/cart", "/api/checkout",
    ]);
    expect(acquire).toHaveBeenCalledTimes(5);
    expect(stats.snapshot(3000)).toMatchObject({ total: 3, totalErrors: 1, total5xx: 1, connectionFailures: 2 });
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
