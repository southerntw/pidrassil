import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/chime.js';

const { Chime } = globalThis;

// An AudioContext that records what is started, and whether it reaches the speakers.
function fakeAudio() {
  const started = [], destination = { name: 'destination' };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = extra => {
    const n = { connected: [], connect(to) { n.connected.push(to); return to; }, ...extra };
    return n;
  };
  const reaches = n => n === destination || n.connected.some(reaches);
  const source = kind => node({ kind, start(t) { started.push({ kind, t, heard: reaches(this) }); }, stop() {} });
  return {
    started, currentTime: 5, sampleRate: 8000, destination,
    createOscillator: () => Object.assign(source('oscillator'), { frequency: param(), detune: param() }),
    createBufferSource: () => source('buffer'),
    createGain: () => node({ gain: param() }),
    createBiquadFilter: () => node({ frequency: param(), Q: param() }),
    createBuffer: (ch, n) => { const d = new Float32Array(n); return { getChannelData: () => d }; },
  };
}

test('every chime in the settings plays something you hear, starting now', () => {
  assert.ok(Chime.CHOICES.length >= 2);
  for (const [id, name] of Chime.CHOICES) {
    assert.ok(name, id);
    const ac = fakeAudio();
    Chime.play(ac, id);
    assert.ok(ac.started.length, id);
    assert.ok(ac.started.every(s => s.heard && s.t >= ac.currentTime && s.t < ac.currentTime + 1), id);
  }
});

test('none plays nothing', () => {
  const ac = fakeAudio();
  Chime.play(ac, '');
  assert.deepEqual(ac.started, []);
});

test('a pref saved before there was a choice still means what it did', () => {
  assert.equal(Chime.resolve(true), Chime.CHOICES[0][0]);
  assert.equal(Chime.resolve(false), '');
});

test('an unknown chime, as from a newer or older page, is none', () => {
  assert.equal(Chime.resolve('kazoo'), '');
  assert.equal(Chime.resolve(undefined), '');
  for (const [id] of Chime.CHOICES) assert.equal(Chime.resolve(id), id);
});

test('a Dictation\'s cues: up when it starts listening, down when it stops, short and heard', () => {
  const notes = name => {
    const ac = fakeAudio(), freqs = [], make = ac.createOscillator;
    ac.createOscillator = () => { const o = make(); o.frequency.setValueAtTime = f => freqs.push(f); return o; };
    Chime.cue(ac, name);
    assert.ok(ac.started.length && ac.started.every(s => s.heard && s.t >= ac.currentTime && s.t < ac.currentTime + .3), name);
    return freqs;
  };
  assert.deepEqual(Chime.CUES, ['listen', 'stop']);
  const up = notes('listen'), down = notes('stop');
  assert.ok(up[0] < up.at(-1), 'listen rises');
  assert.ok(down[0] > down.at(-1), 'stop falls');
});
