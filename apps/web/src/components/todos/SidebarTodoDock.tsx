import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { AlfredTodo, AlfredTodosResult } from "@t3tools/contracts/alfredTodos";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, T, useGT, Var } from "gt-react";
import {
  AlarmClockIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleCheckIcon,
  CircleIcon,
  NotebookTabsIcon,
  PlusIcon,
  RotateCwIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useTouchLayout } from "../../hooks/useTouchLayout";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import { registerCommands } from "../../shortcuts/dispatcher";
import { alfredTodosAtom, runAlfredTodoAction } from "../../state/alfredTodos";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import {
  countTodos,
  dueOf,
  hideProgress,
  hidesToday,
  nextHideLeashMs,
  pickTodoRows,
  recordCompletion,
  resolveReturn,
  returnDock,
  snoozeTargets,
  spanOf,
  type TodoDockState,
  type TodoDockView,
  type TodoSpan,
} from "./todoDock.logic";
import { toggleTodoDock, updateTodoDockState, useTodoDockState } from "./todoDockStore";

/** How long a completed or snoozed to-do keeps its row, offering undo. */
const UNDO_MS = 6_000;
// setTimeout overflows past 2^31 ms and fires at once.
const MAX_TIMER_MS = 2 ** 31 - 1;

type GT = ReturnType<typeof useGT>;

function spanText(gt: GT, { unit, count }: TodoSpan): string {
  if (unit === "minute") return gt`${{ count }}m`;
  if (unit === "hour") return gt`${{ count }}h`;
  return gt`${{ count }}d`;
}

/** Whether this browser draws the dock: desktop layout, switched on, and an Alfred to read. */
function useTodoDockAvailable(): boolean {
  const enabled = useClientSettings((settings) => settings.alfredTodosEnabled);
  const touchLayout = useTouchLayout();
  const { isMobile } = useSidebarMobile();
  return enabled && !touchLayout && !isMobile;
}

/** Whether the dock's command has something to act on, for callers outside the sidebar. */
export function useTodoDockReachable(): boolean {
  const enabled = useClientSettings((settings) => settings.alfredTodosEnabled);
  const touchLayout = useTouchLayout();
  const configured = useTodoDockState().configured === true;
  return enabled && !touchLayout && configured;
}

/** Reopens the hidden dock when its time is up, at a moment that does not interrupt typing. */
function useTodoDockReturn(returnAt: number | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer, key and page-visibility listeners that reopen the hidden dock
  useEffect(() => {
    if (returnAt === null) return;
    let lastKeyAtMs = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      const nowMs = Date.now();
      const next = resolveReturn({ returnAt, nowMs, lastKeyAtMs, pageHidden: document.hidden });
      if (next === "now") {
        updateTodoDockState((state) => returnDock(state, Date.now()));
        return;
      }
      timer = setTimeout(check, Math.min(next - nowMs, MAX_TIMER_MS));
    };
    const onKeyDown = () => {
      lastKeyAtMs = Date.now();
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", check);
    };
  }, [returnAt]);
}

type HeldState = "done" | "snoozed" | "open";
interface HeldTodo {
  readonly todo: AlfredTodo;
  readonly state: HeldState;
}

function TodoMeta({ todo, nowMs }: { readonly todo: AlfredTodo; readonly nowMs: number }) {
  const gt = useGT();
  const due = todo.dueAt === null ? null : dueOf(todo.dueAt, nowMs);
  const dueSpan = due === null ? null : spanText(gt, due.span);
  const parts = [
    todo.estMinutes === null ? null : gt`${{ minutes: todo.estMinutes }} min`,
    todo.category,
    todo.party === todo.category ? null : todo.party,
  ].filter((part) => part !== null);
  return (
    <span className="min-w-0 truncate" dir="auto">
      {due !== null && dueSpan !== null ? (
        <span
          className={cn(
            due.tone === "overdue" && "font-medium text-destructive",
            due.tone === "soon" && "font-medium text-warning",
          )}
        >
          {due.tone === "overdue"
            ? gt`${{ span: dueSpan }} overdue`
            : gt`due in ${{ span: dueSpan }}`}
        </span>
      ) : null}
      {due !== null && parts.length > 0 ? " · " : null}
      {parts.join(" · ")}
    </span>
  );
}

