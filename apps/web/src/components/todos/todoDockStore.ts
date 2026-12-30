import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { hideDock, INITIAL_TODO_DOCK_STATE, showDock, TodoDockState } from "./todoDock.logic";

const TODO_DOCK_STORAGE_KEY = "t3code:alfred-todo-dock:v1";

/** This browser's dock: open or hidden, the view, and the tally of hides. Shared by its tabs. */
export function useTodoDockState(): TodoDockState {
  return useLocalStorage(TODO_DOCK_STORAGE_KEY, INITIAL_TODO_DOCK_STATE, TodoDockState)[0];
}

export function readTodoDockState(): TodoDockState {
  return readLocalStorageValue(TODO_DOCK_STORAGE_KEY, INITIAL_TODO_DOCK_STATE, TodoDockState);
}

export function updateTodoDockState(update: (state: TodoDockState) => TodoDockState): void {
  writeLocalStorageValue(TODO_DOCK_STORAGE_KEY, update, INITIAL_TODO_DOCK_STATE, TodoDockState);
}

/** The click, the shortcut and the command palette all end here. */
export function toggleTodoDock(): void {
  updateTodoDockState((state) =>
    state.hidden === null ? hideDock(state, Date.now()) : showDock(state),
  );
}
