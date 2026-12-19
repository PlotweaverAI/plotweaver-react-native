import { APIConnectionError, APITimeoutError, PlotWeaverError, errorFor } from "./errors.js";
import type { FileInput } from "./types.js";
import { fromBase64 } from "./base64.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.plotweaver.app/v1";
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_RETRIES = 2;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const NO_RETRY_CODES = new Set(["usage_limit_reached"]);
const MAX_RETRY_WAIT_MS = 30_000;

export interface ClientOptions {
  /**
   * A short-lived client token minted by your server (`client.tokens.create()` in any PlotWeaver
   * server SDK). Pass a function that fetches one from your backend: it is called again shortly
   * before each token expires, and once more if a request is refused as expired.
   */
  token?: string | (() => string | Promise<string>) | undefined;
  /**
   * An API key. Refused unless `dangerouslyAllowApiKey` is set: anyone can pull a key out of an
   * app bundle. Use a token in apps.
   */
  apiKey?: string | undefined;
  /** For local experiments only: allow an API key in the app instead of a token. */
  dangerouslyAllowApiKey?: boolean | undefined;
  /** Defaults to `https://api.plotweaver.app/v1`. */
  baseURL?: string | undefined;
  /** Per request, in milliseconds. Default 120 000. */
  timeout?: number | undefined;
  /** Retries for busy engines (429, 502, 503, 504) and network errors. Default 2. */
  maxRetries?: number | undefined;
  /**
   * A custom fetch. Pass `fetch` from `expo/fetch` to play streamed speech as it arrives:
   * React Native's built-in fetch returns the whole body at once.
   */
  fetch?: typeof fetch | undefined;
  defaultHeaders?: Record<string, string> | undefined;
}

export interface RequestOptions {
  /** Cancel the request. */
  signal?: AbortSignal | undefined;
  /** Override the client timeout for this request (milliseconds). */
  timeout?: number | undefined;
}

export interface Req {
  method: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null> | undefined;
  json?: unknown;
  form?: FormData | undefined;
  timeout?: number | undefined;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(abortError(signal));
    });
  });

/** The reason an AbortSignal fired (older React Native signals carry no reason). */
export function abortError(signal: AbortSignal): unknown {
  return (signal as { reason?: unknown }).reason ?? new PlotWeaverError("The request was cancelled");
}

function waitMs(attempt: number, res?: Response): number {
  const ra = res?.headers.get("retry-after");
  if (ra && !Number.isNaN(Number(ra))) return Math.min(Number(ra) * 1000, MAX_RETRY_WAIT_MS);
  return Math.min(500 * 2 ** attempt + Math.random() * 250, MAX_RETRY_WAIT_MS);
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text || null;
  }
}

const TOKEN_PREFIX = "pw_tmp_";
const REFRESH_EARLY_MS = 30_000;

/** When a client token expires (ms since epoch), read from its payload; undefined if unreadable. */
export function tokenExpiry(token: string): number | undefined {
  try {
    const body = token.slice(TOKEN_PREFIX.length).split(".")[0] ?? "";
    const b64 = body.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (body.length % 4)) % 4);
    const text = new TextDecoder().decode(fromBase64(b64));
    const e = (JSON.parse(text) as { e?: number }).e;
    return typeof e === "number" ? e * 1000 : undefined;
  } catch {
    return undefined;
  }
}

export class Transport {
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly fetch: typeof fetch;
  private readonly headers: Record<string, string>;

