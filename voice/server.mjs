#!/usr/bin/env node
// pidrassil's Speech service (docs/adr/0011): turns each Phrase of a Dictation into text with Parakeet TDT 0.6B v3
// (int8, through sherpa-onnx), on this machine's CPU. The keeper is its one client (lib/voice.mjs); it listens on
// 127.0.0.1 only. The model is downloaded on the first start (about 640 MB) and kept in pidrassil's data folder.
//
//   GET  /health  -> { ok: true, model }, or 503 { ok: false, error } while the model loads or when it could not
//   POST /phrase  16 kHz mono 16-bit little-endian PCM -> { text, ms }   (one Phrase; at most MAX_SECONDS of it)
//
// PIDRASSIL_VOICE_PORT (4749), PIDRASSIL_VOICE_MODEL (a folder with encoder/decoder/joiner .onnx and tokens.txt),
// PIDRASSIL_VOICE_THREADS (2).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import sherpa from 'sherpa-onnx-node';

const PORT = +(process.env.PIDRASSIL_VOICE_PORT || 4749);
const THREADS = +(process.env.PIDRASSIL_VOICE_THREADS || 2);
const NAME = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const MODELS = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'pidrassil/voice/models');
const MODEL = process.env.PIDRASSIL_VOICE_MODEL || path.join(MODELS, NAME);
const URL_ = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${NAME}.tar.bz2`;
const RATE = 16000, MAX_SECONDS = 60;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const file = name => fs.readdirSync(MODEL).find(f => f.startsWith(name) && f.endsWith('.onnx'));

async function download() {
  if (fs.existsSync(path.join(MODEL, 'tokens.txt'))) return;
  if (process.env.PIDRASSIL_VOICE_MODEL) throw new Error(`no model in ${MODEL}`);
  await fsp.mkdir(MODELS, { recursive: true });
  const tmp = path.join(MODELS, NAME + '.tar.bz2.part');
  log(`downloading ${NAME} (about 640 MB) to ${MODELS}`);
  const res = await fetch(URL_);
  if (!res.ok) throw new Error(`download: HTTP ${res.status}`);
  const total = +res.headers.get('content-length') || 0;
  let got = 0, shown = 0;
  const body = Readable.fromWeb(res.body);
  body.on('data', c => { got += c.length; if (total && got - shown > total / 10) { shown = got; log(`  ${Math.round(got / total * 100)}%`); } });
  await pipeline(body, fs.createWriteStream(tmp));
  log('unpacking');
  await new Promise((ok, fail) => spawn('tar', ['xjf', tmp, '-C', MODELS], { stdio: 'inherit' }).on('error', fail).on('close', c => c === 0 ? ok() : fail(new Error(`tar exited ${c}`))));
  await fsp.rm(tmp);
}

let recognizer = null, problem = 'loading the model';
async function load() {
  await download();
  const at = Date.now();
  recognizer = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: path.join(MODEL, file('encoder')), decoder: path.join(MODEL, file('decoder')), joiner: path.join(MODEL, file('joiner')) },
      tokens: path.join(MODEL, 'tokens.txt'), numThreads: THREADS, provider: 'cpu', debug: 0, modelType: 'nemo_transducer',
    },
    decodingMethod: 'greedy_search',
  });
  problem = null;
  log(`model ready in ${((Date.now() - at) / 1000).toFixed(1)} s`);
}

// one Phrase at a time: the model is busy enough with one, and the order of a Dictation's phrases is kept
let queue = Promise.resolve();
function transcribe(pcm) {
  const run = queue.then(async () => {
    const at = Date.now(), n = pcm.length >> 1, samples = new Float32Array(n);
    for (let i = 0; i < n; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples });
    await recognizer.decodeAsync(stream);
    return { text: recognizer.getResult(stream).text.trim(), ms: Date.now() - at };
  });
  queue = run.catch(() => {});
  return run;
}

const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/health') return problem ? send(res, 503, { ok: false, error: problem }) : send(res, 200, { ok: true, model: NAME });
    if (req.url !== '/phrase' || req.method !== 'POST') return send(res, 404, { error: 'not found' });
    if (problem) return send(res, 503, { error: problem });
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_SECONDS * RATE * 2) return send(res, 413, { error: `a phrase is at most ${MAX_SECONDS} s` }); parts.push(c); }
    const pcm = Buffer.concat(parts);
    if (pcm.length < 2) return send(res, 200, { text: '', ms: 0 });
    const out = await transcribe(pcm);
    log(`${(pcm.length / 2 / RATE).toFixed(1)} s in ${out.ms} ms: ${out.text}`);
    send(res, 200, out);
  } catch (e) { if (!res.headersSent) send(res, 500, { error: e.message }); }
});
server.listen(PORT, '127.0.0.1', () => log(`pidrassil Speech service on http://127.0.0.1:${PORT}`));
load().catch(e => { problem = e.message; log('cannot load the model:', e.message); });
