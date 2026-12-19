// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PlotWeaver, useRealtimeTranscription, useSpeech } from "../src/index.js";
import { future, makeToken, mockFetch, wav, wsServer } from "./helpers.js";

let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
});

describe("useSpeech", () => {
  it("speaks and tracks loading", async () => {
    const { fn } = mockFetch([new Response(wav(0.25), { headers: { "x-voice": "maryam" } })]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    const { result } = renderHook(() => useSpeech(client));
    expect(result.current.loading).toBe(false);
    let out: unknown;
    await act(async () => {
      out = await result.current.speak({ text: "Sannu", language: "ha" });
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.speech?.voice).toBe("maryam");
    expect(out).toBe(result.current.speech);
  });

  it("keeps the error", async () => {
    const { fn } = mockFetch([new Response(JSON.stringify({ detail: "Unknown voice" }), { status: 404 })]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn, maxRetries: 0 });
    const { result } = renderHook(() => useSpeech(client));
    await act(async () => {
      await result.current.speak({ text: "x", language: "yo", voice_id: "nobody" });
    });
    expect(result.current.error?.message).toMatch(/Unknown voice/);
  });
});

describe("useRealtimeTranscription", () => {
  it("collects partials and finals", async () => {
    const srv = await wsServer((ws) => {
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          ws.send(JSON.stringify({ event: "speech_started", utterance_id: 1, start_s: 0 }));
          ws.send(JSON.stringify({ event: "partial", text: "How far", utterance_id: 1 }));
          return;
        }
        if (JSON.parse(String(data)).event === "end") {
          // like the API: end only finishes the sentence; the stream stays open
          ws.send(JSON.stringify({ event: "final", text: "How far, my guy", utterance_id: 1, start_s: 0, end_s: 1, language: "pcm", languages: ["pcm"] }));
        }
      });
      ws.on("close", () => undefined);
    });
    close = srv.close;
    const client = new PlotWeaver({ token: makeToken(future()), baseURL: srv.base });
    const { result } = renderHook(() => useRealtimeTranscription(client));
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.streaming).toBe(true);
    act(() => result.current.sendAudio(new Uint8Array(3200)));
    await waitFor(() => expect(result.current.partial).toBe("How far"));
    expect(result.current.speaking).toBe(true);
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.streaming).toBe(false));
    expect(result.current.finals.map((f) => f.text)).toEqual(["How far, my guy"]);
    expect(result.current.partial).toBe("");
    expect(result.current.error).toBeUndefined();
  });
});
