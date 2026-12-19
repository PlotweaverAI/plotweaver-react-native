# Reference

Every method of the PlotWeaver React Native library. All methods return promises.

File arguments take a file URI (`file://...` or `content://...`, as recorders and pickers give them), `{ uri, name?, type? }`, or a Blob. The file is read from disk by the native networking layer, not loaded into JavaScript.

## Client

```ts
const plotweaver = new PlotWeaver({ token, baseURL, timeout, maxRetries, fetch, defaultHeaders });
```

| Option | Default | |
|---|---|---|
| `token` | required | A client token string, or a function that fetches one from your backend. A function is called again shortly before each token expires, and once more if a request is refused as expired. |
| `baseURL` | `https://api.plotweaver.app/v1` | |
| `timeout` | 120 000 | Per request, in milliseconds. |
| `maxRetries` | `2` | Retries for busy engines (429, 502, 503, 504) and network errors. |
| `fetch` | the global `fetch` | Pass `fetch` from `expo/fetch` to stream speech as it is generated. |
| `defaultHeaders` | | Extra headers on every request. |
| `apiKey`, `dangerouslyAllowApiKey` | | For local experiments only: an API key in the app instead of a token. |

Every method also takes request options as its last argument: `{ signal, timeout }`.

## Speech

### `speech.create({ text, language, voice_id, model, mode, fast, normalize })` → `Speech`

Generate speech as a WAV file.

| Parameter | | |
|---|---|---|
| `text` | required | |
| `language` | required | A code (`yo`, `ha`, `ig`, `pcm`, `en`, `sw`...) or a name. |
| `voice_id` | | A built-in voice (`aderonke`, `maryam`, `chinwe`...) or one of your cloned voices. |
| `model` | | `storm-v1`, `storm-gust`, `storm-v3` or `storm-ensemble`. Normally the API picks. |
| `mode` | | `quality` or `speed`. |
| `fast` | `false` | Skip quality retries for lower latency. |
| `normalize` | `true` | Write numbers, money and dates as words first. |

`Speech` has `data` (WAV bytes), `base64()`, `dataUri()`, `duration`, `model`, `voice`, `language`, `characters`, `crossLingual`, `overflow` and `requestId`.

### `speech.stream({ ... })` → `SpeechStream`

The same parameters as `create`, for the five Nigerian languages. Iterate it with `for await` for 24 kHz 16-bit mono PCM chunks, or call `toWav()` or `readAll()`. `cancel()` stops receiving. With React Native's built-in fetch the audio arrives as one chunk; pass `fetch` from `expo/fetch` to the client for real streaming.

### `speech.clone({ text, language, reference_audio, reference_text, model, fast, normalize })` → `Speech`

Speak in a voice cloned from a 4 to 10 second clip, for this one request. `reference_text` is required for languages outside Nigeria. Needs the `voice_cloning` scope.

## Voices

### `voices.list({ language, type })` → `Voice[]`

Voices that can speak `language` (native speakers first), or all. `type` is `builtin` or `cloned`. Each `Voice` has `voice_id`, `name`, `gender`, `native_languages`, `languages`, `cross_lingual`, `sample_url` and `samples`.

### `voices.get(voiceId)` → `Voice`

### `voices.clone({ name, language, file, reference_text, description, consent_prompt_id, rights_confirmed })` → `ClonedVoice`

Create a saved voice from 5 to 10 seconds of one person. Use `ClonedVoice.id` as `voice_id`. Needs the `voice_cloning` scope.

### `voices.consentPrompt({ language })` → `ConsentPrompt`

A short consent sentence for the speaker to read as the clip (Nigerian languages). Pass its `prompt_id` as `consent_prompt_id`.

## Transcriptions

### `transcriptions.create({ file, language, timestamps, keyterms, domain, format })` → `Transcription`

| Parameter | | |
|---|---|---|
| `file` | required | A recording or video. |
| `language` | | Only for the beta languages (`sw`, `zu`, `am`...). The Nigerian languages and mixed speech are detected. |
| `timestamps` | `false` | Return timed `segments`, cut at pauses. |
| `keyterms` | | Strings (`"Lonart\|lo nat"`) or `{ term, sounds_like }` objects. |
| `domain` | | `medical` adds drug names and prescription short forms. |
| `format` | `smart` | `smart` (numbers as digits) or `verbatim` (every word as said). |

`Transcription` has `text`, `raw_text`, `detected_language`, `languages_detected`, `segments` and more.

### `transcriptions.subtitles({ file, format, language, keyterms, domain })` → `string`

An `srt` (default) or `vtt` subtitle file.

### `transcriptions.realtime({ sampleRate, encoding, endpointMs, language, domain, format, keyterms, includeHeartbeats })` → `RealtimeConnection`

| Option | Default | |
|---|---|---|
| `sampleRate` | `16000` | 8000 to 48000. |
| `encoding` | `pcm_s16le` | Or `mulaw`. |
| `endpointMs` | `700` | How long a pause ends a sentence (200 to 5000). |

The connection has `sendAudio(frame)` (bytes or base64), `configure({ keyterms, domain, format })`, `endUtterance()`, `close()`, `on(listener, onEnd)`, `finals` and `audioSeconds`, and is an async iterable of events: `speech_started`, `partial`, `final`, `configured`, `closed`. A failed stream ends with a `RealtimeError`; `reconnectable` says whether a new stream can carry on. A stream the app closes ends without an error.

## Translations

### `translations.create({ text, source_language, target_language })` → `Translation`

Up to 2,000 characters between `en`, `yo`, `ha`, `ig` and `pcm`. `translated_text` is the result.

## Languages

### `languages.list({ service })` → `Language[]`

Every language, or those supporting `service`: `tts`, `tts_clone`, `asr` or `translation`.

### `languages.get(code)` → `Language`

## Documents

### `documents.text({ file, url })` → `DocumentText`

The readable text of a web page, PDF, Word or text file. Not billed. Needs the `documents` scope.

## Hooks

### `useSpeech(client)`

Returns `{ speak, speech, loading, error }`. `speak(params)` resolves to the `Speech` (or `undefined` if it failed, with `error` set). A newer call replaces one still in flight.

### `useRealtimeTranscription(client, options)`

Takes the `realtime()` options plus `onEvent`. Returns `{ start, stop, sendAudio, streaming, speaking, partial, finals, error }`. `stop()` finishes a sentence still being spoken before it closes.

## Helpers

- `pcmToWav(pcm, sampleRate = 24000)`: wrap raw PCM in a WAV header.
- `wavDuration(bytes)`: the length of a WAV file in seconds.
- `toBase64(bytes)`, `fromBase64(text)`.
- `tokenExpiry(token)`: when a client token expires (milliseconds since 1970).

## Errors

See [Errors](README.md#errors) in the README.