function TodoRow(props: {
  readonly todo: AlfredTodo;
  readonly held: HeldState | null;
  readonly nowMs: number;
  readonly boardUrl: string | null;
  readonly onComplete: () => void;
  readonly onSnooze: (until: Date) => void;
  readonly onUndo: () => void;
}) {
  const gt = useGT();
  const { todo, held, nowMs } = props;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const settled = held === "done" || held === "snoozed";
  const age = spanText(gt, spanOf(nowMs - Date.parse(todo.createdAt)));
  const snooze = snoozeTargets(nowMs);
  const titleClassName = cn(
    "line-clamp-3 text-sm leading-4.5 wrap-anywhere [@media(min-height:1100px)]:line-clamp-5",
    settled ? "text-muted-foreground line-through" : "text-accent-foreground",
  );
  return (
    <li
      className="group/todo flex hover:bg-foreground/4"
      data-todo-row={todo.id}
      data-todo-held={held ?? undefined}
    >
      <div className="flex w-9 shrink-0 justify-center border-r border-warning/30 pt-1">
        {settled ? (
          <span className="flex size-5 shrink-0 items-center justify-center">
            {held === "done" ? (
              <CircleCheckIcon aria-hidden className="size-4 text-success" />
            ) : (
              <AlarmClockIcon aria-hidden className="size-3.5 text-muted-foreground" />
            )}
          </span>
        ) : (
          <SharedTooltipTrigger
            label={gt`Complete`}
            side="right"
            render={
              <Button
                aria-label={gt`Complete: ${{ title: todo.title }}`}
                className="group/check"
                onClick={props.onComplete}
                size="icon-micro"
                variant="ghost"
              />
            }
          >
            <CircleIcon
              className={cn(
                "size-4 group-hover/check:hidden",
                todo.priority === "urgent"
                  ? "text-destructive"
                  : todo.priority === "high"
                    ? "text-warning"
                    : "text-muted-foreground/70",
              )}
            />
            <CircleCheckIcon className="hidden size-4 text-success group-hover/check:block" />
          </SharedTooltipTrigger>
        )}
      </div>
      <div className="min-w-0 flex-1 px-2.5 py-1.5">
        {props.boardUrl === null || settled ? (
          <p className={titleClassName} dir="auto">
            {todo.title}
          </p>
        ) : (
          <SharedTooltipTrigger
            label={todo.title}
            side="right"
            render={
              <a
                className={cn(
                  titleClassName,
                  "outline-ring hover:underline focus-visible:outline-2",
                )}
                dir="auto"
                href={`${props.boardUrl}/${todo.id}`}
                rel="noreferrer"
                target="_blank"
              />
            }
          >
            {todo.title}
          </SharedTooltipTrigger>
        )}
        <div className="mt-0.5 flex h-4 items-center gap-2 text-2xs leading-4 text-muted-foreground">
          {settled ? (
            <>
              <span>
                {held === "done" ? (
                  <T context="a to-do that was just completed">Done</T>
                ) : (
                  <T context="a to-do that was just put off until later">Snoozed</T>
                )}
              </span>
              <InlineButton onClick={props.onUndo} tone="default">
                <Undo2Icon aria-hidden className="size-3" />
                <T context="verb, reverses the last action">Undo</T>
              </InlineButton>
            </>
          ) : (
            <>
              <TodoMeta nowMs={nowMs} todo={todo} />
              <span className="ml-auto shrink-0 tabular-nums group-focus-within/todo:hidden group-hover/todo:hidden group-has-data-popup-open/todo:hidden">
                {age}
              </span>
              <Menu>
                <SharedTooltipTrigger
                  label={gt`Snooze`}
                  render={
                    <MenuTrigger
                      render={
                        <Button
                          aria-label={gt`Snooze: ${{ title: todo.title }}`}
                          className="ml-auto hidden group-focus-within/todo:inline-flex group-hover/todo:inline-flex group-has-data-popup-open/todo:inline-flex"
                          size="icon-tiny"
                          variant="ghost-muted"
                        />
                      }
                    />
                  }
                >
                  <AlarmClockIcon />
                </SharedTooltipTrigger>
                <MenuPopup align="end" side="top">
                  <MenuItem onClick={() => props.onSnooze(snooze.laterToday)}>
                    <T>In 3 hours</T>
                    <MenuItemDetail>
                      {formatShortTimestamp(snooze.laterToday.toISOString(), timestampFormat)}
                    </MenuItemDetail>
                  </MenuItem>
                  <MenuItem onClick={() => props.onSnooze(snooze.tomorrow)}>
                    <T>Tomorrow</T>
                    <MenuItemDetail>
                      {formatShortTimestamp(snooze.tomorrow.toISOString(), timestampFormat)}
                    </MenuItemDetail>
                  </MenuItem>
                  <MenuItem onClick={() => props.onSnooze(snooze.nextWeek)}>
                    <T>Next Monday</T>
                    <MenuItemDetail>
                      {formatShortTimestamp(snooze.nextWeek.toISOString(), timestampFormat)}
                    </MenuItemDetail>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function ListNote({ children }: { readonly children: React.ReactNode }) {
  return <p className="px-2.5 py-3 text-xs leading-5 text-muted-foreground">{children}</p>;
}

function LoadingRows() {
  return (
    <div aria-hidden className="flex flex-col gap-3.5 px-2.5 py-2.5">
      {["w-4/5", "w-3/5", "w-2/3"].map((width) => (
        <div key={width} className="flex items-center gap-2">
          <span className="size-4 shrink-0 rounded-full bg-muted-foreground/15" />
          <span className={cn("h-2.5 rounded-sm bg-muted-foreground/15", width)} />
        </div>
      ))}
    </div>
  );
}

function EmptyNote({ view, anyOpen }: { readonly view: TodoDockView; readonly anyOpen: boolean }) {
  if (!anyOpen) {
    return (
      <ListNote>
        <T>Nothing open. The list is clear.</T>
      </ListNote>
    );
  }
  return (
    <ListNote>
      {view === "urgent" ? (
        <T>Nothing urgent.</T>
      ) : view === "due" ? (
        <T>Nothing has a due date.</T>
      ) : (
        <T>Nothing takes five minutes or less.</T>
      )}
    </ListNote>
  );
}

function QuickAdd(props: { readonly onDone: () => void; readonly onAdded: () => void }) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async () => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || sending) return;
    setSending(true);
    const added = await runAlfredTodoAction({ action: "add", text: trimmed }).then(
      () => true,
      () => false,
    );
    setSending(false);
    if (!added) {
      toastManager.add({ type: "error", title: gt`Alfred did not take the to-do` });
      return;
    }
    props.onAdded();
  };
  return (
    <form
      className="shrink-0 border-b border-foreground/10 p-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input
        aria-label={gt`New to-do`}
        autoFocus
        disabled={sending}
        onBlur={() => {
          if (text.trim().length === 0) props.onDone();
        }}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          props.onDone();
        }}
        placeholder={gt`Add a to-do, then Enter`}
        size="compact"
        value={text}
      />
    </form>
  );
}

