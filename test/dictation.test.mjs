// public/dictation.js: the microphone's sound at 16 kHz, and where Phrases end.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/dictation.js';
const { Dictation } = globalThis;

const R = Dictation.RATE;
// ms of sound: a tone as loud as speech, or a quiet room's hiss
const speech = ms => Float32Array.from({ length: ms * R / 1000 }, (_, i) => 0.2 * Math.sin(i / 5));
const room = ms => Float32Array.from({ length: ms * R / 1000 }, (_, i) => 0.002 * Math.sin(i * 7.3));
const cat = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const listen = (sound, { chunk = 4096, end = false } = {}) => {
  const got = [], heard = [], p = Dictation.phrases({ onPhrase: s => got.push(s.length / R * 1000), onHearing: h => heard.push(h) });
  for (let i = 0; i < sound.length; i += chunk) p.push(sound.subarray(i, i + chunk));
  if (end) p.end();
  return { got, heard };
};

test('two sentences with a pause between them are two Phrases, each sent at its pause', () => {
  const { got, heard } = listen(cat(room(500), speech(1500), room(1000), speech(2000), room(1000)));
  assert.equal(got.length, 2);
  // the words, a little from before they started, and a short tail; not the whole pause
  assert.ok(got[0] >= 1500 && got[0] <= 1500 + Dictation.PREROLL_MS + Dictation.START_MS + Dictation.TAIL_MS + 30, `first: ${got[0]} ms`);
  assert.ok(got[1] >= 2000 && got[1] <= 2600, `second: ${got[1]} ms`);
  assert.deepEqual(heard, [true, false, true, false]);
});

test('a short breath inside a sentence does not end the Phrase', () => {
  const { got } = listen(cat(room(300), speech(800), room(300), speech(800), room(1000)));
  assert.equal(got.length, 1);
});

test('stopping mid-sentence sends what was said so far', () => {
  assert.equal(listen(cat(room(300), speech(1200))).got.length, 0);
  assert.equal(listen(cat(room(300), speech(1200)), { end: true }).got.length, 1);
});

test('a click or a quiet room is no Phrase', () => {
  assert.deepEqual(listen(cat(room(500), speech(120), room(1500)), { end: true }).got, []);
  assert.deepEqual(listen(room(3000), { end: true }).got, []);
});

test('a long stretch without a pause is cut, so its text still arrives', () => {
  const { got } = listen(speech(Dictation.MAX_MS + 3000), { end: true });
  assert.equal(got.length, 2);
  assert.ok(Math.abs(got[0] - Dictation.MAX_MS) <= 30);
});

test('speaking from the moment the microphone opens is heard', () => {
  assert.equal(listen(cat(speech(1500), room(1000))).got.length, 1);
});

test('a room that gets noisier is learned while you are quiet', () => {
  const noisy = ms => Float32Array.from({ length: ms * R / 1000 }, (_, i) => 0.008 * Math.sin(i * 7.3));
  assert.deepEqual(listen(cat(room(500), noisy(1000)), { end: true }).got, []);
});

test('the resampler brings 48 kHz and 44.1 kHz to 16 kHz across buffers, and keeps a tone a tone', () => {
  for (const from of [48000, 44100, 16000, 8000]) {
    const down = Dictation.resampler(from), out = [];
    const tone = Float32Array.from({ length: from }, (_, i) => Math.sin(2 * Math.PI * 440 * i / from)); // one second
    for (let i = 0; i < tone.length; i += 1000) out.push(...down(tone.subarray(i, i + 1000)));
    assert.ok(Math.abs(out.length - R) <= 2, `${from}: ${out.length} samples`);
    const expect = i => Math.sin(2 * Math.PI * 440 * i / R);
    const err = out.slice(100, 1000).reduce((m, v, i) => Math.max(m, Math.abs(v - expect(i + 100))), 0);
    assert.ok(err < 0.3, `${from}: off by ${err}`);
  }
});

test('the wave\'s level: silence is flat, a raised voice is full, and louder is never lower', () => {
  assert.equal(Dictation.level(0), 0);
  assert.equal(Dictation.level(0.001), 0); // a quiet room
  assert.equal(Dictation.level(0.2), 1);
  assert.equal(Dictation.level(1), 1);
  const steps = [0.002, 0.005, 0.01, 0.03, 0.1].map(Dictation.level);
  steps.forEach((l, i) => assert.ok(l > 0 && l < 1 && (i === 0 || l > steps[i - 1]), String(steps)));
});

test('pcm is 16-bit little-endian, clipped at full scale', () => {
  const b = new DataView(Dictation.pcm(Float32Array.of(0, 0.5, -1, 2)));
  assert.equal(b.byteLength, 8);
  assert.deepEqual([0, 2, 4, 6].map(i => b.getInt16(i, true)), [0, 16384, -32768, 32767]);
});
