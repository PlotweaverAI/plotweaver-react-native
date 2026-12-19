import { afterEach, describe, expect, it } from "vitest";
import { PlotWeaver, RealtimeError, type RealtimeEvent } from "../src/index.js";
import { future, makeToken, wsServer } from "./helpers.js";

let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
});

describe("realtime", () => {
  it("streams events with the token in the query string", async () => {
    const seen: unknown[] = [];
    let bytes = 0;
    const srv = await wsServer((ws, url) => {
      seen.push(url);
      ws.send(JSON.stringify({ event: "speech_started", utterance_id: 1, start_s: 0.1 }));
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          bytes += (data as Buffer).length;
          return;
        }
        const m = JSON.parse(String(data));
        if (m.event === "end") {
          ws.send(JSON.stringify({ event: "partial", text: "Ẹ kú", utterance_id: 1 }));
          ws.send(JSON.stringify({ event: "final", text: "Ẹ kú àárọ̀", utterance_id: 1, start_s: 0.1, end_s: 1, language: "yo", languages: ["yo"] }));
          ws.send(JSON.stringify({ event: "closed", reason: "done", audio_seconds: bytes / 32000 }));
          ws.close(1000);
        }
      });
    });
    close = srv.close;
    const token = makeToken(future());
    const client = new PlotWeaver({ token, baseURL: srv.base });
    const conn = await client.transcriptions.realtime({ sampleRate: 16000 });
    conn.sendAudio(Buffer.from(new Uint8Array(3200)).toString("base64"));
    conn.sendAudio(new Uint8Array(new ArrayBuffer(6400), 0, 3200));
    conn.endUtterance();
    const events: RealtimeEvent[] = [];
    for await (const e of conn) events.push(e);
    expect(events.map((e) => e.event)).toEqual(["speech_started", "partial", "final", "closed"]);
    expect(conn.audioSeconds).toBe(0.2);
    expect(seen[0]).toContain("sample_rate=16000");
    expect(seen[0]).toContain(`api_key=${encodeURIComponent(token)}`);
  });

  it("delivers events to a listener", async () => {
    const srv = await wsServer((ws) => {
      ws.send(JSON.stringify({ event: "final", text: "Sannu", utterance_id: 1, start_s: 0, end_s: 1, language: "ha", languages: ["ha"] }));
      ws.send(JSON.stringify({ event: "closed", reason: "done", audio_seconds: 1 }));
      ws.close(1000);
    });
    close = srv.close;
    const client = new PlotWeaver({ token: makeToken(future()), baseURL: srv.base });
    const conn = await client.transcriptions.realtime();
    const got = await new Promise<RealtimeEvent[]>((resolve) => {
      const list: RealtimeEvent[] = [];
      conn.on((e) => {
        list.push(e);
        if (e.event === "closed") resolve(list);
      });
    });
    expect(got.map((e) => e.event)).toEqual(["final", "closed"]);
  });

  it("ends with a RealtimeError the app can act on", async () => {
    const srv = await wsServer((ws) => {
      ws.send(JSON.stringify({ event: "error", status: 502, detail: "Engine restarting" }));
      ws.send(JSON.stringify({ event: "closed", reason: "error", audio_seconds: 0 }));
      ws.close(1011);
    });
    close = srv.close;
    const client = new PlotWeaver({ token: makeToken(future()), baseURL: srv.base });
    const conn = await client.transcriptions.realtime();
    const err = await (async () => {
      for await (const _ of conn) {
        /* drain */
      }
    })().catch((e) => e);
    expect(err).toBeInstanceOf(RealtimeError);
    expect(err.status).toBe(502);
    expect(err.reconnectable).toBe(true);
  });

  it("ends cleanly when the app closes it", async () => {
    const srv = await wsServer(() => undefined);
    close = srv.close;
    const client = new PlotWeaver({ token: makeToken(future()), baseURL: srv.base });
    const conn = await client.transcriptions.realtime();
    const ended = new Promise<unknown>((resolve) => conn.on(() => undefined, resolve));
    conn.close();
    expect(await ended).toBeUndefined();
  });
});
