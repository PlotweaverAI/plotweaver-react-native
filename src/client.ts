import { type ClientOptions, Transport } from "./core.js";
import {
  DocumentsResource,
  LanguagesResource,
  TranscriptionsResource,
  TranslationsResource,
  VoicesResource,
} from "./resources.js";
import { SpeechResource } from "./speech.js";

/**
 * The PlotWeaver client for React Native and Expo apps.
 *
 * ```ts
 * import { PlotWeaver } from "@plotweaverai/react-native";
 *
 * const client = new PlotWeaver({ token: () => fetchTokenFromMyServer() });
 * const speech = await client.speech.create({ text: "Ẹ kú àárọ̀", language: "yo" });
 * ```
 *
 * The app never holds your API key: your server mints a short-lived client token with it
 * (`client.tokens.create()` in the PlotWeaver server SDKs), and the function above fetches one.
 */
export class PlotWeaver {
  /** Text to speech: whole files, streaming and one-off cloning. */
  readonly speech: SpeechResource;
  /** Speech to text: recordings, subtitles and real time. */
  readonly transcriptions: TranscriptionsResource;
  /** Translation between English, Yorùbá, Hausa, Igbo and Nigerian Pidgin. */
  readonly translations: TranslationsResource;
  /** Built-in and cloned voices. */
  readonly voices: VoicesResource;
  readonly languages: LanguagesResource;
  /** The readable text of web pages and documents. */
  readonly documents: DocumentsResource;

  private readonly transport: Transport;

  constructor(options: ClientOptions) {
    this.transport = new Transport(options);
    this.speech = new SpeechResource(this.transport);
    this.transcriptions = new TranscriptionsResource(this.transport);
    this.translations = new TranslationsResource(this.transport);
    this.voices = new VoicesResource(this.transport);
    this.languages = new LanguagesResource(this.transport);
    this.documents = new DocumentsResource(this.transport);
  }

  get baseURL(): string {
    return this.transport.baseURL;
  }
}
