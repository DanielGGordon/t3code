import {
  QUICK_ACTIONS_ROUTE_PATH,
  type QuickAction,
  type QuickActionId,
  QuickActionReply,
  type QuickActionRequest,
  QuickActionsResult,
} from "@t3tools/contracts/quickActions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Atom from "effect/reactivity/Atom";
import { create } from "zustand";

import * as PrimaryEnvironmentHttp from "../environments/primary/httpLayer";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";
import { appAtomRegistry } from "../rpc/atomRegistry";

// Alfred can flip the same switches by voice, so a button's state is re-read now and then.
const REFRESH_INTERVAL_MS = 60_000;
/** How long a good answer stays; a failure stays until dismissed. */
const REPLY_MS = 6_000;

const decodeActions = Schema.decodeUnknownEffect(QuickActionsResult);
const decodeReply = Schema.decodeUnknownEffect(QuickActionReply);

const send = Effect.fn("quickActions.send")(function* (request: QuickActionRequest | null) {
  const client = yield* HttpClient.HttpClient;
  const url = yield* Effect.sync(() => resolvePrimaryEnvironmentHttpUrl(QUICK_ACTIONS_ROUTE_PATH));
  const response = yield* client
    .execute(
      request === null
        ? HttpClientRequest.get(url)
        : HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(request)),
    )
    .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
  return yield* response.json;
});

/** Fork: the quick actions the primary environment can run, re-read while something shows them. */
export const quickActionsAtom = Atom.make(() =>
  send(null).pipe(Effect.flatMap(decodeActions), Effect.provide(PrimaryEnvironmentHttp.layer)),
).pipe(
  Atom.withRefresh(REFRESH_INTERVAL_MS),
  Atom.refreshOnWindowFocus,
  Atom.withLabel("web-quick-actions"),
);

export interface QuickActionAnswer extends QuickActionReply {
  readonly request: QuickActionRequest;
}

interface QuickActionPresses {
  readonly running: ReadonlyArray<QuickActionId>;
  /** The latest answer, shown in the shelf in place of the buttons. */
  readonly answer: QuickActionAnswer | null;
}

/** What is in flight and what came back, for every way of pressing a button. */
export const useQuickActionPresses = create<QuickActionPresses>()(() => ({
  running: [],
  answer: null,
}));

export function dismissQuickActionAnswer(answer: QuickActionAnswer): void {
  useQuickActionPresses.setState((state) => (state.answer === answer ? { answer: null } : state));
}

/** What a press asks for: a switch goes the other way, and on when nobody knows which way it is. */
export function pressOf(action: QuickAction): QuickActionRequest {
  return action.id === "car.heat" ? { id: action.id } : { id: action.id, on: action.on !== true };
}

/** Presses a button once; a second press while the first is in flight does nothing. */
export async function pressQuickAction(request: QuickActionRequest): Promise<void> {
  if (useQuickActionPresses.getState().running.includes(request.id)) return;
  useQuickActionPresses.setState((state) => ({
    running: [...state.running, request.id],
    answer: null,
  }));
  const reply = await Effect.runPromise(
    send(request).pipe(
      Effect.flatMap(decodeReply),
      Effect.orElseSucceed((): QuickActionReply => ({ ok: false, message: null })),
      Effect.provide(PrimaryEnvironmentHttp.layer),
    ),
  );
  const answer: QuickActionAnswer = { ...reply, request };
  useQuickActionPresses.setState((state) => ({
    running: state.running.filter((id) => id !== request.id),
    answer,
  }));
  appAtomRegistry.refresh(quickActionsAtom);
  if (reply.ok) setTimeout(() => dismissQuickActionAnswer(answer), REPLY_MS);
}
