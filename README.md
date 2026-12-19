# PlotWeaver React Native SDK

<p align="center"><img src="https://raw.githubusercontent.com/PlotweaverAI/plotweaver-react-native/main/assets/banner.png" alt="PlotWeaver React Native SDK" width="100%"></p>

[![npm](https://img.shields.io/npm/v/@plotweaverai/react-native?style=flat&labelColor=001F22&color=C5FF00)](https://www.npmjs.com/package/@plotweaverai/react-native)
[![License](https://img.shields.io/badge/license-Apache%202.0-C5FF00?labelColor=001F22)](https://github.com/PlotweaverAI/plotweaver-react-native/blob/main/LICENSE)
[![X](https://img.shields.io/badge/X-plotweaverapp-C5FF00?labelColor=001F22)](https://x.com/plotweaverapp)

The official React Native and Expo library for the [PlotWeaver](https://www.plotweaver.app) API: speech AI for African languages.

Text to speech, voice cloning, speech to text (recordings and live), and translation in Yorùbá, Hausa, Igbo, Nigerian Pidgin, Nigerian English and many more African languages, from your iOS and Android app. Pure JavaScript: no native module, so it runs in Expo Go and bare React Native alike.

Full guide and reference: **[www.plotweaver.app/docs/sdks/react-native](https://www.plotweaver.app/docs/sdks/react-native)**

## Install

```bash
npm install @plotweaverai/react-native
```

React Native 0.74 or newer, or Expo SDK 51 or newer. Fully typed.

## Keys and tokens

Create an API key in the [PlotWeaver app](https://app.plotweaver.app) under **API Keys**. The key stays on your server: anyone can pull a key out of an app, so this library refuses one.

Your server mints a **short-lived client token** with its key and hands it to your signed-in user:

```ts
// On your server, with the PlotWeaver JavaScript library (npm install plotweaver)
import { PlotWeaver } from "plotweaver";

const plotweaver = new PlotWeaver(); // reads PLOTWEAVER_API_KEY

app.get("/plotweaver-token", requireUser, async (req, res) => {
  const { token } = await plotweaver.tokens.create({ scopes: ["speech", "transcription"], ttl_seconds: 900 });
  res.json({ token });
});
```

In the app, pass a function that fetches a token from your backend. The library calls it again shortly before each token expires:

```ts
import { PlotWeaver } from "@plotweaverai/react-native";

export const plotweaver = new PlotWeaver({
  token: async () => {
    const res = await fetch("https://your-backend.com/plotweaver-token", { headers: { Authorization: `Bearer ${session}` } });
    return (await res.json()).token;
  },
});
```

A token works only for its scopes (`speech`, `transcription`, `translation`, `documents`, `voice_cloning`), lasts up to an hour, and is billed to the key that minted it. Revoking the key stops all of its tokens. The Python library mints them too: `client.tokens.create(...)`.

## Models

You rarely need to choose a model: send a language and, if you like, a voice, and the API picks the right one. Pin one with `model` when you need to.

| Model | ID | Best for |
|---|---|---|
| STORM v1.5 | `storm-v1` | Built-in voices for Yorùbá, Hausa, Igbo, Nigerian Pidgin and Nigerian English |
| STORM Gust 1.0 | `storm-gust` | Voice cloning and the fastest streaming in the five Nigerian languages, for voice agents and calls |
| STORM Ensemble 3.0 | `storm-ensemble` | Built-in voices for 57 African languages outside Nigeria |
| STORM v3 | `storm-v3` | 70 African languages, with a preset or cloned voice |
| STORM ASR 2.0 | | Speech to text for the five Nigerian languages and speech that mixes them |
| STORM ASR 3.0 (beta) | | Speech to text for 20 more African languages, such as Swahili, Zulu and Amharic |
| STORM MT 2.0 | | Translation in all 20 directions between `en`, `yo`, `ha`, `ig` and `pcm` |

## Text to speech

Speech comes back as a WAV file. Write it to the cache and play it with any audio library. With Expo:

```ts
import { File, Paths } from "expo-file-system";
import { createAudioPlayer } from "expo-audio";

const speech = await plotweaver.speech.create({
  text: "Ẹ kú àárọ̀, ẹ káàbọ̀ sí PlotWeaver.",
  language: "yo",
  voice_id: "aderonke",
});

const file = new File(Paths.cache, "greeting.wav");
file.create({ overwrite: true });
file.write(speech.data);
createAudioPlayer(file.uri).play();
```

`speech.base64()` gives the file as base64 (for `react-native-fs` and similar), and `speech.dataUri()` as a `data:` URI for short clips. `speech.duration`, `speech.voice` and `speech.model` say what you got.

Numbers, money and dates are read as words for you (`₦25,000` becomes "twenty-five thousand naira").

### From a component

```tsx
import { useSpeech } from "@plotweaverai/react-native";

function SayHello() {
  const { speak, loading, error } = useSpeech(plotweaver);
  return (
    <Button
      title={loading ? "..." : "Say hello"}
      disabled={loading}
      onPress={async () => {
        const speech = await speak({ text: "Sannu, yaya kake?", language: "ha" });
        if (speech) play(speech);
      }}
    />
  );
}
```

### Streaming

For live conversations in the five Nigerian languages, audio starts in about 0.1 seconds. React Native's own `fetch` hands over the whole body at once, so give the client Expo's streaming `fetch` to get chunks as they are made:

```ts
import { fetch } from "expo/fetch";

const live = new PlotWeaver({ token: getToken, fetch });
const stream = await live.speech.stream({ text: "Báwo ni", language: "yo" });
for await (const chunk of stream) {
  pcmPlayer.write(chunk); // 24 kHz, 16-bit, mono PCM
}
```

`await stream.toWav()` collects the whole stream into a WAV file instead.

## Voices

```ts
const voices = await plotweaver.voices.list({ language: "ig" }); // native speakers first
voices.forEach((v) => console.log(v.voice_id, v.name, v.sample_url));
```

### Clone a voice

The token needs the `voice_cloning` scope. Only with the speaker's permission.

```ts
const voice = await plotweaver.voices.clone({
  name: "My voice",
  language: "yo",
  file: recorder.uri, // 5 to 10 seconds of one person, quiet room
  rights_confirmed: true,
});
const speech = await plotweaver.speech.create({ text: "Ẹ kú àárọ̀.", language: "yo", voice_id: voice.id });
```

## Speech to text

Files are sent by their URI, straight from disk: a recording, or `{ uri, name, type }` from a document picker. The five Nigerian languages and speech that mixes them are detected for you, and numbers come back as digits.

```ts
import { RecordingPresets, useAudioRecorder } from "expo-audio";

const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
// ... recorder.record(), then await recorder.stop()

const t = await plotweaver.transcriptions.create({ file: recorder.uri! });
console.log(t.text);               // the transcript
console.log(t.detected_language);  // yo, ha, ig, pcm or en
console.log(t.languages_detected); // every language heard, for code-switched speech
```

Add `timestamps: true` for timed segments, `keyterms` for names and specialist words, `domain: "medical"` for drug names and prescription short forms, or call `subtitles()` for an SRT or VTT file. For the 20 beta languages, give `language` (for example `"sw"`).

### Live

For voice agents and live captions: send microphone audio as it is captured, and get each sentence as the speaker finishes it. Any library that gives you raw 16-bit PCM works; here with `react-native-live-audio-stream`, whose base64 frames go straight in:

```tsx
import LiveAudioStream from "react-native-live-audio-stream";
import { useRealtimeTranscription } from "@plotweaverai/react-native";

function Captions() {
  const live = useRealtimeTranscription(plotweaver, { sampleRate: 16000 });

  useEffect(() => {
    LiveAudioStream.init({ sampleRate: 16000, channels: 1, bitsPerSample: 16, audioSource: 6, bufferSize: 2048, wavFile: "" });
    const sub = LiveAudioStream.on("data", live.sendAudio);
    return () => sub?.remove?.();
  }, [live.sendAudio]);

  const toggle = async () => {
    if (live.streaming) {
      LiveAudioStream.stop();
      live.stop(); // finishes the sentence being spoken first
    } else {
      await live.start();
      LiveAudioStream.start();
    }
  };

  return (
    <View>
      <Button title={live.streaming ? "Stop" : "Start"} onPress={toggle} />
      <Text>{live.finals.map((f) => f.text).join(" ")} {live.partial}</Text>
      {live.error && <Text>{live.error.message}</Text>}
    </View>
  );
}
```

`live.speaking` is true while someone talks, which is the moment a voice agent should stop speaking. Pass `onEvent` to see every event. Without the hook, `plotweaver.transcriptions.realtime()` returns the connection: send audio with `sendAudio()` and read events with `for await` or `conn.on(...)`. When a stream fails, `error.reconnectable` says whether opening a new one can carry on.

## Translation

```ts
const t = await plotweaver.translations.create({
  text: "How are you doing today?",
  source_language: "en",
  target_language: "ha",
});
console.log(t.translated_text);
```

## Documents

The readable text of a web page, PDF or Word file, ready to speak. Not billed. The token needs the `documents` scope.

```ts
const doc = await plotweaver.documents.text({ url: "https://example.com/news/story" });
```

## Errors

Every failure is a `PlotWeaverError`. Errors from the API are an `APIError` with `status`, `code` and `requestId`:

| Error | Status | When |
|---|---|---|
| `BadRequestError` | 400 | Something in the request is not valid |
| `AuthenticationError` | 401 | Missing, invalid, revoked or expired token (one fresh token is fetched before this is thrown) |
| `PaymentRequiredError` | 402 | No active plan or balance on the account behind the token |
| `PermissionDeniedError` | 403 | For example a token used outside its scopes (`code` is `token_scope`) |
| `NotFoundError` | 404 | For example an unknown voice |
| `RequestTooLargeError`, `UnprocessableEntityError` | 413, 422 | The file is too big, or a field is out of range |
| `RateLimitError` | 429 | Rate limit, this month's allowance (`usage_limit_reached`) or an engine at capacity |
| `InternalServerError` | 5xx | Something failed on our side; quote `requestId` to support |
| `APIConnectionError`, `APITimeoutError` | | The API could not be reached in time |

Busy engines (429, 502, 503, 504) and network errors are retried twice with backoff, honouring `Retry-After`. A used-up allowance is not retried. Set `maxRetries` and `timeout` on the client to change this.

## Links

- [Reference](https://github.com/PlotweaverAI/plotweaver-react-native/blob/main/reference.md): every method and parameter
- [API documentation](https://github.com/PlotweaverAI/Plotweaver-api-docs)
- [Pricing](https://www.plotweaver.app/pricing)
- [PlotWeaver app](https://app.plotweaver.app)
- Other SDKs: [Python](https://github.com/PlotweaverAI/plotweaver-python), [JavaScript and TypeScript](https://github.com/PlotweaverAI/plotweaver-js), [Flutter and Dart](https://github.com/PlotweaverAI/plotweaver-flutter)

## Contributing

Issues and pull requests are welcome. For anything larger than a small fix, open an issue first so we can agree on the approach. Run the checks before you send a change (Node 22 or newer):

```bash
npm ci && npm run typecheck && npm test && npm run build
```

## Support

Write to [info@plotweaver.app](mailto:info@plotweaver.app) and include the request id from the error or response you are asking about. Report security issues to the same address.

## License

Apache 2.0. See [LICENSE](https://github.com/PlotweaverAI/plotweaver-react-native/blob/main/LICENSE).
