import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthenticationError,
  PermissionDeniedError,
  PlotWeaver,
  PlotWeaverError,
  RateLimitError,
  fromBase64,
  toBase64,
  tokenExpiry,
} from "../src/index.js";
import { future, jsonRes, makeToken, mockFetch, wav } from "./helpers.js";

afterEach(() => vi.unstubAllGlobals());

describe("credentials", () => {
  it("needs a token", () => {
    expect(() => new PlotWeaver({})).toThrow(/No token/);
  });

  it("refuses an API key in an app", () => {
    expect(() => new PlotWeaver({ apiKey: "pw_prod_abc" })).toThrow(/must not be shipped/);
    expect(() => new PlotWeaver({ apiKey: "pw_prod_abc", dangerouslyAllowApiKey: true })).not.toThrow();
  });

  it("accepts a token passed as apiKey", () => {
    expect(() => new PlotWeaver({ apiKey: makeToken(future()) })).not.toThrow();
  });

  it("reads a token's expiry", () => {
    expect(tokenExpiry(makeToken(1_900_000_000))).toBe(1_900_000_000_000);
    expect(tokenExpiry("pw_tmp_garbage")).toBeUndefined();
  });
});

describe("speech", () => {
  it("creates speech with a token from a function", async () => {
    const token = makeToken(future());
    const getToken = vi.fn(async () => token);
    const { fn, calls } = mockFetch([
      new Response(wav(0.5), { headers: { "content-type": "audio/wav", "x-voice": "aderonke", "x-model": "storm-v1" } }),
    ]);
    const client = new PlotWeaver({ token: getToken, fetch: fn });
    const speech = await client.speech.create({ text: "Ẹ kú àárọ̀", language: "yo", voice_id: "aderonke" });
    expect(calls[0]!.url).toBe("https://api.plotweaver.app/v1/speech");
    expect(calls[0]!.headers["X-API-Key"]).toBe(token);
    expect(calls[0]!.headers["X-PlotWeaver-Client"]).toMatch(/^plotweaver-react-native\//);
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ text: "Ẹ kú àárọ̀", language: "yo", voice_id: "aderonke" });
    expect(speech.voice).toBe("aderonke");
    expect(speech.duration).toBeCloseTo(0.5);
    expect(speech.dataUri().startsWith("data:audio/wav;base64,UklGR")).toBe(true);
    expect(fromBase64(speech.base64())).toEqual(speech.data);
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it("falls back to one chunk when fetch cannot stream", async () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    const res = new Response(pcm, { headers: { "x-model": "storm-gust" } });
    Object.defineProperty(res, "body", { value: null });
    const { fn } = mockFetch([res]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    const stream = await client.speech.stream({ text: "Báwo ni", language: "yo" });
    const chunks: Uint8Array[] = [];
    for await (const c of stream) chunks.push(c);
    expect(chunks).toEqual([pcm]);
    expect(stream.model).toBe("storm-gust");
  });

  it("streams chunks when fetch can", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([1, 2]));
        c.enqueue(new Uint8Array([3, 4]));
        c.close();
      },
    });
    const { fn } = mockFetch([new Response(body)]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    const wavBytes = await (await client.speech.stream({ text: "Sannu", language: "ha" })).toWav();
    expect(wavBytes.length).toBe(48);
  });
});

