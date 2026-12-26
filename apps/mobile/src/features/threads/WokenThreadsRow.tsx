import type { MenuAction } from "@react-native-menu/menu";
import {
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListSnoozePresets,
} from "@t3tools/client-runtime/state/thread-list";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveWokenThreads,
  stillWokenThreads,
  type WokenThread,
} from "@t3tools/client-runtime/state/thread-woken";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { useStableCallback } from "../../lib/useStableCallback";
import type { ThreadRowPermissions } from "../../state/thread-row-permissions";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import type { BulkThreadListHandlers } from "./ThreadListSelectionBar";

/** Snoozes every woken thread in the list again. Renders nothing while there are none. */
export function WokenThreadsRow(props: {
  readonly pane: "screen" | "sidebar";
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly rowPermissionsByEnvironmentId: ReadonlyMap<EnvironmentId, ThreadRowPermissions>;
  readonly resolvedSnoozePresets: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>>;
  readonly snoozePresetsByEnvironmentId: ReadonlyMap<
    EnvironmentId,
    ReadonlyArray<SnoozePresetSetting> | undefined
  >;
  readonly snoozeThreads: BulkThreadListHandlers["snoozeThreads"];
}) {
  const gt = useGT();
  const m = useMessages();
  const [customOpen, setCustomOpen] = useState(false);
  // What the menu offered to snooze, so a thread that wakes while it is open is left alone.
  const shown = useRef<ReadonlyArray<WokenThread> | null>(null);
  const resolveWoken = (now: string) =>
    resolveWokenThreads({
      threads: props.threads,
      now,
      canTriage: (id) => {
        const permissions = props.rowPermissionsByEnvironmentId.get(id);
        return (
          props.snoozeEnvironmentIds.has(id) &&
          (permissions?.canOperateThread === true || permissions?.triageOnly === true)
        );
      },
    });
  const woken = resolveWoken(props.now);
  const snooze = useStableCallback((snoozedUntil: string) => {
    const current = resolveWoken(new Date().toISOString());
    const targets = stillWokenThreads(shown.current ?? current.ready, current);
    shown.current = null;
    if (targets.length > 0) void props.snoozeThreads(targets, snoozedUntil);
  });
  const customSheet = customOpen ? (
    <CustomSnoozeSheet
      onClose={() => setCustomOpen(false)}
      onSnooze={(snoozedUntil) => {
        setCustomOpen(false);
        snooze(snoozedUntil);
      }}
    />
  ) : null;

  const first = woken.ready[0];
  if (first === undefined) return customSheet;
  const presetSettings = props.snoozePresetsByEnvironmentId.get(first.thread.environmentId);
  const presets =
    props.resolvedSnoozePresets.get(first.thread.environmentId) ??
    resolveThreadListSnoozePresets(
      { secondary: "snooze", now: props.now, presets: presetSettings },
      m,
    );
  const count = woken.ready.length;
  const label = gt`${plural(
    { count },
    {
      one: part`Hide ${{ count }} woken thread`,
      other: part`Hide ${{ count }} woken threads`,
    },
  )}`;
  const blockedCount = woken.blocked.length;
  const title =
    blockedCount === 0
      ? gt`Snooze until`
      : gt`${plural(
          { count: blockedCount },
          {
            one: part`${{ count: blockedCount }} more can't be snoozed yet`,
            other: part`${{ count: blockedCount }} more can't be snoozed yet`,
          },
        )}`;
  const actions: MenuAction[] = [
    ...presets.map((preset) => ({
      id: `snooze:${preset.id}`,
      title: preset.label,
      subtitle: preset.whenLabel,
    })),
    { id: "snooze:custom", title: gt({ context: "custom snooze time" })`Custom…` },
  ];
  const handleAction = (event: string) => {
    if (event === "snooze:custom") {
      setCustomOpen(true);
      return;
    }
    const selection = resolveThreadListSnoozeMenuSelection({
      event,
      displayedPresets: presets,
      now: new Date(),
      presets: presetSettings,
      resolve: m,
    });
    if (selection._tag === "selected") {
      snooze(selection.preset.snoozedUntil);
    } else if (selection._tag === "expired") {
      Dialog.alert(
        gt`Could not snooze thread`,
        gt`That snooze time has passed. Choose another time.`,
      );
    }
  };
  const sidebarPane = props.pane === "sidebar";
  const iconColor = sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted";

  return (
    <>
      {customSheet}
      <Menu
        accessibilityLabel={label}
        title={title}
        actions={actions}
        onOpenMenu={() => {
          shown.current = woken.ready;
        }}
        onPressAction={({ nativeEvent }) => handleAction(nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          className={cn(
            "min-h-11 flex-row items-center gap-2.5 active:opacity-60",
            sidebarPane ? "px-3" : "px-5",
          )}
        >
          <SymbolView
            name="clock"
            size={16}
            tintColorClassName={iconColor}
            type="monochrome"
            weight="medium"
          />
          <Text
            numberOfLines={1}
            className={cn(
              "min-w-0 flex-1 font-t3-medium text-sm",
              sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
            )}
          >
            {label}
          </Text>
          <SymbolView
            name="chevron.down"
            size={13}
            tintColorClassName={iconColor}
            type="monochrome"
            weight="medium"
          />
        </Pressable>
      </Menu>
    </>
  );
}
