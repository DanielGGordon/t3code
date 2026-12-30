import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { AlfredTodo, AlfredTodosResult } from "@t3tools/contracts/alfredTodos";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, T, useGT, Var } from "gt-react";
import {
  AlarmClockIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleCheckIcon,
  CircleIcon,
  ListTodoIcon,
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
export function useTodoDockAvailable(): boolean {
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
    todo.party,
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
    "line-clamp-1 text-sm leading-5 [@media(min-height:1100px)]:line-clamp-2",
    settled ? "text-sidebar-muted-foreground line-through" : "text-sidebar-foreground",
  );
  return (
    <li
      className="group/todo flex gap-2 rounded-md px-2.5 py-1 hover:bg-sidebar-row-hover [@media(min-height:1100px)]:py-1.5"
      data-todo-row={todo.id}
      data-todo-held={held ?? undefined}
    >
      {settled ? (
        <span className="flex size-5 shrink-0 items-center justify-center">
          {held === "done" ? (
            <CircleCheckIcon aria-hidden className="size-4 text-success" />
          ) : (
            <AlarmClockIcon aria-hidden className="size-3.5 text-sidebar-muted-foreground" />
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
                  : "text-sidebar-muted-foreground/70",
            )}
          />
          <CircleCheckIcon className="hidden size-4 text-success group-hover/check:block" />
        </SharedTooltipTrigger>
      )}
      <div className="min-w-0 flex-1">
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
        <div className="mt-0.5 flex h-4 items-center gap-2 text-2xs leading-4 text-sidebar-muted-foreground">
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
  return <p className="px-2.5 py-3 text-xs leading-5 text-sidebar-muted-foreground">{children}</p>;
}

function LoadingRows() {
  return (
    <div aria-hidden className="flex flex-col gap-3.5 px-2.5 py-2.5">
      {["w-4/5", "w-3/5", "w-2/3"].map((width) => (
        <div key={width} className="flex items-center gap-2">
          <span className="size-4 shrink-0 rounded-full bg-sidebar-muted-foreground/15" />
          <span className={cn("h-2.5 rounded-sm bg-sidebar-muted-foreground/15", width)} />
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
      className="px-0.5 pb-1.5"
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
      className="mx-0.5 mb-1 flex items-start gap-1 rounded-md bg-sidebar-row-selected py-1.5 pr-1 pl-2 text-2xs leading-4 text-sidebar-muted-foreground"
      data-todo-returned=""
    >
      <p className="min-w-0 flex-1">
        <span className="font-medium text-sidebar-foreground">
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
    <div aria-label={gt`Which to-dos to show`} className="flex gap-0.5 px-0.5" role="tablist">
      {VIEW_ORDER.map((candidate) => {
        const selected = candidate === props.view;
        return (
          <button
            aria-selected={selected}
            className={cn(
              "flex h-6 min-w-0 flex-1 cursor-pointer items-baseline justify-center gap-1 rounded-md px-1 text-xs leading-6 outline-ring focus-visible:outline-2",
              selected
                ? "bg-sidebar-row-selected font-medium text-sidebar-foreground"
                : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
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
            <span className="text-3xs font-normal tabular-nums text-sidebar-muted-foreground">
              {countTodos(props.todos, candidate)}
            </span>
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
      className="shrink-0 border-t border-sidebar-border px-2 pt-1.5"
      data-todo-dock={open ? "open" : "hidden"}
    >
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div aria-hidden={!open} className="min-h-0 overflow-hidden" inert={!open}>
          {state.returned !== null ? (
            <ReturnedNote nowMs={nowMs} returned={state.returned} state={state} />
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
            <ul className="flex flex-col">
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
            <p className="px-2.5 pb-1 text-2xs leading-4 text-warning">
              <T>Alfred is not answering. This is the last list it sent.</T>
            </p>
          ) : null}
          <div className="pt-1 pb-1.5">
            {adding ? (
              <QuickAdd
                onAdded={() => {
                  setAdding(false);
                  updateTodoDockState((current) => ({ ...current, view: "new", returned: null }));
                }}
                onDone={() => setAdding(false)}
              />
            ) : null}
            {todos.length > 0 || held.length > 0 ? (
              <ViewTabs todos={openTodos} view={state.view} />
            ) : null}
          </div>
        </div>
      </div>
      <div className="relative">
        {state.hidden !== null ? (
          <span
            aria-hidden
            className="absolute inset-x-2.5 -top-px h-0.5 overflow-hidden rounded-full bg-sidebar-border"
          >
            <span
              className="block h-full origin-left bg-sidebar-muted-foreground"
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
          <ListTodoIcon />
          <span className="shrink-0 text-sidebar-foreground">
            <T context="heading of the user's to-do list">To-dos</T>
          </span>
          {data === null ? null : (
            <span className="shrink-0 font-normal tabular-nums">{openTodos.length}</span>
          )}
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
              open && data !== null && "mr-6",
            )}
          >
            {state.hidden !== null ? (
              <T>
                back in <Var>{backIn}</Var>
              </T>
            ) : hides > 0 ? (
              gt`${plural({ count: hides }, { one: "1 hide today", other: part`${{ count: hides }} hides today` })}`
            ) : null}
          </span>
          {open ? <ChevronDownIcon /> : <ChevronUpIcon />}
        </SharedTooltipTrigger>
        {open && data !== null ? (
          <SharedTooltipTrigger
            label={gt`Add a to-do`}
            render={
              <Button
                aria-label={gt`Add a to-do`}
                className="absolute top-1/2 right-7 -translate-y-1/2"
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

/**
 * Fork: Alfred's to-do list at the bottom of the desktop sidebar, five at a time. Its bar stays
 * where it is whether the list is open or hidden, so one spot hides it and brings it back.
 */
export function SidebarTodoDock() {
  return useTodoDockAvailable() ? <ConfiguredTodoDock /> : null;
}
