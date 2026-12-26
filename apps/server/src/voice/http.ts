import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  VOICE_TRANSCRIPTION_CONTEXT_PARAM,
  VOICE_TRANSCRIPTION_MAX_BYTES,
  VOICE_TRANSCRIPTION_ROUTE_PATH,
  type VoiceTranscriptionFailure,
  type VoiceTranscriptionFailureReason,
  type VoiceTranscriptionResult,
} from "@t3tools/contracts/voice";
import * as Effect from "effect/Effect";
import * as ByteSize from "effect/ByteSize";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as VoiceTranscription from "./VoiceTranscription.ts";

const FAILURE_STATUS: Record<VoiceTranscriptionFailureReason, number> = {
  not_configured: 503,
  empty_audio: 400,
  audio_too_large: 413,
  upstream_error: 502,
};

const failureResponse = (reason: VoiceTranscriptionFailureReason, message: string) =>
  HttpServerResponse.jsonUnsafe({ reason, message } satisfies VoiceTranscriptionFailure, {
    status: FAILURE_STATUS[reason],
  });

/**
 * `POST /api/fork/voice/transcribe` — body is the raw recording, `Content-Type` its
 * MIME type. Same auth as the other raw routes (an operate-scoped session). The
 * optional `context` query parameter is the text already transcribed from the
 * same recording, used as Whisper prompt context.
 */
export const voiceTranscriptionRouteLayer = HttpRouter.add(
  "POST",
  VOICE_TRANSCRIPTION_ROUTE_PATH,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const voiceTranscription = yield* VoiceTranscription.VoiceTranscription;

    const declaredLength = Number(request.headers["content-length"] ?? Number.NaN);
    if (Number.isFinite(declaredLength) && declaredLength > VOICE_TRANSCRIPTION_MAX_BYTES) {
      return failureResponse("audio_too_large", "The recording is too long to transcribe.");
    }
    const mimeType = request.headers["content-type"]?.trim() || "audio/webm";
    const context = VoiceTranscription.normalizeTranscriptionContext(
      new URL(request.url, "http://localhost").searchParams.get(
        VOICE_TRANSCRIPTION_CONTEXT_PARAM,
      ) ?? undefined,
    );

    const body = yield* request.arrayBuffer.pipe(
      Effect.provideService(
        HttpIncomingMessage.MaxBodySize,
        ByteSize.bytes(VOICE_TRANSCRIPTION_MAX_BYTES),
      ),
      Effect.option,
    );
    if (body._tag === "None") {
      return failureResponse(
        "audio_too_large",
        "The recording could not be read; it may be too long to transcribe.",
      );
    }

    return yield* voiceTranscription
      .transcribe({ audio: new Uint8Array(body.value), mimeType, context })
      .pipe(
        Effect.map((text) =>
          HttpServerResponse.jsonUnsafe({ text } satisfies VoiceTranscriptionResult),
        ),
        Effect.catchTags({
          VoiceTranscriptionError: (error) =>
            Effect.succeed(failureResponse(error.reason, error.message)),
        }),
      );
  }).pipe(
    Effect.catchTags({
      EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
      EnvironmentInternalError: HttpServerRespondable.toResponse,
      EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
    }),
  ),
);
