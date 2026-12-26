/**
 * Out-of-band alerts for security-relevant session events (device pairing, a known session from a new
 * address). Always logged and shown in the notification bell; opt-in delivery through
 * `T3CODE_SECURITY_ALERT_WEBHOOK_URL` (Slack-style `{"text"}` POST) or `T3CODE_SECURITY_ALERT_COMMAND`
 * (shell, alert in `$T3CODE_SECURITY_ALERT_TEXT`). Runs in the background; failures are logged, throttled.
 */
import type { AuthClientMetadata, ServerAuthSessionMethod } from "@t3tools/contracts/auth";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { NotificationService } from "../notifications/NotificationService.ts";
import * as ProcessRunner from "../processRunner.ts";
import { makeLogThrottle } from "./logThrottle.ts";

const SECURITY_ALERT_TEXT_ENV = "T3CODE_SECURITY_ALERT_TEXT";

const SecurityAlertsConfig = Config.all({
  webhookUrl: Config.Redacted("T3CODE_SECURITY_ALERT_WEBHOOK_URL").pipe(Config.option),
  command: Config.String("T3CODE_SECURITY_ALERT_COMMAND").pipe(Config.option),
});

const DELIVERY_TIMEOUT = Duration.seconds(15);

interface SecurityAlertSession {
  readonly sessionId: AuthSessionId;
  readonly method: ServerAuthSessionMethod;
  readonly client: AuthClientMetadata;
}

export type SecurityAlert =
  | ({ readonly kind: "session-paired" } & SecurityAlertSession)
  | ({
      readonly kind: "new-client-ip";
      readonly previousIp: string;
      /** The session used this address's network before: logged and delivered, but no card. */
      readonly knownNetwork: boolean;
    } & SecurityAlertSession);

export class SecurityAlerts extends Context.Service<
  SecurityAlerts,
  {
    /**
     * Logs the alert and starts delivering it in the background. Returns the
     * delivery fiber: request paths ignore it, tests join it. Never fails.
     */
    readonly notify: (alert: SecurityAlert) => Effect.Effect<Fiber.Fiber<void>>;
  }
>()("t3/auth/SecurityAlerts") {}

// Labels and user agents come from the client, so keep them on one line, short,
// and unable to inject Slack markup such as `<!channel>` or links.
function clean(value: string | undefined, maxLength = 120): string | undefined {
  if (value === undefined) return undefined;
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length === 0) return undefined;
  const bounded =
    singleLine.length > maxLength ? `${singleLine.slice(0, maxLength - 1)}…` : singleLine;
  return bounded.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function describeDevice(client: AuthClientMetadata): string {
  return [
    clean(client.label) ? `"${clean(client.label)}"` : "unlabeled",
    [client.deviceType, clean(client.os), clean(client.browser)]
      .filter((part) => part !== undefined)
      .join(", "),
  ].join(": ");
}

export function formatSecurityAlert(alert: SecurityAlert, host: string): string {
  const { client } = alert;
  const device = describeDevice(client);
  const ip = clean(client.ipAddress) ?? "unknown";
  const lines =
    alert.kind === "session-paired"
      ? [
          `:rotating_light: *T3 Code security* (${clean(host)}): a new device paired.`,
          `• Device: ${device}`,
          `• IP: ${ip}`,
        ]
      : [
          `:warning: *T3 Code security* (${clean(host)}): a known session connected from a new IP.`,
          `• Device: ${device}`,
          `• IP: ${ip} (previously ${clean(alert.previousIp) ?? "unknown"})`,
        ];
  return [
    ...lines,
    `• Session: ${alert.sessionId.slice(0, 8)} (${alert.method})`,
    `• User agent: ${clean(client.userAgent, 200) ?? "unknown"}`,
    "Not you? Revoke it in Settings → Connections.",
  ].join("\n");
}

