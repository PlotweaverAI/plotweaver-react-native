import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

export function makeToken(expSeconds: number, nonce = "a"): string {
  const payload = Buffer.from(JSON.stringify({ k: "1", s: ["speech"], e: expSeconds, n: nonce })).toString("base64url");
  return `pw_tmp_${payload}.sig`;
}

export const future = () => Math.floor(Date.now() / 1000) + 900;

export function wav(seconds = 0.5, rate = 24000): Uint8Array {
  const pcm = new Uint8Array(Math.round(seconds * rate) * 2);
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  s(8, "WAVE");
  s(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, "data");
  v.setUint32(40, pcm.length, true);
  return out;
}

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch that answers from a list of responses and records each call. */
export function mockFetch(responses: Array<Response | (() => Response)>) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body });
    const r = responses.shift();
    if (!r) throw new Error("no more responses");
    return typeof r === "function" ? r() : r;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

export function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export function wsServer(onConnect: (ws: WebSocket, url: string) => void): Promise<{ base: string; close: () => void }> {
  return new Promise((resolve) => {
    const server = new WebSocketServer({ port: 0 }, () => {
      const { port } = server.address() as AddressInfo;
      resolve({ base: `http://127.0.0.1:${port}/v1`, close: () => server.close() });
    });
    server.on("connection", (ws, req) => onConnect(ws, req.url ?? ""));
  });
}
