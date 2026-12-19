import { type RequestOptions, type Transport, buildForm, clean, done } from "./core.js";
import { PlotWeaverError } from "./errors.js";
import { RealtimeConnection, type RealtimeOptions } from "./realtime.js";
import type {
  ClonedVoice,
  ConsentPrompt,
  DocumentText,
  FileInput,
  Keyterm,
  Language,
  TranscriptFormat,
  Transcription,
  Translation,
  Voice,
} from "./types.js";

function keytermList(k: Keyterm[] | undefined): Keyterm[] | undefined {
  if (k === undefined) return undefined;
  if (!Array.isArray(k)) throw new PlotWeaverError("keyterms must be a list, for example ['Coartem', 'Lonart|lo nat']");
  return k;
}

// --- transcription ---------------------------------------------------------------------------------------

export interface TranscriptionParams {
  /** A recording or video: a file URI from a recorder or picker, `{ uri, name?, type? }`, or a Blob. */
  file: FileInput;
  /** Only needed for the beta languages (`sw`, `zu`, `am`...); Nigerian languages are detected. */
  language?: string;
  /** Return timed `segments`, cut at pauses. */
  timestamps?: boolean;
  /** Names and specialist words the audio may contain. */
  keyterms?: Keyterm[];
  /** `medical` adds a built-in pack of drug names and prescription short forms. */
  domain?: "medical" | (string & {});
  /** `smart` (default: numbers as digits) or `verbatim` (every word as said). */
  format?: TranscriptFormat;
}

export interface SubtitleParams extends Omit<TranscriptionParams, "timestamps" | "format"> {
  format?: "srt" | "vtt";
}

export class TranscriptionsResource {
  constructor(private readonly t: Transport) {}

  /** Transcribe a recording or video with STORM ASR. */
  async create(params: TranscriptionParams, opts?: RequestOptions): Promise<Transcription> {
    const form = buildForm(
      {
        language: params.language,
        timestamps: params.timestamps ? "segment" : undefined,
        keyterms: keytermList(params.keyterms),
        domain: params.domain,
        format: params.format,
      },
      { file: { file: params.file, defaultName: "audio" } },
    );
    return this.t.json<Transcription>({ method: "POST", path: "/transcriptions", form }, opts);
  }

  /** Transcribe and return a subtitle file's text (`srt` or `vtt`). */
  async subtitles(params: SubtitleParams, opts?: RequestOptions): Promise<string> {
    const format = params.format ?? "srt";
    if (format !== "srt" && format !== "vtt") throw new PlotWeaverError("format must be 'srt' or 'vtt'");
    const form = buildForm(
      {
        language: params.language,
        timestamps: "segment",
        response_format: format,
        keyterms: keytermList(params.keyterms),
        domain: params.domain,
      },
      { file: { file: params.file, defaultName: "audio" } },
    );
    const res = await this.t.send({ method: "POST", path: "/transcriptions", form, timeout: 1_800_000 }, opts);
    try {
      return await res.text();
    } finally {
      done(res);
    }
  }

  /**
   * Open a real-time transcription stream for voice agents and live captions: send microphone
   * PCM as it is captured and get each sentence as the speaker finishes it.
   */
  async realtime(options: RealtimeOptions = {}): Promise<RealtimeConnection> {
    return RealtimeConnection.open(await this.t.credential(), this.t.baseURL, options);
  }
}

// --- translation ------------------------------------------------------------------------------------------

export interface TranslationParams {
  /** Up to 2,000 characters. Send whole sentences. */
  text: string;
  source_language: string;
  target_language: string;
}

export class TranslationsResource {
  constructor(private readonly t: Transport) {}

  /** Translate between English, Yoruba, Hausa, Igbo and Nigerian Pidgin with STORM MT. */
  create(params: TranslationParams, opts?: RequestOptions): Promise<Translation> {
    return this.t.json<Translation>({ method: "POST", path: "/translations", json: params }, opts);
  }
}

