import { wokenThreadsSnoozeUntil } from "@t3tools/client-runtime/state/thread-woken";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { AlarmClockIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { formatShortTimestamp } from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton } from "../ui/sidebar";

/** Snoozes every woken thread until 9:00 the next day. Shown only while there are some. */
export function SidebarWokenThreads(props: {
  count: number;
  now: string;
  touchLayout: boolean;
  timestampFormat: TimestampFormat;
  onSnooze: () => void;
}) {
  const gt = useGT();
  if (props.count === 0) return null;
  const time = formatShortTimestamp(
    wokenThreadsSnoozeUntil(new Date(props.now)),
    props.timestampFormat,
  );
  return (
    <SharedTooltipTrigger
      label={gt`Until ${{ time }} tomorrow`}
      render={
        <SidebarMenuButton
          type="button"
          size={props.touchLayout ? "lg" : "sm"}
          data-testid="sidebar-woken-threads"
          onClick={props.onSnooze}
        />
      }
    >
      <AlarmClockIcon />
      <span className={cn("min-w-0 flex-1", props.touchLayout ? "whitespace-normal" : "truncate")}>
        <T>Snooze all woken threads</T>
      </span>
      <span className="tabular-nums">{props.count}</span>
    </SharedTooltipTrigger>
  );
}