const REVOKE_HINT = "Not you? Revoke it in Settings → Connections.";
const NEW_NETWORK_PREFIX = "new-network-";
/** Events kept on the shared card; the title still counts all of them. */
const NEW_NETWORK_EVENTS = 5;

/**
 * Plain-text card for the in-app notification bell. Unlike the Slack text it has
 * no markup, so client-supplied labels need no escaping beyond `clean`'s trimming.
 */
function formatPairedNotification(alert: SecurityAlert, host: string) {
  return {
    title: "New device connected to T3 Code",
    body: [
      `Device: ${describeDevice(alert.client)}`,
      `IP: ${clean(alert.client.ipAddress) ?? "unknown"}`,
      `Session: ${alert.sessionId.slice(0, 8)} (${alert.method}) on ${clean(host)}`,
      REVOKE_HINT,
    ].join("\n"),
  };
}

/** One card for all new networks: newest event first, below it those `open` already listed. */
function formatNewNetworkNotification(
  alert: SecurityAlert & { readonly kind: "new-client-ip" },
  at: string,
  count: number,
  open: { readonly body: string } | undefined,
) {
  const event = `${at.slice(0, 16).replace("T", " ")} UTC: ${describeDevice(alert.client)}, from ${clean(alert.client.ipAddress) ?? "unknown"} (before: ${clean(alert.previousIp) ?? "unknown"}), session ${alert.sessionId.slice(0, 8)}`;
  const earlier = (open?.body.split("\n") ?? []).filter((line) => line !== REVOKE_HINT);
  return {
    title: `Known devices on a new network: ${count}`,
    body: [event, ...earlier.slice(0, NEW_NETWORK_EVENTS - 1), REVOKE_HINT].join("\n"),
  };
}

function shellInvocation(command: string, platform: NodeJS.Platform, comSpec: string | undefined) {
  return platform === "win32"
    ? { command: comSpec ?? "cmd.exe", args: ["/d", "/s", "/c", command] }
    : { command: "/bin/sh", args: ["-c", command] };
}