// --- voices -----------------------------------------------------------------------------------------------

export interface CloneVoiceParams {
  name: string;
  /** The language spoken in the clip. */
  language: string;
  /** 5 to 10 s of one person speaking clearly in a quiet room. */
  file: FileInput;
  /** Exact transcript of the clip. Required for languages outside Nigeria. */
  reference_text?: string;
  description?: string;
  /** From `voices.consentPrompt()`, when the speaker read that sentence as the clip. */
  consent_prompt_id?: string;
  /** You confirm this is your voice or you have the speaker's permission to clone it. */
  rights_confirmed?: boolean;
}

export class VoicesResource {
  constructor(private readonly t: Transport) {}

  /** Voices that can speak `language` (native speakers first), or all; `type` is `builtin` or `cloned`. */
  list(params: { language?: string; type?: "builtin" | "cloned" } = {}, opts?: RequestOptions): Promise<Voice[]> {
    return this.t.json<Voice[]>({ method: "GET", path: "/voices", query: params }, opts);
  }

  get(voiceId: string, opts?: RequestOptions): Promise<Voice> {
    return this.t.json<Voice>({ method: "GET", path: `/voices/${encodeURIComponent(voiceId)}` }, opts);
  }

  /**
   * Create a cloned voice. Use its `id` as `voice_id`. Only clone a voice with the speaker's
   * permission. Needs the `voice_cloning` scope on the token.
   */
  async clone(params: CloneVoiceParams, opts?: RequestOptions): Promise<ClonedVoice> {
    const form = buildForm(
      {
        name: params.name,
        language: params.language,
        reference_text: params.reference_text,
        description: params.description,
        consent_prompt_id: params.consent_prompt_id,
        rights_confirmed: params.rights_confirmed || undefined,
      },
      { file: { file: params.file, defaultName: "voice.wav" } },
    );
    return this.t.json<ClonedVoice>({ method: "POST", path: "/voices", form }, opts);
  }

  /** A short consent sentence for the speaker to read as the clip (optional, Nigerian languages). */
  consentPrompt(params: { language: string }, opts?: RequestOptions): Promise<ConsentPrompt> {
    return this.t.json<ConsentPrompt>({ method: "GET", path: "/voices/consent", query: params }, opts);
  }
}

// --- languages --------------------------------------------------------------------------------------------

export class LanguagesResource {
  constructor(private readonly t: Transport) {}

  /** Every language, or those supporting `service` (`tts`, `tts_clone`, `asr`, `translation`). */
  list(params: { service?: "tts" | "tts_clone" | "asr" | "translation" } = {}, opts?: RequestOptions): Promise<Language[]> {
    return this.t.json<Language[]>({ method: "GET", path: "/languages", query: params }, opts);
  }

  get(code: string, opts?: RequestOptions): Promise<Language> {
    return this.t.json<Language>({ method: "GET", path: `/languages/${encodeURIComponent(code)}` }, opts);
  }
}

// --- documents --------------------------------------------------------------------------------------------

export class DocumentsResource {
  constructor(private readonly t: Transport) {}

  /** The readable text of a web page, PDF, Word or text file, ready to speak. Not billed. */
  async text(params: { file?: FileInput; url?: string }, opts?: RequestOptions): Promise<DocumentText> {
    if ((params.file === undefined) === (params.url === undefined)) {
      throw new PlotWeaverError("Send either file or url, not both");
    }
    const form = buildForm(
      { url: params.url },
      { file: params.file === undefined ? undefined : { file: params.file, defaultName: "document" } },
    );
    return this.t.json<DocumentText>({ method: "POST", path: "/documents/text", form }, opts);
  }
}

// --- client tokens ---------------------------------------------------------------------------------------

/** What a client token may do; your server picks the scopes when it mints the token. */
export type TokenScope = "speech" | "transcription" | "translation" | "documents" | "voice_cloning";
