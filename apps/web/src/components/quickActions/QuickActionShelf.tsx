import { useAtomValue } from "@effect/atom-react";
import type { QuickAction } from "@t3tools/contracts/quickActions";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT } from "gt-react";
import { CircleAlertIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useEffect } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useTouchLayout } from "../../hooks/useTouchLayout";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import { registerCommands } from "../../shortcuts/dispatcher";
import {
  dismissQuickActionAnswer,
  pressOf,
  pressQuickAction,
  type QuickActionAnswer,
  quickActionsAtom,
  useQuickActionPresses,
} from "../../state/quickActions";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { spanOf } from "../todos/todoDock.logic";
import { spanText } from "../todos/todoSpanText";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { CarFace, OutletFace } from "./QuickActionFaces";

/** How long the car looks cozy after it was warmed up. */
const COZY_MS = 20 * 60_000;

/** The actions this browser offers: desktop layout, switched on, and a server that has some. */
export function useQuickActions(): ReadonlyArray<QuickAction> {
  const enabled = useClientSettings((settings) => settings.quickActionsEnabled);
  const touchLayout = useTouchLayout();
  const result = useAtomValue(quickActionsAtom);
  if (!enabled || touchLayout) return [];
  const success = AsyncResult.isFailure(result)
    ? Option.getOrNull(result.previousSuccess)
    : AsyncResult.isSuccess(result)
      ? result
      : null;
  return success?.value.actions ?? [];
}

