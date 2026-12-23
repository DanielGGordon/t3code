import type { WokenThread, WokenThreads } from "@t3tools/client-runtime/state/thread-woken";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { part, plural, useGT, useMessages } from "gt-react";
import { AlarmClockIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import {
  resolveSnoozePresets,
  resolveTouchSnoozePresets,
  type SnoozePreset,
} from "../Sidebar.snooze";
import { Menu, MenuGroup, MenuGroupLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarMenuButton } from "../ui/sidebar";
import { SnoozeMenuItems } from "./SnoozeMenuItems";
import { TouchSnoozePicker, type TouchSnoozePickerTarget } from "./TouchSnoozePicker";

/** Snoozes every woken thread again. Shown under the search only while there are some. */
export function SidebarWokenThreads(props: {
  woken: WokenThreads;
  touchLayout: boolean;
  timestampFormat: TimestampFormat;
  onSnooze: (shown: ReadonlyArray<WokenThread>, choice: Pick<SnoozePreset, "snoozedUntil">) => void;
}) {
  const { woken, timestampFormat, onSnooze } = props;
  const gt = useGT();
  const messages = useMessages();
  // What the menu offered to snooze, so a thread that wakes while it is open is left alone.
  const [shown, setShown] = useState<ReadonlyArray<WokenThread>>([]);
  const [presets, setPresets] = useState<ReadonlyArray<SnoozePreset>>([]);
  const [touchTarget, setTouchTarget] = useState<TouchSnoozePickerTarget<
    ReadonlyArray<WokenThread>
  > | null>(null);

  const first = woken.ready[0];
  // Without this the picker would open by itself, with old threads, at the next wake.
  if (first === undefined && touchTarget !== null) setTouchTarget(null);
  if (first === undefined) return null;
  const { environmentId } = first.thread;
  const count = woken.ready.length;
  const label = gt`${plural(
    { count },
    {
      one: part`Hide ${{ count }} woken thread`,
      other: part`Hide ${{ count }} woken threads`,
    },
  )}`;
  const blockedCount = woken.blocked.length;
  const blockedLabel =
    blockedCount === 0
      ? null
      : gt`${plural(
          { count: blockedCount },
          {
            one: part`${{ count: blockedCount }} more can't be snoozed yet`,
            other: part`${{ count: blockedCount }} more can't be snoozed yet`,
          },
        )}`;

  if (props.touchLayout) {
    return (
      <>
        <SidebarMenuButton
          type="button"
          size="lg"
          data-testid="sidebar-woken-threads"
          onClick={() =>
            setTouchTarget({
              threadRef: woken.ready,
              title: blockedLabel ? `${label} · ${blockedLabel}` : label,
              presets: resolveTouchSnoozePresets(new Date(), timestampFormat, messages),
            })
          }
        >
          <AlarmClockIcon />
          <span>{label}</span>
        </SidebarMenuButton>
        <TouchSnoozePicker
          target={touchTarget}
          onPick={onSnooze}
          onClose={() => setTouchTarget(null)}
        />
      </>
    );
  }

  return (
    <Menu
      onOpenChange={(open) => {
        if (!open) return;
        setShown(woken.ready);
        setPresets(resolveSnoozePresets(new Date(), timestampFormat, environmentId, messages));
      }}
    >
      <MenuTrigger
        render={<SidebarMenuButton type="button" size="sm" data-testid="sidebar-woken-threads" />}
      >
        <AlarmClockIcon />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup side="bottom" align="start">
        <MenuGroup>
          <MenuGroupLabel>{gt`Snooze until`}</MenuGroupLabel>
          <SnoozeMenuItems
            presets={presets}
            timestampFormat={timestampFormat}
            environmentId={environmentId}
            onSnooze={(choice) => onSnooze(shown, choice)}
          />
          {blockedLabel ? <MenuGroupLabel>{blockedLabel}</MenuGroupLabel> : null}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
