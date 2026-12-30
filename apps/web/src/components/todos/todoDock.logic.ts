import type { AlfredTodo } from "@t3tools/contracts/alfredTodos";
import * as Schema from "effect/Schema";

/** The dock never shows more than this many to-dos. */
export const TODO_DOCK_LIMIT = 5;

export const TODO_DOCK_VIEWS = ["new", "urgent", "due", "quick"] as const;
export const TodoDockView = Schema.Literals(TODO_DOCK_VIEWS);
export type TodoDockView = typeof TodoDockView.Type;

/** "Quick" is what fits while an agent works. */
export const QUICK_TODO_MAX_MINUTES = 5;

const newestFirst = (left: AlfredTodo, right: AlfredTodo) =>
  right.createdAt.localeCompare(left.createdAt) || right.id - left.id;

const VIEW_RULES: Record<
  TodoDockView,
  {
    readonly includes: (todo: AlfredTodo) => boolean;
    readonly order: (left: AlfredTodo, right: AlfredTodo) => number;
  }
> = {
  new: { includes: () => true, order: newestFirst },
  urgent: { includes: (todo) => todo.priority === "urgent", order: newestFirst },
  due: {
    includes: (todo) => todo.dueAt !== null,
    order: (left, right) =>
      Date.parse(left.dueAt ?? "") - Date.parse(right.dueAt ?? "") || newestFirst(left, right),
  },
  quick: {
    includes: (todo) => todo.estMinutes !== null && todo.estMinutes <= QUICK_TODO_MAX_MINUTES,
    order: (left, right) =>
      (left.estMinutes ?? 0) - (right.estMinutes ?? 0) || newestFirst(left, right),
  },
};

export interface TodoDockRow {
  readonly todo: AlfredTodo;
  /** Completed here moments ago: it keeps its slot, struck through, while undo is offered. */
  readonly done: boolean;
}

/**
 * The rows of one view. A to-do completed a moment ago is gone from Alfred's open list but stays
 * in the slot it had, so the rows under the pointer do not move and a misclick can be undone.
 */
export function pickTodoRows(
  todos: ReadonlyArray<AlfredTodo>,
  view: TodoDockView,
  held: ReadonlyArray<AlfredTodo> = [],
): ReadonlyArray<TodoDockRow> {
  const rule = VIEW_RULES[view];
  const heldIds = new Set(held.map((todo) => todo.id));
  return [...todos.filter((todo) => !heldIds.has(todo.id)), ...held]
    .filter(rule.includes)
    .toSorted(rule.order)
    .slice(0, TODO_DOCK_LIMIT)
    .map((todo) => ({ todo, done: heldIds.has(todo.id) }));
}