const make = Effect.gen(function* () {
  const config = yield* SecurityAlertsConfig;
  const httpClient = yield* HttpClient.HttpClient;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const scope = yield* Effect.scope;
  const host = yield* HostProcess.Hostname;
  const platform = yield* HostProcess.Platform;
  const comSpec = (yield* HostProcess.Environment).ComSpec;
  // Absent in CLI processes that build the auth layer without a running server.
  const notifications = yield* Effect.serviceOption(NotificationService);
  // A dead endpoint must not turn every connect into a log line.
  const shouldLogFailure = makeLogThrottle({
    windowMs: Duration.toMillis(Duration.minutes(10)),
    maxKeys: 10,
  });

  const logDeliveryFailure = Effect.fn("SecurityAlerts.logDeliveryFailure")(function* (
    channel: "webhook" | "command" | "notification",
    reason: string,
  ) {
    const decision = shouldLogFailure(channel, yield* Clock.currentTimeMillis);
    if (!decision.log) return;
    yield* Effect.logWarning(
      [
        "Security alert delivery failed.",
        `channel=${channel}`,
        `reason="${reason}"`,
        ...(decision.suppressed > 0 ? [`failures_suppressed=${decision.suppressed}`] : []),
      ].join(" "),
    );
  });

  const postWebhook = (url: string, text: string) =>
    HttpClientRequest.post(url).pipe(
      HttpClientRequest.bodyJson({ text }),
      Effect.flatMap(httpClient.execute),
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.timeout(DELIVERY_TIMEOUT),
      Effect.asVoid,
      // Error messages embed the URL, which carries the webhook's secret: log
      // only the failure kind.
      Effect.catch((error) =>
        logDeliveryFailure(
          "webhook",
          error._tag !== "HttpClientError"
            ? error._tag
            : error.reason._tag === "StatusCodeError"
              ? `status ${error.reason.response.status}`
              : error.reason._tag,
        ),
      ),
      Effect.catchDefect(() => logDeliveryFailure("webhook", "defect")),
    );

  const runCommand = (command: string, text: string) =>
    processRunner
      .run({
        ...shellInvocation(command, platform, comSpec),
        // Passed in the environment, not on stdin: a command that never reads
        // stdin (like slack-send) would make the write fail with EPIPE.
        env: { [SECURITY_ALERT_TEXT_ENV]: text },
        timeout: DELIVERY_TIMEOUT,
        maxOutputBytes: 64 * 1024,
        outputMode: "truncate",
      })
      .pipe(
        Effect.flatMap((output) =>
          output.code === 0
            ? Effect.void
            : logDeliveryFailure("command", `exit code ${output.code ?? "unknown"}`),
        ),
        Effect.catch((error) => logDeliveryFailure("command", error._tag)),
        Effect.catchDefect(() => logDeliveryFailure("command", "defect")),
      );

  const deliver = (text: string) =>
    Effect.all(
      [
        Option.match(config.webhookUrl, {
          onNone: () => Effect.void,
          onSome: (url) => postWebhook(Redacted.value(url), text),
        }),
        Option.match(config.command, {
          onNone: () => Effect.void,
          onSome: (command) => runCommand(command, text),
        }),
      ],
      { concurrency: "unbounded", discard: true },
    );

  // Reads the open card and replaces it, so two alerts must not interleave.
  const cardLock = yield* Semaphore.make(1);

  // Pairing is one card per session. New networks share one card: clients announce only ids they
  // have not seen, so each event takes a new id, carries the count over and resolves the old card.
  const upsertCard = Effect.fn("SecurityAlerts.upsertCard")(function* (
    service: NotificationService["Service"],
    alert: SecurityAlert,
  ) {
    if (alert.kind === "session-paired") {
      return yield* service.upsert({
        source: "security",
        sourceId: `paired-${alert.sessionId}`,
        request: {
          kind: "security",
          ...formatPairedNotification(alert, host),
          bodyTrust: "external",
        },
      });
    }
    if (alert.knownNetwork) return;
    const now = yield* DateTime.now;
    const open = (yield* service.list()).notifications.find(
      (card) => card.source === "security" && card.sourceId.startsWith(NEW_NETWORK_PREFIX),
    );
    const count = Number(/\d+/.exec(open?.title ?? "")?.[0] ?? 0) + 1;
    yield* service.upsert({
      source: "security",
      sourceId: `${NEW_NETWORK_PREFIX}${count}-${DateTime.toEpochMillis(now)}`,
      request: {
        kind: "security",
        ...formatNewNetworkNotification(alert, DateTime.formatIso(now), count, open),
        bodyTrust: "external",
      },
    });
    if (open !== undefined) {
      yield* service.resolve({
        source: "security",
        sourceId: open.sourceId,
        request: { resolution: "external" },
      });
    }
  });

  const postNotification = (alert: SecurityAlert) =>
    Option.match(notifications, {
      onNone: () => Effect.void,
      onSome: (service) =>
        cardLock
          .withPermits(1)(upsertCard(service, alert))
          .pipe(
            Effect.catch((error) => logDeliveryFailure("notification", error._tag)),
            Effect.catchDefect(() => logDeliveryFailure("notification", "defect")),
          ),
    });

  const notify: SecurityAlerts["Service"]["notify"] = (alert) => {
    const text = formatSecurityAlert(alert, host);
    return Effect.logWarning(`Security alert: ${text.replace(/\n/g, " ")}`).pipe(
      Effect.andThen(
        Effect.forkIn(
          Effect.all([deliver(text), postNotification(alert)], {
            concurrency: "unbounded",
            discard: true,
          }),
          scope,
        ),
      ),
    );
  };

  return SecurityAlerts.of({ notify });
});

export const layer = Layer.effect(SecurityAlerts, make).pipe(
  Layer.provide(ProcessRunner.layer),
  Layer.provide(FetchHttpClient.layer),
);
