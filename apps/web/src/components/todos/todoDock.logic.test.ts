import type { AlfredTodo } from "@t3tools/contracts/alfredTodos";
import { describe, expect, it } from "vite-plus/test";

import {
  dueOf,
  hideDock,
  INITIAL_TODO_DOCK_STATE,
  nextHideLeashMs,
  pickTodoRows,
  recordCompletion,
  resolveReturn,
  RETURN_QUIET_MS,
  returnDock,
  showDock,
  snoozeTargets,
  spanOf,
  TODO_DOCK_LIMIT,
} from "./todoDock.logic";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOON = new Date(2026, 11, 30, 12, 0, 0).getTime();

const todo = (id: number, overrides: Partial<AlfredTodo> = {}): AlfredTodo => ({
  id,
  title: `To-do ${id}`,
  priority: null,
  category: null,
  party: null,
  dueAt: null,
  estMinutes: null,
  createdAt: new Date(NOON - id * HOUR).toISOString(),
  ...overrides,
});

const ids = (rows: ReturnType<typeof pickTodoRows>) => rows.map((row) => row.todo.id);

describe("pickTodoRows", () => {
  const todos = [
    todo(1),
    todo(2, { priority: "urgent", estMinutes: 2 }),
    todo(3, { dueAt: new Date(NOON + 5 * HOUR).toISOString() }),
    todo(4, { priority: "urgent", dueAt: new Date(NOON - 48 * HOUR).toISOString() }),
    todo(5, { estMinutes: 5 }),
    todo(6, { estMinutes: 6, priority: "high" }),
    todo(7, { priority: "urgent" }),
    todo(8),
  ];

  it("never returns more than five, newest first", () => {
    expect(pickTodoRows(todos, "new")).toHaveLength(TODO_DOCK_LIMIT);
    expect(ids(pickTodoRows(todos, "new"))).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps each view to its own to-dos in its own order", () => {
    expect(ids(pickTodoRows(todos, "urgent"))).toEqual([2, 4, 7]);
    expect(ids(pickTodoRows(todos, "due"))).toEqual([4, 3]);
    expect(ids(pickTodoRows(todos, "quick"))).toEqual([2, 5]);
  });

  it("keeps a to-do completed a moment ago in its slot once Alfred stops listing it", () => {
    const completed = todos[1]!;
    const rows = pickTodoRows(
      todos.filter((candidate) => candidate.id !== completed.id),
      "new",
      [completed],
    );
    expect(ids(rows)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.map((row) => row.done)).toEqual([false, true, false, false, false]);
  });
});

describe("hiding", () => {
  it("halves the hide each time it is used that day, down to half an hour", () => {
    let state = INITIAL_TODO_DOCK_STATE;
    const leashes: number[] = [];
    for (let hide = 0; hide < 4; hide += 1) {
      state = hideDock(state, NOON + hide * MINUTE);
      leashes.push(state.hidden!.returnAt - state.hidden!.at);
      state = showDock(state);
    }
    expect(leashes).toEqual([2 * HOUR, HOUR, 30 * MINUTE, 30 * MINUTE]);
    expect(state.totalHides).toBe(4);
  });

  it("gives a step back for each to-do completed, and takes it away on undo", () => {
    let state = showDock(hideDock(INITIAL_TODO_DOCK_STATE, NOON));
    expect(nextHideLeashMs(state, NOON)).toBe(HOUR);
    state = recordCompletion(state, NOON, 1);
    expect(nextHideLeashMs(state, NOON)).toBe(2 * HOUR);
    state = recordCompletion(state, NOON, -1);
    expect(nextHideLeashMs(state, NOON)).toBe(HOUR);
  });

  it("starts over the next day but keeps the total", () => {
    const state = showDock(hideDock(showDock(hideDock(INITIAL_TODO_DOCK_STATE, NOON)), NOON));
    const tomorrow = NOON + 24 * HOUR;
    expect(nextHideLeashMs(state, tomorrow)).toBe(2 * HOUR);
    expect(hideDock(state, tomorrow).totalHides).toBe(3);
  });

  it("does not count a hide while already hidden", () => {
    const hidden = hideDock(INITIAL_TODO_DOCK_STATE, NOON);
    expect(hideDock(hidden, NOON + MINUTE)).toBe(hidden);
  });
});

describe("coming back", () => {
  const returnAt = NOON + 2 * HOUR;

  it("waits for the hide to run out", () => {
    expect(resolveReturn({ returnAt, nowMs: NOON + HOUR, lastKeyAtMs: 0, pageHidden: true })).toBe(
      returnAt,
    );
  });

  it("returns at once when the tab is in the background", () => {
    expect(
      resolveReturn({ returnAt, nowMs: returnAt, lastKeyAtMs: returnAt - 1, pageHidden: true }),
    ).toBe("now");
  });

  it("waits out typing, then returns", () => {
    const lastKeyAtMs = returnAt + 3_000;
    expect(
      resolveReturn({ returnAt, nowMs: returnAt + 4_000, lastKeyAtMs, pageHidden: false }),
    ).toBe(lastKeyAtMs + RETURN_QUIET_MS);
    expect(
      resolveReturn({
        returnAt,
        nowMs: lastKeyAtMs + RETURN_QUIET_MS,
        lastKeyAtMs,
        pageHidden: false,
      }),
    ).toBe("now");
  });

  it("records how long it was hidden, and only once the hide has run out", () => {
    const hidden = hideDock(INITIAL_TODO_DOCK_STATE, NOON);
    expect(returnDock(hidden, NOON + HOUR)).toBe(hidden);
    const returned = returnDock(hidden, returnAt + MINUTE);
    expect(returned.hidden).toBeNull();
    expect(returned.returned).toEqual({ at: returnAt + MINUTE, hiddenForMs: 2 * HOUR + MINUTE });
    expect(showDock(returned).returned).toBeNull();
  });
});

describe("labels", () => {
  it("rounds a span into the unit it reads best in", () => {
    expect(spanOf(20_000)).toEqual({ unit: "minute", count: 1 });
    expect(spanOf(59.6 * MINUTE)).toEqual({ unit: "hour", count: 1 });
    expect(spanOf(23.8 * HOUR)).toEqual({ unit: "day", count: 1 });
    expect(spanOf(-50 * HOUR)).toEqual({ unit: "day", count: 2 });
  });

  it("tells overdue from due today from later", () => {
    const at = (offsetMs: number) => dueOf(new Date(NOON + offsetMs).toISOString(), NOON).tone;
    expect([at(-HOUR), at(5 * HOUR), at(30 * HOUR)]).toEqual(["overdue", "soon", "later"]);
  });

  it("snoozes to 9:00 on the next day and on the next Monday", () => {
    // 2026-12-30 is a Wednesday.
    const targets = snoozeTargets(NOON);
    expect(targets.tomorrow).toEqual(new Date(2026, 11, 31, 9));
    expect(targets.nextWeek).toEqual(new Date(2027, 0, 4, 9));
    expect(snoozeTargets(new Date(2027, 0, 4, 12).getTime()).nextWeek).toEqual(
      new Date(2027, 0, 11, 9),
    );
  });
});
