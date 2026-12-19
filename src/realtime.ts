import { PlotWeaverError, RealtimeError } from "./errors.js";
import type { Keyterm, RealtimeEvent, TranscriptFormat } from "./types.js";
import { fromBase64 } from "./base64.js";
import { queryString } from "./core.js";

export interface RealtimeOptions {
  /** Sample rate of the audio you send, 8000 to 48000. Default 16000. */
  sampleRate?: number;
  /** `pcm_s16le` (default) or `mulaw` (8-bit phone audio). */
  encoding?: "pcm_s16le" | "mulaw";
  /** How long a pause (ms, 200 to 5000) ends a sentence. Default 700. */
  endpointMs?: number;
  language?: string;
  domain?: "medical" | (string & {});
  format?: TranscriptFormat;
  /** Sent with a `configure` message as soon as the stream opens. */
  keyterms?: Keyterm[];
  /** Also yield `heartbeat` events. Default false. */
  includeHeartbeats?: boolean;
}

type Final = Extract<RealtimeEvent, { event: "final" }>;

interface MinimalSocket {
  readyState: number;
  send(data: string | ArrayBufferLike | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

/**
 * A live transcription stream.
 *
 * ```ts
 * const conn = await client.transcriptions.realtime({ sampleRate: 16000 });
 * LiveAudioStream.on("data", (b64) => conn.sendAudio(b64));   // 16-bit PCM frames
 * for await (const event of conn) {
 *   if (event.event === "speech_started") agent.stopSpeaking();
 *   if (event.event === "final") console.log(event.text, event.languages);
 * }
 * ```
 *
 * The stream never ends silently: iteration throws a {@link RealtimeError} with the status, and
 * `error.reconnectable` says whether to open a new stream and carry on.
 */
export class RealtimeConnection implements AsyncIterable<RealtimeEvent> {
  /** Every finished sentence so far. */
  readonly finals: Final[] = [];
  /** Seconds of audio sent and billed, once the stream has closed. */
  audioSeconds: number | undefined;

  private readonly queue: RealtimeEvent[] = [];
  private waiter: (() => void) | undefined;
  private finished = false;
  private closedByUs = false;
  private failure: RealtimeError | undefined;

  private constructor(
    private readonly ws: MinimalSocket,
    private readonly includeHeartbeats: boolean,
  ) {}

  /** @internal */
  static async open(credential: string, baseURL: string, opts: RealtimeOptions): Promise<RealtimeConnection> {
    const encoding = opts.encoding ?? "pcm_s16le";
    if (encoding !== "pcm_s16le" && encoding !== "mulaw") throw new PlotWeaverError("encoding must be 'pcm_s16le' or 'mulaw'");
    const Socket = (globalThis as unknown as { WebSocket?: new (url: string) => MinimalSocket & Record<string, unknown> }).WebSocket;
    if (!Socket) throw new PlotWeaverError("Real-time transcription needs WebSocket, which React Native provides");
    // the credential goes in the query string: a short-lived client token, never a key
    const url =
      baseURL.replace(/^http/, "ws") +
      "/transcriptions/stream" +
      queryString({
        sample_rate: opts.sampleRate ?? 16000,
        encoding,
        endpoint_ms: opts.endpointMs,
        language: opts.language,
        domain: opts.domain,
        format: opts.format,
        api_key: credential,
      });

    const s = new Socket(url);
    s.binaryType = "arraybuffer";
    const conn = new RealtimeConnection(s, !!opts.includeHeartbeats);
    const opened = new Promise<void>((resolve, reject) => {
      conn.onOpen = () => {
        conn.onEarlyClose = undefined;
        resolve();
      };
      conn.onEarlyClose = reject;
    });
    s.onopen = () => conn.onOpen?.();
    s.onmessage = (e: unknown) => {
      const d = (e as { data: unknown }).data;
      if (typeof d === "string") conn.handle(d);
    };
    s.onclose = (e: unknown) => {
      const ev = e as { code: number; reason: string };
      conn.handleClose(ev.code, ev.reason);
    };
    s.onerror = (e: unknown) => conn.handleNetworkError(e);
    await opened;
    if (opts.keyterms?.length) conn.configure({ keyterms: opts.keyterms });
    return conn;
  }

  private onOpen: (() => void) | undefined;
  private onEarlyClose: ((e: unknown) => void) | undefined;

  /**
   * Send raw mono audio as it is captured, in 20 to 100 ms frames: bytes, or base64 as
   * recorder libraries such as `react-native-live-audio-stream` hand it over.
   */
  sendAudio(frame: Uint8Array | ArrayBuffer | string): void {
    if (this.finished) return;
    const bytes = typeof frame === "string" ? fromBase64(frame) : frame instanceof ArrayBuffer ? new Uint8Array(frame) : frame;
    // React Native's WebSocket sends an ArrayBuffer as binary; a typed-array view may be sent whole, so slice it
    this.ws.send(bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer);
  }

  /**
   * Call `listener` for every event, as an alternative to `for await`. `onEnd` runs once when the
   * stream ends, with the error if it failed. Returns a function that stops listening.
   */
  on(listener: (event: RealtimeEvent) => void, onEnd?: (error?: RealtimeError) => void): () => void {
    let stopped = false;
    void (async () => {
      try {
        for await (const ev of this) {
          if (stopped) return;
          listener(ev);
        }
        if (!stopped) onEnd?.();
      } catch (e) {
        if (!stopped) onEnd?.(e as RealtimeError);
      }
    })();
    return () => {
      stopped = true;
    };
  }

  /** Set the word list, domain and format for the sentences that follow. */
  configure(settings: { keyterms?: Keyterm[]; domain?: string; format?: TranscriptFormat }): void {
    this.ws.send(JSON.stringify({ event: "configure", ...settings }));
  }

  /** Finish the current sentence now instead of waiting for the pause. */
  endUtterance(): void {
    this.ws.send(JSON.stringify({ event: "end" }));
  }

  /** Close the stream. Iteration then ends without an error. */
  close(): void {
    this.closedByUs = true;
    try {
      this.ws.close(1000);
    } catch {
      /* already closed */
    }
  }

  private push(ev?: RealtimeEvent) {
    if (ev) this.queue.push(ev);
    const w = this.waiter;
    this.waiter = undefined;
    w?.();
  }

  private handle(raw: string) {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const ev = m as unknown as RealtimeEvent & Record<string, unknown>;
    if (m.event === "error") {
      this.failure = new RealtimeError(
        String(m.detail ?? "The stream stopped"),
        typeof m.status === "number" ? m.status : undefined,
        typeof m.retry_after_s === "number" ? m.retry_after_s : undefined,
      );
      return;
    }
    if (m.event === "closed") {
      this.finished = true;
      this.audioSeconds = typeof m.audio_seconds === "number" ? m.audio_seconds : undefined;
      this.push(this.failure ? undefined : ev);
      return;
    }
    if (m.event === "heartbeat" && !this.includeHeartbeats) return;
    if (m.event === "final") this.finals.push(ev as Final);
    this.push(ev);
  }

  private handleClose(code: number, reason: string) {
    if (this.onEarlyClose) {
      // closed before it opened: refused
      const early = this.onEarlyClose;
      this.onEarlyClose = undefined;
      early(code >= 4000 ? new RealtimeError(reason || "The stream was refused", code - 4000) : new RealtimeError(reason || "Could not open the stream"));
    }
    if (!this.finished) {
      this.finished = true;
      if (code >= 4000) this.failure ??= new RealtimeError(reason || "The stream was refused", code - 4000);
      else if (!this.closedByUs) {
        this.failure ??= new RealtimeError("The connection was cut before the stream finished (network drop): reconnect");
      }
    }
    this.push();
  }

  private handleNetworkError(err: unknown) {
    if (this.onEarlyClose) {
      const early = this.onEarlyClose;
      this.onEarlyClose = undefined;
      const status = /Unexpected server response: (\d+)/.exec(String((err as Error)?.message ?? ""))?.[1];
      early(new RealtimeError(`Could not open the stream: ${(err as Error)?.message ?? err}`, status ? Number(status) : undefined));
    }
  }

  async *[Symbol.asyncIterator](): AsyncIterator<RealtimeEvent> {
    for (;;) {
      const ev = this.queue.shift();
      if (ev) {
        yield ev;
        if (ev.event === "closed") return;
        continue;
      }
      if (this.finished) {
        if (this.failure) throw this.failure;
        return;
      }
      await new Promise<void>((r) => (this.waiter = r));
    }
  }
}
