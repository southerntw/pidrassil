// Dictation in the page (docs/adr/0011): the microphone's sound brought to 16 kHz, and where each Phrase ends. The
// page sends each Phrase to its keeper, which has the Speech service turn it into text. Loaded by index.html as a plain
// script (Dictation is a global there) and imported by test/dictation.test.mjs.
//
// A Phrase ends at a pause: PAUSE_MS without loud sound. Loud is louder than both MIN and RATIO times the room's noise
// floor, which drops at once to a quieter frame and rises slowly (a few seconds to triple), and only between words
// while you speak, so it follows the room but not your voice. A steady hum is left to the browser's noise suppression. A Phrase with less than VOICED_MS of loud
// sound (a click, a cough) is dropped, and one that runs to MAX_MS is cut there, so a long stretch still arrives.
(function (root) {
  const RATE = 16000, FRAME = 480; // 30 ms frames
  const MS = n => Math.round(n / 30); // frames in n ms
  const D = {PAUSE_MS: 700, PREROLL_MS: 300, START_MS: 60, VOICED_MS: 240, TAIL_MS: 210, MAX_MS: 25000, MIN: 0.01, RATIO: 3};

  const Dictation = root.Dictation = {
    RATE, ...D,
    // from the microphone's rate to RATE, across buffers: each sample out is the mean of the samples in it covers
    resampler(from) {
      const step = from / RATE;
      let need = step, acc = 0, n = 0, last = 0;
      return samples => {
        const out = [];
        for (const v of samples) {
          acc += v; n++; need -= 1;
          while (need <= 0) { last = n ? acc / n : last; out.push(last); acc = 0; n = 0; need += step; }
        }
        return Float32Array.from(out);
      };
    },
    // how loud a moment is, 0..1, for the wave the page draws while you dictate: -54 dB is a quiet room, -14 dB a
    // raised voice, and the steps between are even to the ear
    level: rms => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(rms, 1e-6)) + 54) / 40)),
    // samples in -1..1 as 16-bit little-endian PCM, what the Speech service reads
    pcm(samples) {
      const out = new DataView(new ArrayBuffer(samples.length * 2));
      samples.forEach((v, i) => out.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(v * 32768))), true));
      return out.buffer;
    },
    // where Phrases end, in sound at RATE pushed in any lengths. onPhrase(samples) gets each one; onHearing(bool) says
    // when loud sound starts and stops being heard. end() sends what was heard so far, as when you stop dictating.
    phrases({onPhrase, onHearing = () => {}, ...opts}) {
      const o = {...D, ...opts};
      let buf = new Float32Array(0), floor = o.MIN / o.RATIO, pre = [], loudRun = 0, phrase = null, voiced = 0, quiet = 0, hearing = false;
      const hear = h => { if (h !== hearing) onHearing(hearing = h); };
      const finish = () => {
        if (!phrase) return;
        const keep = phrase.length - Math.max(0, quiet - MS(o.TAIL_MS)), frames = phrase.slice(0, keep);
        if (voiced >= MS(o.VOICED_MS)) {
          const out = new Float32Array(frames.length * FRAME);
          frames.forEach((f, i) => out.set(f, i * FRAME));
          onPhrase(out);
        }
        phrase = null; voiced = 0; quiet = 0; pre = []; hear(false);
      };
      const frame = f => {
        let sum = 0; for (const v of f) sum += v * v;
        const rms = Math.sqrt(sum / f.length), loud = rms > Math.max(o.MIN, floor * o.RATIO);
        if (!loud || !phrase) floor = Math.min(rms, floor * 1.005 + 1e-6); // in a Phrase, only the pauses tell the room
        if (!phrase) {
          pre.push(f); if (pre.length > MS(o.PREROLL_MS) + MS(o.START_MS)) pre.shift();
          loudRun = loud ? loudRun + 1 : 0;
          if (loudRun >= MS(o.START_MS)) { phrase = pre; pre = []; voiced = loudRun; quiet = 0; hear(true); }
          return;
        }
        phrase.push(f);
        if (loud) { voiced++; quiet = 0; hear(true); } else { quiet++; if (quiet >= 2) hear(false); }
        if (quiet >= MS(o.PAUSE_MS) || phrase.length >= MS(o.MAX_MS)) finish();
      };
      return {
        push(samples) {
          const all = new Float32Array(buf.length + samples.length); all.set(buf); all.set(samples, buf.length);
          let i = 0; for (; i + FRAME <= all.length; i += FRAME) frame(all.subarray(i, i + FRAME));
          buf = all.slice(i);
        },
        end() { buf = new Float32Array(0); finish(); loudRun = 0; },
      };
    },
  };
})(globalThis);
