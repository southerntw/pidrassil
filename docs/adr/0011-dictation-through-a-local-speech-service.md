# Dictation: the page cuts Phrases, a local Speech service reads them

Dictation needs a speech model, and no API key: the model runs on the keeper's machine. Parakeet TDT 0.6B v3 (int8,
through sherpa-onnx) is accurate, reads punctuation and capitals, and turns a few seconds of speech into text in well
under a second on a CPU. It is not a streaming model, so text comes a Phrase at a time, after each pause.

It runs in a **Speech service** of its own (`voice/`, node with the `sherpa-onnx-node` package), not in the keeper:
`lib/` takes no npm packages (ADR 0001), and a model of 600 MB and a native runtime have no place on every agent
machine a keeper copies itself to. `voice/` is not copied there. Node rather than python because node is already
there, and python's packages need a venv that a stock Debian python cannot make without `apt install`. The keeper only forwards (`lib/voice.mjs`), and finds the service at `PIDRASSIL_VOICE_URL`
(`http://127.0.0.1:4749` unless set). The keeper does not start it: without it, the microphone button is not shown.

The page hears the pauses (`public/dictation.js`, by loudness) and sends each Phrase with one POST, as 16 kHz 16-bit
PCM. A Phrase is a few seconds, so a POST is a small request, it needs no WebSocket (ADR 0005), and the token and
the `/m/` proxy are unchanged. The page always sends to the keeper it came from, so a chat on another machine is
dictated with this machine's model.

## Considered Options

- **The browser's Web Speech API.** No setup, but Chrome sends the audio to Google, Firefox has none, and the
  Android WebView does not offer it.
- **The model in the page** (onnxruntime-web). 600 MB on every device, slow on a phone.
- **Streaming the microphone over a WebSocket, pauses heard by the service** (as Pi Roam does). Better pause detection
  (Silero VAD), but a hand-written WebSocket server in the keeper. Revisit if loudness proves too crude.
- **A streaming model** for words as they are spoken. Less accurate than Parakeet; a Phrase at a time is enough to
  dictate a message.
