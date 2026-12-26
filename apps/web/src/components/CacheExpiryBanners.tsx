import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { BellOffIcon, TimerIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import {
  dueCacheExpiryBanners,
  formatContextTokens,
  type CacheExpiryBanner,
} from "../cacheExpiryBanners.logic";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useStableCallback } from "../hooks/useStableCallback";
import { useClientSettings } from "../hooks/useSettings";
import { useServerConfigs, useThreadShells } from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { formatShortTimestamp } from "../timestampFormat";
import { stackedThreadToast, toastManager } from "./ui/toast";

// Fork: a persistent banner when a big idle conversation's prompt cache is about
// to expire, so the user can go back and keep it warm. Banners stay until their
// X is clicked, across reloads, so this device's open and dismissed banners live
// in local storage. Settings → Behavior turns it off or sets the size.
const STORAGE_KEY = "t3code:cache-expiry-banners:v1";
const RECHECK_MS = 30_000;
const KEEP_DISMISSED_MS = 2 * 24 * 60 * 60_000;

const BannerStore = Schema.Struct({
  open: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      environmentId: EnvironmentId,
      threadId: ThreadId,
      title: Schema.String,
      tokens: Schema.Number,
      expiresAt: Schema.String,
    }),
  ),
  dismissed: Schema.Array(Schema.Struct({ key: Schema.String, at: Schema.Number })),
});
type BannerStore = typeof BannerStore.Type;
const EMPTY_STORE: BannerStore = { open: [], dismissed: [] };

type ToastId = ReturnType<typeof toastManager.add>;

export function CacheExpiryBanners() {
  const enabled = useClientSettings((settings) => settings.cacheExpiryBannerEnabled);
  const minTokens = useClientSettings((settings) => settings.cacheExpiryBannerMinTokens);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const threads = useThreadShells(enabled);
  const serverConfigs = useServerConfigs();
  const providersByEnvironment = useEnvironmentProviders();
  const navigate = useNavigate();
  const [store, setStore] = useLocalStorage(STORAGE_KEY, EMPTY_STORE, BannerStore);
  const toasts = useRef(new Map<string, ToastId>());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps persisted reminders in sync with the expiry clock.
  useEffect(() => {
    if (!enabled) return;
    const openDue = () => {
      const due = dueCacheExpiryBanners({
        threads,
        nowMs: Date.now(),
        minTokens,
        maxPingsOf: (thread) =>
          serverConfigs.get(thread.environmentId)?.settings.cacheKeepAliveMaxPings,
        driverOf: (thread) =>
          providersByEnvironment
            .get(thread.environmentId)
            ?.find((provider) => provider.instanceId === thread.providerInstanceId)?.driver,
      });
      if (due.length === 0) return;
      setStore((current) => {
        const known = new Set([
          ...current.open.map((banner) => banner.key),
          ...current.dismissed.map((entry) => entry.key),
        ]);
        const fresh = due.filter((banner) => !known.has(banner.key));
        return fresh.length === 0 ? current : { ...current, open: [...current.open, ...fresh] };
      });
    };
    openDue();
    const timer = setInterval(openDue, RECHECK_MS);
    return () => clearInterval(timer);
  }, [enabled, threads, minTokens, providersByEnvironment, serverConfigs, setStore]);

  const dismiss = useStableCallback((key: string) => {
    toasts.current.delete(key);
    const now = Date.now();
    setStore((current) => ({
      open: current.open.filter((banner) => banner.key !== key),
      dismissed: [
        ...current.dismissed.filter((entry) => now - entry.at < KEEP_DISMISSED_MS),
        { key, at: now },
      ],
    }));
  });

  // A banner has nothing left to say once its cache has lapsed, so it closes itself then.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closes persisted reminders when their expiry time passes.
  useEffect(() => {
    if (store.open.length === 0) return;
    const nextExpiryMs = Math.min(...store.open.map((banner) => Date.parse(banner.expiresAt)));
    if (!Number.isFinite(nextExpiryMs)) return;
    const timer = setTimeout(
      () => {
        const now = Date.now();
        setStore((current) => {
          const open = current.open.filter((banner) => Date.parse(banner.expiresAt) > now);
          return open.length === current.open.length ? current : { ...current, open };
        });
      },
      Math.max(0, nextExpiryMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [store.open, setStore]);

  // Keeps the toast ids: the sync effect below closes each tile once `open` empties.
  const dismissAll = useStableCallback(() => {
    const now = Date.now();
    setStore((current) => ({
      open: [],
      dismissed: [
        ...current.dismissed.filter((entry) => now - entry.at < KEEP_DISMISSED_MS),
        ...current.open.map((banner) => ({ key: banner.key, at: now })),
      ],
    }));
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears persisted reminders when the feature is disabled.
  useEffect(() => {
    if (!enabled && store.open.length > 0) setStore((current) => ({ ...current, open: [] }));
  }, [enabled, store.open.length, setStore]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mirrors persisted reminders to the imperative toast manager.
  useEffect(() => {
    const openKeys = new Set(store.open.map((banner) => banner.key));
    for (const [key, toastId] of toasts.current) {
      if (!openKeys.has(key)) {
        toastManager.close(toastId);
        toasts.current.delete(key);
      }
    }
    for (const banner of store.open) {
      if (toasts.current.has(banner.key)) continue;
      toasts.current.set(
        banner.key,
        toastManager.add(
          bannerToast(banner, {
            expiresAtLabel: formatShortTimestamp(banner.expiresAt, timestampFormat),
            open: () =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: { environmentId: banner.environmentId, threadId: banner.threadId },
              }),
            dismiss: () => dismiss(banner.key),
          }),
        ),
      );
    }
  }, [store.open, timestampFormat, navigate, dismiss]);

  // With several banners stacked, one more toast offers to clear them all.
  const openCount = store.open.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the toast manager's dismiss-all action in sync with the open count.
  useEffect(() => {
    if (openCount < 2) return;
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: `${openCount} prompt caches expiring`,
        timeout: 0,
        actionProps: { children: "Dismiss all", onClick: dismissAll },
        actionVariant: "outline",
        data: {
          hideCopyButton: true,
          leadingIcon: <BellOffIcon aria-hidden="true" className="size-4 text-warning" />,
          onClose: dismissAll,
        },
      }),
    );
    return () => toastManager.close(toastId);
  }, [openCount, dismissAll]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closes the toast manager entries owned by this component on unmount.
  useEffect(
    () => () => {
      for (const toastId of toasts.current.values()) toastManager.close(toastId);
      toasts.current.clear();
    },
    [],
  );

  return null;
}

function bannerToast(
  banner: CacheExpiryBanner,
  actions: { expiresAtLabel: string; open: () => void; dismiss: () => void },
) {
  return stackedThreadToast({
    type: "warning",
    title: "Prompt cache expiring",
    description: `“${banner.title}” has ${formatContextTokens(banner.tokens)} tokens of context. Its cache expires at ${actions.expiresAtLabel}; send a message before then to keep it warm.`,
    timeout: 0,
    actionProps: { children: "Open conversation", onClick: actions.open },
    actionVariant: "outline",
    data: {
      hideCopyButton: true,
      leadingIcon: <TimerIcon aria-hidden="true" className="size-4 text-warning" />,
      onClose: actions.dismiss,
    },
  });
}
