import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveWokenThreads,
  wokenThreadsSnoozeUntil,
} from "@t3tools/client-runtime/state/thread-woken";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react-native";
import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { ThreadRowPermissions } from "../../state/thread-row-permissions";
import type { BulkThreadListHandlers } from "./ThreadListSelectionBar";

/** Snoozes every woken thread in the list until 9:00 the next day. Hidden while there are none. */
export function WokenThreadsRow(props: {
  readonly pane: "screen" | "sidebar";
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly rowPermissionsByEnvironmentId: ReadonlyMap<EnvironmentId, ThreadRowPermissions>;
  readonly snoozeThreads: BulkThreadListHandlers["snoozeThreads"];
}) {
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
  const count = resolveWoken(props.now).length;
  if (count === 0) return null;
  const snooze = () => {
    const now = new Date();
    const targets = resolveWoken(now.toISOString());
    if (targets.length > 0) void props.snoozeThreads(targets, wokenThreadsSnoozeUntil(now));
  };
  const sidebarPane = props.pane === "sidebar";
  const textColor = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";

  return (
    <Pressable
      accessibilityRole="button"
      onPress={snooze}
      className={cn(
        "min-h-11 flex-row items-center gap-2.5 active:opacity-60",
        sidebarPane ? "px-3" : "px-5",
      )}
    >
      <SymbolView
        name="clock"
        size={16}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
        weight="medium"
      />
      <Text numberOfLines={1} className={cn("min-w-0 flex-1 font-t3-medium text-sm", textColor)}>
        <T>Snooze all woken threads</T>
      </Text>
      <Text className={cn("font-t3-medium text-sm", textColor)}>{count}</Text>
    </Pressable>
  );
}
