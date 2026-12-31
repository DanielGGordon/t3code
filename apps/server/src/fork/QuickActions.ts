/**
 * Fork: the sidebar's quick actions, run here so the browser never holds a service's token.
 * `T3_CAR_API_URL` is the Tesla bridge's loopback API (`http://127.0.0.1:4901`) and
 * `T3_CAR_API_TOKEN_FILE` the file with its bearer, read per call. Without both there are no actions.
 */
import type {
  QuickActionReply,
  QuickActionRequest,
  QuickActionsResult,
} from "@t3tools/contracts/quickActions";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const READ_TIMEOUT = Duration.seconds(5);
/** The bridge gives a sleeping car a minute to wake before it sends the commands. */
const PRESS_TIMEOUT = Duration.seconds(100);

const CarLast = Schema.Struct({
  heat: Schema.NullOr(Schema.Struct({ at: Schema.Number })),
  accessory_power: Schema.NullOr(
    Schema.Struct({ state: Schema.Literals(["on", "off"]), at: Schema.Number }),
  ),
});
const CarAnswer = Schema.Struct({ ok: Schema.Boolean, summary: Schema.String });

const NO_ANSWER: QuickActionReply = { ok: false, message: null };

function carRequest(root: string, request: QuickActionRequest) {
  switch (request.id) {
    case "car.heat":
      return HttpClientRequest.post(`${root}/v1/car/heat`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ mode: "normal" }),
      );
    case "car.accessoryPower":
      return HttpClientRequest.post(`${root}/v1/car/accessory-power`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ state: request.on ? "on" : "off" }),
      );
  }
}

export class QuickActions extends Context.Service<
  QuickActions,
  {
    readonly list: Effect.Effect<QuickActionsResult>;
    readonly press: (request: QuickActionRequest) => Effect.Effect<QuickActionReply>;
  }
>()("t3/fork/QuickActions") {}

const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* Config.all({
    url: Config.String("T3_CAR_API_URL"),
    tokenFile: Config.String("T3_CAR_API_TOKEN_FILE"),
  }).pipe(Config.option);
  if (Option.isNone(config)) {
    return QuickActions.of({
      list: Effect.succeed({ actions: [] }),
      press: Effect.fn("QuickActions.press")(() => Effect.succeed(NO_ANSWER)),
    });
  }
  const root = config.value.url.replace(/\/+$/, "");

  const send = Effect.fn("QuickActions.send")(function* (
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const token = (yield* fileSystem.readFileString(config.value.tokenFile)).trim();
    return yield* httpClient.execute(HttpClientRequest.bearerToken(request, token)).pipe(
      // A redirect would carry the token to another origin.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    );
  });

  const list = send(HttpClientRequest.get(`${root}/v1/car/last`)).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(CarLast)),
    Effect.timeout(READ_TIMEOUT),
    Effect.tapError((cause) => Effect.logWarning("quick actions: no last car actions", cause)),
    // The buttons still work without the memory, so they stay.
    Effect.orElseSucceed((): typeof CarLast.Type => ({ heat: null, accessory_power: null })),
    Effect.map(({ heat, accessory_power: power }): QuickActionsResult => ({
      actions: [
        { id: "car.heat", on: null, lastAt: heat === null ? null : heat.at * 1000 },
        {
          id: "car.accessoryPower",
          on: power === null ? null : power.state === "on",
          lastAt: power === null ? null : power.at * 1000,
        },
      ],
    })),
    Effect.withSpan("QuickActions.list"),
  );

  const press = Effect.fn("QuickActions.press")(function* (request: QuickActionRequest) {
    // The bridge says why in the same shape whatever the status, so the status is not checked.
    return yield* send(carRequest(root, request)).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(CarAnswer)),
      Effect.timeout(PRESS_TIMEOUT),
      Effect.map(({ ok, summary }): QuickActionReply => ({ ok, message: summary })),
      Effect.tapError((cause) => Effect.logWarning(`quick action ${request.id} failed`, cause)),
      Effect.orElseSucceed(() => NO_ANSWER),
    );
  });

  return QuickActions.of({ list, press });
});

export const layer = Layer.effect(QuickActions, make);