export function countTodos(todos: ReadonlyArray<AlfredTodo>, view: TodoDockView): number {
  return todos.filter(VIEW_RULES[view].includes).length;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** How long a hide lasts, by how many unearned hides came before it that day. */
export const HIDE_LEASH_MS = [2 * HOUR_MS, HOUR_MS, 30 * MINUTE_MS] as const;
/** The dock does not reopen while keys are being pressed, nor for this long after the last one. */
export const RETURN_QUIET_MS = 10_000;
const HISTORY_DAYS = 30;

const DayCounts = Schema.Record(Schema.String, Schema.Number);

export const TodoDockState = Schema.Struct({
  view: TodoDockView,
  /** When the dock was hidden and when it comes back by itself; null while it is open. */
  hidden: Schema.NullOr(Schema.Struct({ at: Schema.Number, returnAt: Schema.Number })),
  /** Set when the dock reopened by itself, until the user touches it. */
  returned: Schema.NullOr(Schema.Struct({ at: Schema.Number, hiddenForMs: Schema.Number })),
  /** Hides and completions per local day (`YYYY-MM-DD`), for the last month. */
  hides: DayCounts,
  completions: DayCounts,
  totalHides: Schema.Number,
  /** The last answer about whether this server has an Alfred, so a reload knows what to draw. */
  configured: Schema.NullOr(Schema.Boolean),
});
export type TodoDockState = typeof TodoDockState.Type;

export const INITIAL_TODO_DOCK_STATE: TodoDockState = {
  view: "new",
  hidden: null,
  returned: null,
  hides: {},
  completions: {},
  totalHides: 0,
  configured: null,
};

export function dayKey(nowMs: number): string {
  const date = new Date(nowMs);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const pruneDays = (counts: Readonly<Record<string, number>>, nowMs: number) => {
  const oldest = dayKey(nowMs - HISTORY_DAYS * DAY_MS);
  return Object.fromEntries(Object.entries(counts).filter(([day]) => day >= oldest));
};

const bump = (counts: Readonly<Record<string, number>>, nowMs: number, by: number) => {
  const day = dayKey(nowMs);
  return { ...pruneDays(counts, nowMs), [day]: Math.max(0, (counts[day] ?? 0) + by) };
};

export function hidesToday(state: TodoDockState, nowMs: number): number {
  return state.hides[dayKey(nowMs)] ?? 0;
}

/**
 * How long the next hide would last. Each hide today halves it, down to half an hour, and each
 * to-do completed today gives one step back: hiding without doing is what shortens it.
 */
export function nextHideLeashMs(state: TodoDockState, nowMs: number): number {
  const unearned = Math.max(0, hidesToday(state, nowMs) - (state.completions[dayKey(nowMs)] ?? 0));
  return HIDE_LEASH_MS[Math.min(unearned, HIDE_LEASH_MS.length - 1)]!;
}

export function hideDock(state: TodoDockState, nowMs: number): TodoDockState {
  if (state.hidden !== null) return state;
  return {
    ...state,
    hidden: { at: nowMs, returnAt: nowMs + nextHideLeashMs(state, nowMs) },
    returned: null,
    hides: bump(state.hides, nowMs, 1),
    totalHides: state.totalHides + 1,
  };
}

/** The user opened it. */
export function showDock(state: TodoDockState): TodoDockState {
  return state.hidden === null && state.returned === null
    ? state
    : { ...state, hidden: null, returned: null };
}

/** The dock opens itself: its hide has run out. */
export function returnDock(state: TodoDockState, nowMs: number): TodoDockState {
  // Another tab may have opened it, or hidden it again, since this one decided.
  if (state.hidden === null || nowMs < state.hidden.returnAt) return state;
  return {
    ...state,
    hidden: null,
    returned: { at: nowMs, hiddenForMs: nowMs - state.hidden.at },
  };
}

export function recordCompletion(state: TodoDockState, nowMs: number, by: 1 | -1): TodoDockState {
  return { ...state, returned: null, completions: bump(state.completions, nowMs, by) };
}

/**
 * When to look again at whether the hidden dock should reopen, or `"now"`. It waits out the hide,
 * then for a quiet moment: a tab in the background, or no key pressed for a while.
 */
export function resolveReturn(input: {
  readonly returnAt: number;
  readonly nowMs: number;
  readonly lastKeyAtMs: number;
  readonly pageHidden: boolean;
}): "now" | number {
  if (input.nowMs < input.returnAt) return input.returnAt;
  if (input.pageHidden) return "now";
  const quietAt = input.lastKeyAtMs + RETURN_QUIET_MS;
  return input.nowMs >= quietAt ? "now" : quietAt;
}

/** How much of the hide has run, 0 to 1. */
export function hideProgress(hidden: NonNullable<TodoDockState["hidden"]>, nowMs: number): number {
  const length = hidden.returnAt - hidden.at;
  return length <= 0 ? 1 : Math.min(1, Math.max(0, (nowMs - hidden.at) / length));
}

export type TodoSpan =
  | { readonly unit: "minute"; readonly count: number }
  | { readonly unit: "hour"; readonly count: number }
  | { readonly unit: "day"; readonly count: number };

/** A length of time in its largest whole unit, at least one minute. */
export function spanOf(ms: number): TodoSpan {
  const size = Math.abs(ms);
  const minutes = Math.max(1, Math.round(size / MINUTE_MS));
  if (minutes < 60) return { unit: "minute", count: minutes };
  const hours = Math.round(size / HOUR_MS);
  if (hours < 24) return { unit: "hour", count: hours };
  return { unit: "day", count: Math.round(size / DAY_MS) };
}

export type TodoDueTone = "overdue" | "soon" | "later";

export function dueOf(
  dueAt: string,
  nowMs: number,
): { readonly tone: TodoDueTone; readonly span: TodoSpan } {
  const delta = Date.parse(dueAt) - nowMs;
  return {
    tone: delta < 0 ? "overdue" : delta < DAY_MS ? "soon" : "later",
    span: spanOf(delta),
  };
}

/** Snooze targets: in three hours, tomorrow at 9:00, and next Monday at 9:00, all local. */
export function snoozeTargets(nowMs: number): {
  readonly laterToday: Date;
  readonly tomorrow: Date;
  readonly nextWeek: Date;
} {
  const morning = (daysAhead: number) => {
    const date = new Date(nowMs);
    date.setDate(date.getDate() + daysAhead);
    date.setHours(9, 0, 0, 0);
    return date;
  };
  const untilMonday = (8 - new Date(nowMs).getDay()) % 7 || 7;
  return {
    laterToday: new Date(nowMs + 3 * HOUR_MS),
    tomorrow: morning(1),
    nextWeek: morning(untilMonday),
  };
}
