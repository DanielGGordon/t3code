import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useMessages } from "gt-react";

import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { pickSnoozePreset, type SnoozePreset } from "../Sidebar.snooze";
import { MenuItem, MenuItemDetail, MenuSeparator } from "../ui/menu";

/** The wake times of a snooze menu, then Custom…. */
export function SnoozeMenuItems(props: {
  presets: ReadonlyArray<SnoozePreset>;
  timestampFormat: TimestampFormat;
  environmentId: EnvironmentId;
  onSnooze: (choice: Pick<SnoozePreset, "snoozedUntil">) => void;
}) {
  const { presets, timestampFormat, environmentId, onSnooze } = props;
  const messages = useMessages();
  return (
    <>
      {presets.map((preset) => (
        <MenuItem
          key={preset.id}
          onClick={(event) => {
            // The menu is a React child of its row, which a click would open.
            event.stopPropagation();
            const picked = pickSnoozePreset(
              presets,
              preset.id,
              timestampFormat,
              environmentId,
              messages,
            );
            if (picked) onSnooze(picked);
          }}
        >
          {preset.label}
          <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
        </MenuItem>
      ))}
      {presets.length > 0 ? <MenuSeparator /> : null}
      <MenuItem
        onClick={async (event) => {
          event.stopPropagation();
          const choice = await requestCustomSnooze();
          if (choice) onSnooze(choice);
        }}
      >
        <T>Custom…</T>
      </MenuItem>
    </>
  );
}
