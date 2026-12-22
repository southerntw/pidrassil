// The Chime: the short sound the page plays when the open chat finishes, and the two cues of a Dictation. Loaded by
// index.html as a plain script (Chime is a global there); imported by test/chime.test.mjs. See GLOSSARY.md.
//
// Every chime is synthesized with WebAudio, no audio files. The choice is the `sound` pref: a chime's id, or ''
// for none. Prefs saved before there was a choice hold true or false, which resolve to the marimba and to none.
(function (root) {
  // One enveloped oscillator. glide: the frequency it slides to.
  function tone(ac, out, f, t, dur, v, { type = 'sine', attack = .004, glide } = {}) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur * .6);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + .05);
  }
  // A burst of band-passed noise: the knock in the wood block.
  function noise(ac, out, t, dur, v, freq) {
    const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain();
    bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 3; s.buffer = buf;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    s.connect(bp).connect(g).connect(out); s.start(t);
  }

  // [id, name, play(ac, out, t)]; the first is the default
  const CHIMES = [
    ['marimba', 'Marimba run', (ac, out, t) => [523, 659, 784, 1047].forEach((f, i) => {
      const s = t + i * .075; tone(ac, out, f, s, .45, .16); tone(ac, out, f * 4, s, .08, .04);
    })],
    ['glass', 'Glass ping', (ac, out, t) => {
      tone(ac, out, 1568, t, 1.4, .14); tone(ac, out, 1568 * 2.76, t, .5, .04); tone(ac, out, 1568 * 5.4, t, .15, .015);
    }],
    ['pop', 'Bubble pop', (ac, out, t) => {
      tone(ac, out, 420, t, .12, .22, { glide: 900 }); tone(ac, out, 560, t + .09, .14, .2, { glide: 1300 });
    }],
    ['sparkle', 'Sparkle', (ac, out, t) => {
      tone(ac, out, 784, t, .5, .12, { type: 'triangle' }); tone(ac, out, 1175, t + .1, .8, .12, { type: 'triangle' });
      [2349, 2794, 3136, 3520].forEach((f, i) => tone(ac, out, f, t + .15 + i * .04, .25, .025));
    }],
    ['coin', '8-bit coin', (ac, out, t) => {
      tone(ac, out, 988, t, .08, .07, { type: 'square', attack: .001 }); tone(ac, out, 1319, t + .08, .45, .07, { type: 'square', attack: .001 });
    }],
    ['woodblock', 'Wood block', (ac, out, t) => [0, .13].forEach((d, i) => {
      tone(ac, out, i ? 1000 : 800, t + d, .09, .25, { glide: i ? 760 : 600, attack: .001 }); noise(ac, out, t + d, .04, .3, 2500);
    })],
  ];
  const byId = new Map(CHIMES.map(([id, , play]) => [id, play]));
  // a Dictation's cues: two quick notes, up when it starts listening, down when it stops. Soft and short, so the
  // microphone does not take them for a Phrase
  const CUES = {listen: [880, 1319], stop: [1319, 880]};

  const Chime = root.Chime = {
    // [id, name] for the settings, the default first
    CHOICES: CHIMES.map(([id, name]) => [id, name]),
    // the chime id a saved pref means, or '' for none: true (an older pref) is the default, anything unknown is none
    resolve: pref => pref === true ? CHIMES[0][0] : byId.has(pref) ? pref : '',
    CUES: Object.keys(CUES),
    // plays a Dictation's cue ('listen' or 'stop') on an AudioContext, now
    cue(ac, name) {
      const t = ac.currentTime + .02;
      (CUES[name] || []).forEach((f, i) => tone(ac, ac.destination, f, t + i * .08, .14, .09));
    },
    // plays the chime a pref means on an AudioContext, now; nothing for none
    play(ac, pref) {
      const play = byId.get(Chime.resolve(pref));
      if (play) play(ac, ac.destination, ac.currentTime + .02);
    },
  };
})(globalThis);
