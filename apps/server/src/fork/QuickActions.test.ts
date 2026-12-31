import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as QuickActions from "./QuickActions.ts";

const withCar = <A, E>(
  answer: (url: string) => Response,
  seen: Array<string>,
  use: Effect.Effect<A, E, QuickActions.QuickActions>,
  configured = true,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const tokenFile = yield* fileSystem.makeTempFileScoped();
    yield* fileSystem.writeFileString(tokenFile, "secret\n");
    const env = configured
      ? { T3_CAR_API_URL: "http://car.test/", T3_CAR_API_TOKEN_FILE: tokenFile }
      : { T3_CAR_API_URL: "http://car.test/" };
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        const body =
          request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
        seen.push(`${request.method} ${request.url} ${request.headers["authorization"]} ${body}`);
        return HttpClientResponse.fromWeb(request, answer(request.url));
      }),
    );
    return yield* use.pipe(
      Effect.provide(
        QuickActions.layer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("presses the car's buttons and passes on what the car said, refusals too", () => {
  const seen: Array<string> = [];
  return withCar(
    (url) =>
      url.endsWith("/heat")
        ? Response.json({ ok: true, summary: "Heating the car." })
        : Response.json({ ok: false, summary: "The car refused: busy." }, { status: 502 }),
    seen,
    Effect.gen(function* () {
      const quick = yield* QuickActions.QuickActions;
      expect(yield* quick.press({ id: "car.heat" })).toEqual({
        ok: true,
        message: "Heating the car.",
      });
      expect(yield* quick.press({ id: "car.accessoryPower", on: false })).toEqual({
        ok: false,
        message: "The car refused: busy.",
      });
      expect(seen).toEqual([
        'POST http://car.test/v1/car/heat Bearer secret {"mode":"normal"}',
        'POST http://car.test/v1/car/accessory-power Bearer secret {"state":"off"}',
      ]);
    }),
  );
});

it.effect("lists what was last set, and keeps the buttons when the car service is down", () => {
  let up = true;
  return withCar(
    () =>
      up
        ? Response.json({ heat: null, accessory_power: { state: "on", at: 1_700_000_000 } })
        : new Response("no", { status: 503 }),
    [],
    Effect.gen(function* () {
      const quick = yield* QuickActions.QuickActions;
      expect((yield* quick.list).actions).toEqual([
        { id: "car.heat", on: null, lastAt: null },
        { id: "car.accessoryPower", on: true, lastAt: 1_700_000_000_000 },
      ]);
      up = false;
      expect((yield* quick.list).actions.map((action) => action.on)).toEqual([null, null]);
      expect(yield* quick.press({ id: "car.heat" })).toEqual({ ok: false, message: null });
    }),
  );
});

it.effect("has no actions, and calls nobody, until the car is configured", () => {
  const seen: Array<string> = [];
  return withCar(
    () => Response.json({}),
    seen,
    Effect.gen(function* () {
      const quick = yield* QuickActions.QuickActions;
      expect((yield* quick.list).actions).toEqual([]);
      expect((yield* quick.press({ id: "car.heat" })).ok).toBe(false);
      expect(seen).toEqual([]);
    }),
    false,
  );
});
