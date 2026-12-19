import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeError } from "./errors.js";
import type { PlotWeaver } from "./client.js";
import type { RealtimeConnection, RealtimeOptions } from "./realtime.js";
import type { Speech, SpeechParams } from "./speech.js";
import type { RealtimeEvent } from "./types.js";

type Final = Extract<RealtimeEvent, { event: "final" }>;

export interface SpeechState {
  /** Generate speech; resolves to the result (also kept in `speech`). */
  speak: (params: SpeechParams) => Promise<Speech | undefined>;
  speech: Speech | undefined;
  loading: boolean;
  error: Error | undefined;
}

/**
 * Generate speech from a component.
 *
 * ```tsx
 * const { speak, loading } = useSpeech(client);
 * <Button title="Play" disabled={loading} onPress={async () => play(await speak({ text, language: "yo" }))} />
 * ```
 *
 * A newer `speak()` call replaces an older one still in flight, and nothing is set after unmount.
 */
export function useSpeech(client: PlotWeaver): SpeechState {
  const [speech, setSpeech] = useState<Speech>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error>();
  const latest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const speak = useCallback(
    async (params: SpeechParams) => {
      const id = ++latest.current;
      setLoading(true);
      setError(undefined);
      try {
        const s = await client.speech.create(params);
        if (mounted.current && id === latest.current) setSpeech(s);
        return s;
      } catch (e) {
        if (mounted.current && id === latest.current) setError(e as Error);
        return undefined;
      } finally {
        if (mounted.current && id === latest.current) setLoading(false);
      }
    },
    [client],
  );

  return { speak, speech, loading, error };
}

export interface RealtimeState {
  /** Open the stream. Resolves once it is open; then feed it with `sendAudio`. */
  start: () => Promise<void>;
  /** Close the stream. A sentence still being spoken is finished first (waiting up to 3 s for it). */
  stop: () => void;
  /** Send microphone PCM: bytes or base64, 20 to 100 ms per frame. Ignored when not streaming. */
  sendAudio: (frame: Uint8Array | ArrayBuffer | string) => void;
  /** True from `start()` until the stream closes. */
  streaming: boolean;
  /** True while someone is speaking (from `speech_started` until that sentence's `final`). */
  speaking: boolean;
  /** The sentence being spoken, as heard so far. */
  partial: string;
  /** Every finished sentence. */
  finals: Final[];
  /** Why the stream stopped, if it failed. `error.reconnectable` says whether `start()` again can carry on. */
  error: RealtimeError | Error | undefined;
}

/**
 * Live speech to text from a component.
 *
 * ```tsx
 * const live = useRealtimeTranscription(client, { sampleRate: 16000 });
 * useEffect(() => LiveAudioStream.on("data", live.sendAudio), [live.sendAudio]);
 * <Text>{live.finals.map((f) => f.text).join(" ")} {live.partial}</Text>
 * ```
 */
export function useRealtimeTranscription(
  client: PlotWeaver,
  options: RealtimeOptions & { onEvent?: (event: RealtimeEvent) => void } = {},
): RealtimeState {
  const [streaming, setStreaming] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [partial, setPartial] = useState("");
  const [finals, setFinals] = useState<Final[]>([]);
  const [error, setError] = useState<RealtimeError | Error>();
  const conn = useRef<RealtimeConnection | undefined>(undefined);
  const inSentence = useRef(false);
  const stopping = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const opts = useRef(options);
  opts.current = options;

  const closeNow = useCallback(() => {
    if (stopping.current) clearTimeout(stopping.current);
    stopping.current = undefined;
    conn.current?.close();
  }, []);

  const stop = useCallback(() => {
    const c = conn.current;
    if (!c || stopping.current) return;
    if (!inSentence.current) {
      c.close();
      return;
    }
    // finish the sentence being spoken, then close when its final arrives
    try {
      c.endUtterance();
    } catch {
      c.close();
      return;
    }
    stopping.current = setTimeout(closeNow, 3000);
  }, [closeNow]);

  const start = useCallback(async () => {
    if (conn.current) return;
    setError(undefined);
    setFinals([]);
    setPartial("");
    setStreaming(true);
    let c: RealtimeConnection;
    try {
      const { onEvent: _ignored, ...rt } = opts.current;
      c = await client.transcriptions.realtime(rt);
    } catch (e) {
      setStreaming(false);
      setError(e as Error);
      return;
    }
    conn.current = c;
    const finish = () => {
      if (conn.current === c) conn.current = undefined;
      inSentence.current = false;
      if (stopping.current) clearTimeout(stopping.current);
      stopping.current = undefined;
      setStreaming(false);
      setSpeaking(false);
      setPartial("");
    };
    c.on(
      (ev) => {
        opts.current.onEvent?.(ev);
        if (ev.event === "speech_started") {
          inSentence.current = true;
          setSpeaking(true);
        } else if (ev.event === "partial") {
          inSentence.current = true;
          setPartial(ev.text);
        } else if (ev.event === "final") {
          inSentence.current = false;
          setSpeaking(false);
          setPartial("");
          setFinals((f) => [...f, ev]);
          if (stopping.current) closeNow();
        }
      },
      (e) => {
        if (e) setError(e);
        finish();
      },
    );
  }, [client, closeNow]);

  const sendAudio = useCallback((frame: Uint8Array | ArrayBuffer | string) => {
    conn.current?.sendAudio(frame);
  }, []);

  useEffect(
    () => () => {
      if (stopping.current) clearTimeout(stopping.current);
      conn.current?.close();
    },
    [],
  );

  return { start, stop, sendAudio, streaming, speaking, partial, finals, error };
}
