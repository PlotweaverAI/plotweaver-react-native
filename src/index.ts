export { PlotWeaver } from "./client.js";
export type { ClientOptions, RequestOptions } from "./core.js";
export {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  PlotWeaverError,
  RateLimitError,
  RealtimeError,
  RequestTooLargeError,
  UnprocessableEntityError,
} from "./errors.js";
export { RealtimeConnection, type RealtimeOptions } from "./realtime.js";
export type { CloneVoiceParams, SubtitleParams, TokenScope, TranscriptionParams, TranslationParams } from "./resources.js";
export {
  PCM_SAMPLE_RATE,
  Speech,
  SpeechStream,
  pcmToWav,
  wavDuration,
  type CloneSpeechParams,
  type SpeechParams,
} from "./speech.js";
export { fromBase64, toBase64 } from "./base64.js";
export { tokenExpiry } from "./core.js";
export { useRealtimeTranscription, useSpeech, type RealtimeState, type SpeechState } from "./hooks.js";
export type * from "./types.js";
export { VERSION } from "./version.js";