  constructor(opts: ClientOptions = {}) {
    const token = opts.token;
    const key = token === undefined ? opts.apiKey : undefined;
    if (!key && token === undefined) {
      throw new PlotWeaverError(
        "No token. Pass { token: async () => ... } that fetches a client token from your backend, " +
          "which mints it with its API key (client.tokens.create() in the PlotWeaver server SDKs).",
      );
    }
    if (key && !key.startsWith(TOKEN_PREFIX) && !opts.dangerouslyAllowApiKey) {
      throw new PlotWeaverError(
        "PlotWeaver API keys must not be shipped in an app, where anyone can pull them out. " +
          "Mint a short-lived token on your server and pass { token } here.",
      );
    }
    if (typeof token === "function") this.tokenSource = token;
    else this.current = token ?? key;
    this.baseURL = (opts.baseURL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = opts.timeout ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.headers = { "X-PlotWeaver-Client": `plotweaver-react-native/${VERSION}`, ...opts.defaultHeaders };
  }

  private tokenSource?: () => string | Promise<string>;
  private current?: string | undefined;
  private currentExpiry?: number | undefined;

  /** The key or token to send: a token from the source is refreshed shortly before it expires. */
  async credential(forceRefresh = false): Promise<string> {
    if (!this.tokenSource) return this.current!;
    const stale = this.currentExpiry !== undefined && this.currentExpiry - Date.now() < REFRESH_EARLY_MS;
    if (forceRefresh || !this.current || stale) {
      const t = await this.tokenSource();
      if (!t) throw new PlotWeaverError("The token function returned no token");
      this.current = t;
      this.currentExpiry = tokenExpiry(t);
    }
    return this.current;
  }

  url(path: string, query?: Req["query"]): string {
    // React Native's URL has no working searchParams, so the query string is built by hand
    return this.baseURL + path + queryString(query);
  }

  /** Send a request with retries; resolves to a successful Response, or throws the matching error. */
  async send(req: Req, opts: RequestOptions = {}): Promise<Response> {
    const url = this.url(req.path, req.query);
    const timeout = opts.timeout ?? req.timeout ?? this.timeout;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const credential = await this.credential();
      const ctrl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeout);
      const onAbort = () => ctrl.abort();
      opts.signal?.addEventListener("abort", onAbort);
      let res: Response;
      try {
        const headers: Record<string, string> = { ...this.headers, "X-API-Key": credential };
        let body: BodyInit | undefined;
        if (req.form) body = req.form;
        else if (req.json !== undefined) {
          headers["Content-Type"] = "application/json";
          body = JSON.stringify(req.json);
        }
        res = await this.fetch(url, { method: req.method, headers, body, signal: ctrl.signal });
      } catch (e) {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
        if (opts.signal?.aborted) throw abortError(opts.signal);
        if (attempt < this.maxRetries) {
          await sleep(waitMs(attempt), opts.signal);
          continue;
        }
        if (timedOut) throw new APITimeoutError(`Request timed out: ${req.method} ${req.path}`);
        throw new APIConnectionError(`Could not reach PlotWeaver: ${(e as Error)?.message ?? e}`);
      }
      // the timer keeps running while a streamed body is read; only clear it for whole responses
      const finish = () => {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
      };
      if (res.ok) {
        (res as Response & { _finish?: () => void })._finish = finish;
        return res;
      }
      const body = await readBody(res);
      finish();
      const err = errorFor(res.status, body, res.headers);
      if (res.status === 401 && this.tokenSource && !refreshed) {
        // the token ran out (or was minted by a key since rotated): fetch a fresh one once
        refreshed = true;
        await this.credential(true);
        attempt--;
        continue;
      }
      if (attempt < this.maxRetries && RETRY_STATUS.has(res.status) && !NO_RETRY_CODES.has(err.code ?? "")) {
        await sleep(waitMs(attempt, res), opts.signal);
        continue;
      }
      throw err;
    }
  }

  async json<T>(req: Req, opts?: RequestOptions): Promise<T> {
    const res = await this.send(req, opts);
    try {
      return (await res.json()) as T;
    } finally {
      done(res);
    }
  }

  async empty(req: Req, opts?: RequestOptions): Promise<void> {
    const res = await this.send(req, opts);
    await res.arrayBuffer().catch(() => undefined);
    done(res);
  }
}

/** Stop the timeout timer of a finished response. */
export function done(res: Response): void {
  (res as Response & { _finish?: () => void })._finish?.();
}

/** Form fields as the API expects them: booleans as true/false, lists as JSON. */
export function formValue(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function queryString(query?: Req["query"]): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

const MIME: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  webm: "audio/webm",
  flac: "audio/flac",
  caf: "audio/x-caf",
  "3gp": "audio/3gpp",
  mov: "video/quicktime",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
};

function guessType(name: string): string {
  const ext = name.split("?")[0]!.split(".").pop()?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/**
 * A file part as React Native's FormData sends it: `{ uri, name, type }` is read from disk by the
 * native networking layer, so recordings and picked files upload without being loaded into JS.
 */
function filePart(file: FileInput, defaultName: string): { part: unknown; name?: string } {
  if (typeof file === "string") {
    const name = file.split("?")[0]!.split("/").pop() || defaultName;
    return { part: { uri: file, name, type: guessType(name) } };
  }
  if (typeof Blob !== "undefined" && file instanceof Blob) {
    const name = (file as Blob & { name?: string }).name || defaultName;
    return { part: file, name };
  }
  if (file && typeof file === "object" && "uri" in file) {
    const name = file.name || file.uri.split("?")[0]!.split("/").pop() || defaultName;
    return { part: { uri: file.uri, name, type: file.type || guessType(name) } };
  }
  throw new PlotWeaverError(
    "Unsupported file: pass a file URI (a recording or picked file, file:// or content://), " +
      "{ uri, name?, type? } or a Blob",
  );
}

export function buildForm(
  fields: Record<string, unknown>,
  files: Record<string, { file: FileInput; defaultName: string } | undefined> = {},
): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    const s = formValue(v);
    if (s !== undefined) form.append(k, s);
  }
  for (const [k, f] of Object.entries(files)) {
    if (!f) continue;
    const { part, name } = filePart(f.file, f.defaultName);
    if (name !== undefined) form.append(k, part as Blob, name);
    else form.append(k, part as Blob);
  }
  return form;
}

export function clean<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) out[k] = v;
  return out as Partial<T>;
}