function ReturnedNote(props: {
  readonly returned: NonNullable<TodoDockState["returned"]>;
  readonly state: TodoDockState;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const hiddenFor = spanText(gt, spanOf(props.returned.hiddenForMs));
  const nextHide = spanText(gt, spanOf(nextHideLeashMs(props.state, props.nowMs)));
  return (
    <div
      className="flex shrink-0 items-start gap-1 border-b border-foreground/10 bg-warning/10 py-1.5 pr-1.5 pl-3 text-2xs leading-4 text-muted-foreground"
      data-todo-returned=""
    >
      <p className="min-w-0 flex-1">
        <span className="font-medium text-foreground">
          <T>
            Back after <Var>{hiddenFor}</Var> hidden.
          </T>
        </span>{" "}
        <T>
          The next hide lasts <Var>{nextHide}</Var>.
        </T>
      </p>
      <Button
        aria-label={gt`Dismiss`}
        onClick={() => updateTodoDockState((state) => ({ ...state, returned: null }))}
        size="icon-tiny"
        variant="ghost-muted"
      >
        <XIcon />
      </Button>
    </div>
  );
}

const VIEW_ORDER: ReadonlyArray<TodoDockView> = ["new", "urgent", "due", "quick"];

function ViewTabs(props: {
  readonly view: TodoDockView;
  readonly todos: ReadonlyArray<AlfredTodo>;
}) {
  const gt = useGT();
  const labels: Record<TodoDockView, string> = {
    new: gt({ context: "tab: the most recently added to-dos" })`New`,
    urgent: gt({ context: "tab: to-dos marked urgent" })`Urgent`,
    due: gt({ context: "tab: to-dos with the nearest due date" })`Due`,
    quick: gt({ context: "tab: to-dos that take five minutes or less" })`Quick`,
  };
  return (
    <div
      aria-label={gt`Which to-dos to show`}
      className="flex shrink-0 border-b border-foreground/15 px-1"
      role="tablist"
    >
      {VIEW_ORDER.map((candidate) => {
        const selected = candidate === props.view;
        const count = countTodos(props.todos, candidate);
        // Due and Quick need dates and estimates, which many lists do not have.
        if (count === 0 && !selected && candidate !== "new" && candidate !== "urgent") return null;
        return (
          <button
            aria-selected={selected}
            className={cn(
              "flex h-7 min-w-0 flex-auto cursor-pointer items-baseline justify-center gap-1 border-b-2 px-1 text-xs leading-7 outline-ring -outline-offset-2 focus-visible:outline-2",
              selected
                ? "border-warning-foreground font-medium text-accent-foreground"
                : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            data-todo-view={candidate}
            key={candidate}
            onClick={() =>
              updateTodoDockState((state) => ({ ...state, view: candidate, returned: null }))
            }
            role="tab"
            type="button"
          >
            <span className="truncate">{labels[candidate]}</span>
            <span className="text-3xs font-normal tabular-nums text-muted-foreground">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

function TodoDock(props: {
  readonly data: AlfredTodosResult | null;
  readonly down: boolean;
  readonly state: TodoDockState;
}) {
  const gt = useGT();
  const { data, down, state } = props;
  const nowMs = Date.parse(useNowMinute());
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const refresh = useAtomRefresh(alfredTodosAtom);
  const [held, setHeld] = useState<ReadonlyArray<HeldTodo>>([]);
  const [adding, setAdding] = useState(false);
  const open = state.hidden === null;

  useTodoDockReturn(state.hidden?.returnAt ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the dock's keyboard shortcut while the dock is on screen
  useEffect(
    () =>
      registerCommands({
        "todos.toggle": (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) toggleTodoDock();
        },
      }),
    [],
  );

  const todos = data?.todos ?? [];
  const boardUrl = data?.boardUrl ?? null;
  const rows = pickTodoRows(
    todos,
    state.view,
    held.map((entry) => entry.todo),
  );
  const heldState = (id: number) => held.find((entry) => entry.todo.id === id)?.state ?? null;
  const settledIds = new Set(
    held.filter((entry) => entry.state !== "open").map((entry) => entry.todo.id),
  );
  const openTodos = todos.filter((todo) => !settledIds.has(todo.id));
  const urgentCount = countTodos(openTodos, "urgent");

  const release = (id: number) =>
    setHeld((current) => current.filter((entry) => entry.todo.id !== id));
  const hold = (todo: AlfredTodo, next: HeldState) => {
    setHeld((current) => [
      ...current.filter((entry) => entry.todo.id !== todo.id),
      { todo, state: next },
    ]);
    setTimeout(
      () =>
        setHeld((current) =>
          current.filter((entry) => entry.todo.id !== todo.id || entry.state !== next),
        ),
      UNDO_MS,
    );
  };
  const refused = () => toastManager.add({ type: "error", title: gt`Alfred did not answer` });

  const complete = (todo: AlfredTodo) => {
    hold(todo, "done");
    updateTodoDockState((current) => recordCompletion(current, Date.now(), 1));
    runAlfredTodoAction({ action: "complete", id: todo.id }).catch(() => {
      release(todo.id);
      updateTodoDockState((current) => recordCompletion(current, Date.now(), -1));
      refused();
    });
  };
  const snooze = (todo: AlfredTodo, until: Date) => {
    hold(todo, "snoozed");
    runAlfredTodoAction({ action: "snooze", id: todo.id, until: until.toISOString() }).catch(() => {
      release(todo.id);
      refused();
    });
  };
  const undo = (todo: AlfredTodo, from: HeldState) => {
    // Held as open until the list that has it again arrives, so the row never blinks out.
    hold(todo, "open");
    if (from === "done") {
      updateTodoDockState((current) => recordCompletion(current, Date.now(), -1));
    }
    runAlfredTodoAction(
      from === "done"
        ? { action: "reopen", id: todo.id }
        : { action: "snooze", id: todo.id, until: null },
    ).catch(() => {
      release(todo.id);
      refused();
    });
  };

  const shortcut = shortcutLabelForCommand(keybindings, "todos.toggle");
  const hides = hidesToday(state, nowMs);
  const leash = spanText(gt, spanOf(nextHideLeashMs(state, nowMs)));
  const backIn = state.hidden === null ? null : spanText(gt, spanOf(state.hidden.returnAt - nowMs));
  const toggleLabel =
    state.hidden === null
      ? shortcut
        ? gt`Hide to-dos for ${{ leash }} (${{ shortcut }})`
        : gt`Hide to-dos for ${{ leash }}`
      : shortcut
        ? gt`Show to-dos (${{ shortcut }})`
        : gt`Show to-dos`;
  const tally = gt`${plural(
    { count: state.totalHides },
    {
      one: "Hidden once in all.",
      other: part`Hidden ${{ count: state.totalHides }} times in all.`,
    },
  )}`;

  return (
    <section
      aria-label={gt`To-dos`}
      className="mx-2 mt-2 flex shrink-0 flex-col overflow-hidden rounded-xl border border-foreground/15 bg-background text-foreground shadow-sm"
      data-todo-dock={open ? "open" : "hidden"}
    >
      <div className="relative shrink-0 bg-warning/10 p-1">
        {state.hidden !== null ? (
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-warning/15">
            <span
              className="block h-full origin-left bg-warning"
              data-todo-fuse=""
              style={{ transform: `scaleX(${hideProgress(state.hidden, nowMs)})` }}
            />
          </span>
        ) : null}
        <SharedTooltipTrigger
          label={
            <>
              {toggleLabel}
              {state.hidden === null ? null : (
                <>
                  <br />
                  {gt`Comes back by itself in ${{ backIn }}.`}
                </>
              )}
              {state.totalHides === 0 ? null : (
                <>
                  <br />
                  {tally}
                </>
              )}
            </>
          }
          render={
            <SidebarMenuButton
              aria-expanded={open}
              data-todo-toggle=""
              onClick={toggleTodoDock}
              size="sm"
              type="button"
            />
          }
        >
          <span className="flex shrink-0 text-warning-foreground">
            <NotebookTabsIcon className="size-4" />
          </span>
          <span className="shrink-0 text-sm font-semibold text-accent-foreground">
            <T context="heading of the user's to-do list">To-dos</T>
          </span>
          {down ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
          {state.hidden !== null && urgentCount > 0 ? (
            <span
              aria-label={gt`${{ count: urgentCount }} urgent`}
              className="flex shrink-0 items-center gap-1 font-normal tabular-nums"
            >
              <span aria-hidden className="size-1.5 rounded-full bg-destructive" />
              {urgentCount}
            </span>
          ) : null}
          <span
            className={cn(
              "ml-auto min-w-0 truncate text-2xs font-normal",
              open && data !== null && (boardUrl === null ? "mr-6" : "mr-12"),
            )}
          >
            {state.hidden !== null ? (
              <T>
                back in <Var>{backIn}</Var>
              </T>
            ) : hides > 0 ? (
              gt`Hidden ${{ count: hides }}×`
            ) : null}
          </span>
          {open ? <ChevronDownIcon /> : <ChevronUpIcon />}
        </SharedTooltipTrigger>
        {open && boardUrl !== null ? (
          <SharedTooltipTrigger
            label={gt`Open Alfred`}
            render={
              <Button
                aria-label={gt`Open Alfred`}
                className="absolute top-1/2 right-8 -translate-y-1/2"
                render={<a href={boardUrl} rel="noreferrer" target="_blank" />}
                size="icon-xs"
                variant="ghost"
              />
            }
          >
            <ArrowUpRightIcon />
          </SharedTooltipTrigger>
        ) : null}
        {open && data !== null ? (
          <SharedTooltipTrigger
            label={gt`Add a to-do`}
            render={
              <Button
                aria-label={gt`Add a to-do`}
                className={cn(
                  "absolute top-1/2 -translate-y-1/2",
                  boardUrl === null ? "right-8" : "right-14",
                )}
                onClick={() => setAdding(true)}
                size="icon-xs"
                variant="ghost"
              />
            }
          >
            <PlusIcon />
          </SharedTooltipTrigger>
        ) : null}
      </div>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div
          aria-hidden={!open}
          className="flex max-h-[45dvh] min-h-0 flex-col overflow-hidden"
          inert={!open}
        >
          {state.returned !== null ? (
            <ReturnedNote nowMs={nowMs} returned={state.returned} state={state} />
          ) : null}
          {todos.length > 0 || held.length > 0 ? (
            <ViewTabs todos={openTodos} view={state.view} />
          ) : null}
          {adding ? (
            <QuickAdd
              onAdded={() => {
                setAdding(false);
                updateTodoDockState((current) => ({ ...current, view: "new", returned: null }));
              }}
              onDone={() => setAdding(false)}
            />
          ) : null}
          {data === null ? (
            down ? (
              <ListNote>
                <T>Alfred is not answering.</T>{" "}
                <InlineButton onClick={refresh}>
                  <RotateCwIcon aria-hidden className="size-3" />
                  <T>Try again</T>
                </InlineButton>
              </ListNote>
            ) : (
              <LoadingRows />
            )
          ) : rows.length === 0 ? (
            <EmptyNote anyOpen={todos.length > 0} view={state.view} />
          ) : (
            <ul
              className="min-h-0 divide-y divide-foreground/10 overflow-y-auto overscroll-contain"
              key={state.view}
            >
              {rows.map(({ todo }) => {
                const rowState = heldState(todo.id);
                return (
                  <TodoRow
                    boardUrl={data.boardUrl}
                    held={rowState}
                    key={todo.id}
                    nowMs={nowMs}
                    onComplete={() => complete(todo)}
                    onSnooze={(until) => snooze(todo, until)}
                    onUndo={() => undo(todo, rowState ?? "done")}
                    todo={todo}
                  />
                );
              })}
            </ul>
          )}
          {data !== null && down ? (
            <p className="shrink-0 border-t border-foreground/10 px-3 py-1.5 text-2xs leading-4 text-warning">
              <T>Alfred is not answering. This is the last list it sent.</T>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ConfiguredTodoDock() {
  const result = useAtomValue(alfredTodosAtom);
  const state = useTodoDockState();
  const down = AsyncResult.isFailure(result);
  const success = AsyncResult.isSuccess(result)
    ? result
    : down
      ? Option.getOrNull(result.previousSuccess)
      : null;
  const data = success?.value ?? null;
  // A failed read still means an Alfred is set up: a server without one answers "not configured".
  const configured = data?.configured ?? (down ? state.configured !== false : state.configured);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the answer in localStorage so the next load knows whether to draw the dock
  useEffect(() => {
    if (configured === null) return;
    updateTodoDockState((current) =>
      current.configured === configured ? current : { ...current, configured },
    );
  }, [configured]);

  if (configured !== true) return null;
  return <TodoDock data={data} down={down} state={state} />;
}

/** Fork: Alfred's to-do list in a card at the bottom of the desktop sidebar, five at a time. */
export function SidebarTodoDock() {
  return useTodoDockAvailable() ? <ConfiguredTodoDock /> : null;
}
