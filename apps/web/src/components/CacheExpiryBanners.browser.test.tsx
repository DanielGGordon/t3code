import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";

const testState = vi.hoisted(() => ({
  open: new Map<string, { title?: string; actionProps?: { onClick: () => void } }>(),
  nextId: 0,
  providers: new Map(),
}));

vi.mock(import("~/hooks/useSettings"), async (original) => ({
  ...(await original()),
  useClientSettings: ((select: (settings: object) => unknown) =>
    select({
      cacheExpiryBannerEnabled: true,
      cacheExpiryBannerMinTokens: 0,
      timestampFormat: "locale",
    })) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useThreadShells: (() => []) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentProviders: (() => testState.providers) as never,
}));
vi.mock(import("./ui/toast"), async (original) => ({
  ...(await original()),
  toastManager: {
    add: (options: { title?: string; actionProps?: { onClick: () => void } }) => {
      const id = `toast-${testState.nextId++}`;
      testState.open.set(id, options);
      return id;
    },
    close: (id: string) => void testState.open.delete(id),
  } as never,
}));

import { CacheExpiryBanners } from "./CacheExpiryBanners";

const NOW_MS = Date.parse("2026-11-06T00:30:00.000Z");

const banner = (n: number, expiresInMs = 30 * 60_000) => ({
  key: `env:thread-${n}@2026-11-06T00:00:00.000Z`,
  environmentId: EnvironmentId.make("env"),
  threadId: ThreadId.make(`thread-${n}`),
  title: `Thread ${n}`,
  tokens: 200_000,
  expiresAt: new Date(NOW_MS + expiresInMs).toISOString(),
});

describe("CacheExpiryBanners", () => {
  it("Dismiss all closes every banner tile as well as the summary", async () => {
    using _timers = fakeTimers({ now: NOW_MS });
    localStorage.setItem(
      "t3code:cache-expiry-banners:v1",
      JSON.stringify({ open: [banner(1), banner(2), banner(3)], dismissed: [] }),
    );
    await using _screen = await render(<CacheExpiryBanners />);
    const titles = () => [...testState.open.values()].map((toast) => toast.title);
    expect(titles()).toEqual([
      "Prompt cache expiring",
      "Prompt cache expiring",
      "Prompt cache expiring",
      "3 prompt caches expiring",
    ]);

    const summary = [...testState.open.values()].find((toast) =>
      toast.title?.endsWith("prompt caches expiring"),
    );
    await act(async () => summary?.actionProps?.onClick());

    expect(titles()).toEqual([]);
    expect(JSON.parse(localStorage.getItem("t3code:cache-expiry-banners:v1") ?? "{}").open).toEqual(
      [],
    );
  });

  it("closes a banner by itself once its cache has expired", async () => {
    using _timers = fakeTimers({ now: NOW_MS });
    localStorage.setItem(
      "t3code:cache-expiry-banners:v1",
      JSON.stringify({ open: [banner(1, 5 * 60_000), banner(2)], dismissed: [] }),
    );
    await using _screen = await render(<CacheExpiryBanners />);
    expect(testState.open.size).toBe(3);

    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 + 1));

    expect(testState.open.size).toBe(1);
    const stored = JSON.parse(localStorage.getItem("t3code:cache-expiry-banners:v1") ?? "{}");
    expect(stored.open.map((entry: { key: string }) => entry.key)).toEqual([banner(2).key]);
  });
});