describe("requests", () => {
  it("builds query strings by hand", async () => {
    const { fn, calls } = mockFetch([jsonRes([])]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    await client.voices.list({ language: "yo", type: "builtin" });
    expect(calls[0]!.url).toBe("https://api.plotweaver.app/v1/voices?language=yo&type=builtin");
  });

  it("uploads a file URI as a React Native file part", async () => {
    const appended: Array<[string, unknown, string | undefined]> = [];
    class FakeForm {
      append(k: string, v: unknown, name?: string) {
        appended.push([k, v, name]);
      }
    }
    vi.stubGlobal("FormData", FakeForm);
    const { fn } = mockFetch([jsonRes({ text: "ok", detected_language: "yo" })]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    await client.transcriptions.create({ file: "file:///data/cache/rec-1.m4a", keyterms: ["Lonart|lo nat"], timestamps: true });
    expect(appended).toContainEqual(["file", { uri: "file:///data/cache/rec-1.m4a", name: "rec-1.m4a", type: "audio/mp4" }, undefined]);
    expect(appended).toContainEqual(["keyterms", '["Lonart|lo nat"]', undefined]);
    expect(appended).toContainEqual(["timestamps", "segment", undefined]);
  });

  it("keeps the name and type a picker gives", async () => {
    const appended: Array<[string, unknown]> = [];
    vi.stubGlobal(
      "FormData",
      class {
        append(k: string, v: unknown) {
          appended.push([k, v]);
        }
      },
    );
    const { fn } = mockFetch([jsonRes({ id: "v1" })]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    await client.voices.clone({
      name: "Me",
      language: "yo",
      file: { uri: "content://media/42", name: "me.wav", type: "audio/wav" },
      rights_confirmed: true,
    });
    expect(appended).toContainEqual(["file", { uri: "content://media/42", name: "me.wav", type: "audio/wav" }]);
    expect(appended).toContainEqual(["rights_confirmed", "true"]);
  });

  it("rejects bytes, which React Native cannot upload", async () => {
    const client = new PlotWeaver({ token: makeToken(future()), fetch: mockFetch([]).fn });
    await expect(client.transcriptions.create({ file: new Uint8Array(4) as never })).rejects.toThrow(PlotWeaverError);
  });

  it("fetches a fresh token once when one is refused", async () => {
    const tokens = [makeToken(future(), "a"), makeToken(future(), "b")];
    const getToken = vi.fn(async () => tokens.shift()!);
    const { fn, calls } = mockFetch([jsonRes({ detail: "Token expired" }, 401), jsonRes({ translated_text: "Sannu" })]);
    const client = new PlotWeaver({ token: getToken, fetch: fn });
    const t = await client.translations.create({ text: "Hello", source_language: "en", target_language: "ha" });
    expect(t.translated_text).toBe("Sannu");
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(calls[0]!.headers["X-API-Key"]).not.toBe(calls[1]!.headers["X-API-Key"]);
  });

  it("does not loop on a second 401", async () => {
    const { fn } = mockFetch([jsonRes({ detail: "no" }, 401), jsonRes({ detail: "no" }, 401)]);
    const client = new PlotWeaver({ token: async () => makeToken(future()), fetch: fn });
    await expect(client.languages.list()).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("refreshes a token about to expire before sending", async () => {
    const soon = Math.floor(Date.now() / 1000) + 10;
    const tokens = [makeToken(soon, "a"), makeToken(future(), "b")];
    const getToken = vi.fn(async () => tokens.shift()!);
    const { fn } = mockFetch([jsonRes([]), jsonRes([])]);
    const client = new PlotWeaver({ token: getToken, fetch: fn });
    await client.languages.list();
    await client.languages.list();
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("reports a scope error", async () => {
    const { fn } = mockFetch([jsonRes({ detail: { code: "token_scope", message: "Not allowed" } }, 403)]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    const err = await client.documents.text({ url: "https://example.com" }).catch((e) => e);
    expect(err).toBeInstanceOf(PermissionDeniedError);
    expect(err.code).toBe("token_scope");
  });

  it("retries a busy engine but not a used-up allowance", async () => {
    const { fn, calls } = mockFetch([
      jsonRes({ detail: "busy" }, 503, { "retry-after": "0" }),
      jsonRes([{ code: "yo" }]),
      jsonRes({ detail: { code: "usage_limit_reached", message: "Limit" } }, 429, { "retry-after": "0" }),
    ]);
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn });
    expect(await client.languages.list()).toEqual([{ code: "yo" }]);
    await expect(client.languages.list()).rejects.toBeInstanceOf(RateLimitError);
    expect(calls.length).toBe(3);
  });

  it("times out", async () => {
    const fn = ((_u: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
    const client = new PlotWeaver({ token: makeToken(future()), fetch: fn, timeout: 20, maxRetries: 0 });
    await expect(client.languages.list()).rejects.toThrow(/timed out/);
  });
});

describe("base64", () => {
  it("round-trips every length", () => {
    for (let n = 0; n < 10; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 200) % 256);
      const b64 = toBase64(bytes);
      expect(b64).toBe(Buffer.from(bytes).toString("base64"));
      expect(fromBase64(b64)).toEqual(bytes);
    }
  });
});