function Tile(props: {
  readonly action: QuickAction;
  readonly running: boolean;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { action, running, nowMs } = props;
  const ago = action.lastAt === null ? null : spanText(gt, spanOf(nowMs - action.lastAt));
  const isCar = action.id === "car.heat";
  const shortcut = isCar ? shortcutLabelForCommand(keybindings, "car.heat") : null;
  const label = isCar ? gt`Warm up car` : gt`Accessory power`;
  const verb = isCar
    ? label
    : action.on === true
      ? gt`Turn accessory power off`
      : gt`Turn accessory power on`;
  const cozy = isCar && action.lastAt !== null && nowMs - action.lastAt < COZY_MS;
  const detail = isCar
    ? ago === null
      ? null
      : gt`Last warmed up ${{ ago }} ago.`
    : action.on === true && ago !== null
      ? gt`Switched on ${{ ago }} ago. The car does not report whether it still is.`
      : gt`Keeps the outlets and USB ports on after you leave the car. Uses some battery.`;
  return (
    <SharedTooltipTrigger
      label={
        <>
          {shortcut ? `${verb} (${shortcut})` : verb}
          {detail === null ? null : (
            <>
              <br />
              {detail}
            </>
          )}
        </>
      }
      render={
        <button
          aria-busy={running}
          aria-label={label}
          aria-pressed={isCar ? undefined : action.on === true}
          className={cn(
            "group/quick relative flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1 outline-ring -outline-offset-2 transition-colors focus-visible:outline-2",
            isCar
              ? "bg-tile-waiting/12 hover:bg-tile-waiting/22"
              : action.on === true
                ? "bg-warning/15 hover:bg-warning/22"
                : "hover:bg-accent",
          )}
          data-quick-action={action.id}
          onClick={() => void pressQuickAction(pressOf(action))}
          type="button"
        />
      }
    >
      <span className="transition-transform duration-150 ease-out group-hover/quick:-translate-y-0.5 group-active/quick:translate-y-0 group-active/quick:scale-95 motion-reduce:transform-none">
        {isCar ? (
          <CarFace className="h-8 w-auto" mood={running ? "shivering" : cozy ? "cozy" : "asleep"} />
        ) : (
          <OutletFace
            className={cn("h-8 w-auto", running && "animate-car-shiver motion-reduce:animate-none")}
            on={action.on === true}
          />
        )}
      </span>
      <span className="max-w-full truncate text-xs leading-4 font-medium text-accent-foreground">
        {running ? isCar ? <T>Warming up…</T> : <T>Asking the car…</T> : label}
      </span>
      {isCar ? null : (
        <span
          aria-hidden
          className={cn(
            "absolute top-1.5 right-1.5 flex h-2.5 w-4 items-center rounded-full p-0.5",
            action.on === true ? "justify-end bg-warning" : "bg-foreground/25",
          )}
        >
          <span className="size-1.5 rounded-full bg-background" />
        </span>
      )}
    </SharedTooltipTrigger>
  );
}

function Answer({ answer }: { readonly answer: QuickActionAnswer }) {
  const gt = useGT();
  const { request } = answer;
  return (
    <div
      className="flex h-full min-w-0 flex-1 items-center gap-2 pr-1 pl-2"
      data-quick-answer={answer.ok ? "ok" : "failed"}
      role={answer.ok ? "status" : "alert"}
    >
      {request.id === "car.heat" ? (
        <CarFace className="h-7 w-auto shrink-0" mood={answer.ok ? "cozy" : "sad"} />
      ) : (
        <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-destructive" />
      )}
      <p className="line-clamp-3 min-w-0 flex-1 text-xs leading-4 first-letter:uppercase">
        {answer.message ?? gt`The car did not answer.`}
      </p>
      {answer.ok ? null : (
        <SharedTooltipTrigger
          label={gt`Try again`}
          render={
            <Button
              aria-label={gt`Try again`}
              className="shrink-0"
              onClick={() => void pressQuickAction(request)}
              size="icon-xs"
              variant="outline"
            />
          }
        >
          <RotateCwIcon />
        </SharedTooltipTrigger>
      )}
      <Button
        aria-label={gt`Dismiss`}
        className="shrink-0"
        onClick={() => dismissQuickActionAnswer(answer)}
        size="icon-tiny"
        variant="ghost-muted"
      >
        <XIcon />
      </Button>
    </div>
  );
}

function Shelf({ actions }: { readonly actions: ReadonlyArray<QuickAction> }) {
  const gt = useGT();
  const nowMs = Date.parse(useNowMinute());
  const { running, answer } = useQuickActionPresses();
  const { open } = useSidebar();
  // A switch that worked shows it by itself.
  const spoken = answer?.ok && answer.request.id === "car.accessoryPower" ? null : answer;
  const canHeat = actions.some((action) => action.id === "car.heat");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the car's keyboard shortcut while its button is on screen
  useEffect(() => {
    if (!canHeat) return;
    return registerCommands({
      "car.heat": (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void pressQuickAction({ id: "car.heat" });
      },
    });
  }, [canHeat]);

  // The shortcut and the command palette also work with the sidebar closed, where nobody sees the shelf.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands an answer the closed sidebar would hide to the toast manager
  useEffect(() => {
    if (open || answer === null) return;
    toastManager.add({
      type: answer.ok ? "success" : "error",
      title: answer.message ?? gt`The car did not answer.`,
    });
    dismissQuickActionAnswer(answer);
  }, [open, answer, gt]);

  return (
    <section
      aria-label={gt`Quick actions`}
      className="mx-2 mt-2 flex h-17 shrink-0 gap-1 rounded-xl border border-foreground/15 bg-background p-1 text-foreground shadow-sm"
      data-quick-actions=""
    >
      {spoken === null ? (
        actions.map((action) => (
          <Tile
            action={action}
            key={action.id}
            nowMs={nowMs}
            running={running.includes(action.id)}
          />
        ))
      ) : (
        <Answer answer={spoken} />
      )}
    </section>
  );
}

/** Fork: buttons for things outside T3, in a shelf between the to-do list and the sidebar's footer. */
export function QuickActionShelf() {
  const actions = useQuickActions();
  const { isMobile } = useSidebar();
  return actions.length === 0 || isMobile ? null : <Shelf actions={actions} />;
}
