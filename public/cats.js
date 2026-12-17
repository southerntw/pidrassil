// Cats: the pixel cat beside the line that says pi is working, and that line. Ten cats, each with a coat and a
// personality that decides what it does; a chat always gets the same one. Loaded by index.html as a plain script
// (Cats is a global there) and imported by test/cats.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// A cat is a 20×14 picture per frame, drawn from poses and props below. Cats.pixels gives a frame's colours, so the
// page only paints them: it draws one frame at a time into a small canvas scaled up by CSS, because a long sprite
// sheet scaled up as a CSS background blinked in the Android WebView. Each shape gets a 1px outline, dark on the
// light Theme and light on the dark one, or the black cats vanish.
(function (root) {
  const W = 20, H = 14;
  const OUTLINE = { light: '#1b1512', dark: '#b9b3a3' };
  // colours the props use, shared by every cat. K is the outline colour of the Theme on screen
  const PROP = {W: '#fbf7ee', S: '#8b95a1', s: '#c9d0d8', L: '#9fd4ff', l: '#5aa8e6', G: '#e0a72e', g: '#ffd56b', R: '#d9483b',
    P: '#f2a3c0', p: '#e0789f', N: '#8a5220', n: '#c08040', B: '#4f7fae', b: '#8fc1e8', Y: '#e8b04a', F: '#7fa7bb', V: '#b9a7e0', w: '#cdb98a'};

  // the tree's lines; a cat's own lines take turns with these
  const WHIMSY = ['Watering the roots', 'Asking the Norns', 'Counting rings', 'Waking Ratatoskr', 'Polishing Bifröst', 'Feeding the ravens',
    'Reading the runes', 'Climbing the branches', 'Consulting Mímir', 'Tending the ash', 'Listening to the well', 'Weaving fate'];

  /* poses, all facing right. a coat, b stripes or patches, c chest and muzzle, e eye, z a shut eye, h head and ears, t tail */
  const SIT = ['.......h..h', '.......hhhh', '.......hheh', '......aaaac', '.....aaac..', '....abacc..', '...aabacc..', '...abaacc..', 't..aaaacc..', '.ttaaaaca..'];
  const SIT_T = ['.......h..h', '.......hhhh', '.......hheh', '......aaaac', '.....aaac..', '....abacc..', 't..aabacc..', 't..abaacc..', '.t.aaaacc..', '..taaaaca..'];
  const BAT = ['.......h..h..', '.......hhhh..', '.......hheh.c', '......aaaac.c', '.....aaac..c.', '....abaccc...', '...aabaca....', '...abaaca....', 't..aaaaca....', '.ttaaaaca....'];
  const REACH = ['.......h..h..', '.......hhhh..', '.......hheh..', '......aaaac..', '.....aaac....', '....abacccc..', '...aabaca....', '...abaaca....', 't..aaaaca....', '.ttaaaaca....'];
  const REACH2 = ['.......h..h..', '.......hhhh..', '.......hheh..', '......aaaac..', '.....aaac....', '....abaca....', '...aabacccc..', '...abaaca....', 't..aaaaca....', '.ttaaaaca....'];
  const KNEAD_A = ['.......h..h', '.......hhhh', '.......hheh', '......aaaac', '.....aaac..', '....abacc..', '...aabacc..', '...abaacc..', 't..aaaacc..', '.ttaaaacc..'];
  const KNEAD_B = ['.......h..h', '.......hhhh', '.......hheh', '......aaaac', '.....aaac..', '....abacc..', '...aabacc..', '...abaaccc.', 't..aaaac.c.', '.ttaaaac...'];
  const HUNCH = ['.....aa.h..h', '....abaahhhh', '...aabaahheh', '..aabaaaaaac', 't.abaaaacc..', 't.aaaaaacc..', '.taaaaaaca..'];
  const HUNCH_DN = ['.....aa.....', '....abaa....', '...aabaah..h', '..aabaaahhhh', 't.abaaaahheh', 't.aaaaaaaaac', '.taaaaaacc..'];
  const CROUCH = ['.........h.h', '.........hhh', 't.......hheh', '.t.aaaaaaaac', '..aabaabaac.', '.aaaaaaacc..'];
  const CROUCH_W = ['.........h.h', '.........hhh', '.t......hheh', 't..aaaaaaaac', '.aaabaabaac.', '.aaaaaaacc..'];
  const POUNCE = ['..........h.h', '..........hhh', '.........hheh', 't.....aaaaac.', '.t.aaabaacc.c', '..aabaabaa..c', '.aaa.....cc..'];
  const SLEEP = ['........h.h.', '........hhhh', '..aaaaaahhzh', '.abaabaaaaac', 'tababaaaaccc', 'ttaaaaaaaaa.'];
  const SLEEP_UP = ['........h.h.', '...aaa..hhhh', '..aaaaaahhzh', '.abaabaaaaac', 'tababaaaaccc', 'ttaaaaaaaaa.'];
  const SLEEP_EAR = ['........h..h', '...aaa..hhhh', '..aaaaaahhzh', '.abaabaaaaac', 'tababaaaaccc', 'ttaaaaaaaaa.'];
  const blink = rows => rows.map(r => r.replaceAll('e', 'h'));
  const eyeUp = rows => rows.map((r, i) => i === 1 ? r.slice(0, 9) + 'e' + r.slice(10) : r.replace('e', 'h'));
  const eyeBack = rows => rows.map(r => r.replace('he', 'eh'));

  /* props */
  const LEAF = ['.gg', 'gGg', 'gg.'];
  const LAPTOP = ['SSSSSS', 'SLLLLS', 'SLLLLS', 'SSSSSS', '.ssssss'];
  const MUG = ['RRR.', 'RRRR', 'RRR.'], MUG_TIP = ['.RR.', 'RRRR', 'RRR.'], MUG_DOWN = ['.R.', 'RRR', 'RRR', 'RRR'];
  const BOOK = ['WWW.WWW', 'WWWNWWW', 'NNNNNNN'];
  const BOWL = ['YnYnY', 'NNNNN', '.NNN.'], BOWL_HALF = ['..nY.', 'NNNNN', '.NNN.'];
  const YARN = ['RRR', 'RgR', 'RRR'];
  const FISH = ['.F.F', 'FFF.', '.F.F'];

  // a frame is a list of shapes, each ['s', rows, x, y] (outlined) or ['p', colour key, x, y, w, h] (bare pixels)
  const ground = (rows, x = 0) => ['s', rows, x, H - rows.length - 2];
  const at = (rows, x, y) => ['s', rows, x, y];
  const px = (c, x, y, w = 1, h = 1) => ['p', c, x, y, w, h];
  const zz = (x, y) => [px('V', x, y, 4), px('V', x + 2, y + 1), px('V', x + 1, y + 2), px('V', x, y + 3, 4)];

  const CATS = [
    {name: 'Mochi', coat: 'ginger tabby', mood: 'playful', ms: 137, pal: {a: '#e3974a', b: '#a8642a', c: '#f8e2b8'},
      lines: ['Batting at the leaf', 'Pawing at it', 'Chasing the thread'],
      frames: [[SIT, 0, 4], [SIT, 0, 5], [BAT, 0, 5], [BAT, 1, 3], [SIT, 1, 3], [SIT_T, 0, 4], [SIT_T, 0, 5], [SIT, 0, 4]]
        .map(([pose, dx, dy]) => [px('w', 15 + dx, 0, 1, dy), at(LEAF, 13 + dx, dy), ground(pose)])},
    {name: 'Soot', coat: 'black', mood: 'sleepy', ms: 320, pal: {a: '#3e3a44', b: '#2a272e', c: '#5d5764', z: '#77707f'},
      lines: ['Sleeping on it', 'Dreaming in branches', 'Resting the roots'],
      frames: [[SLEEP, []], [SLEEP_UP, zz(14, 6)], [SLEEP_UP, zz(15, 3)], [SLEEP, zz(15, 0)], [SLEEP, []], [SLEEP_UP, zz(14, 6)], [SLEEP_EAR, zz(15, 3)], [SLEEP, zz(15, 0)]]
        .map(([pose, z]) => [ground(pose, 1), ...z])},
    {name: 'Biscuit', coat: 'cream', mood: 'cozy', ms: 180, pal: {a: '#f1d7a6', b: '#d6ae72', c: '#fff3dc'},
      lines: ['Making biscuits', 'Purring at the problem', 'Getting comfy'],
      frames: [[KNEAD_A, 0], [KNEAD_B, 1], [blink(KNEAD_A), 0], [KNEAD_B, 1], [KNEAD_A, 0], [blink(KNEAD_B), 1]]
        .map(([pose, purr]) => [px('P', 0, 13, 20), ground(pose), ...(purr ? [px('g', 14, 2), px('g', 15, 1), px('g', 16, 2)] : [px('g', 15, 3), px('g', 16, 2)])])},
    {name: 'Pixel', coat: 'grey tabby', mood: 'focused', ms: 110, pal: {a: '#9aa0a6', b: '#5f656b', c: '#e4e6e8'},
      lines: ['Typing with both paws', 'Reading the stack trace', 'Pushing to main'],
      frames: [0, 1, 2, 3, 4, 5].map(i => [ground(i % 2 ? REACH2 : REACH), at(LAPTOP, 12, 5),
        px('l', 14, 7 + (i % 2), 1 + (i % 3)), px('l', 14, 8 - (i % 2), 3 - (i % 3)), ...(i === 5 ? [px('g', 16, 7)] : [])])},
    {name: 'Marble', coat: 'calico', mood: 'chaotic', ms: 170, pal: {a: '#f4efe6', b: '#3a3330', c: '#ffffff', h: '#e08a3a', t: '#3a3330'},
      lines: ['Knocking things over', 'Testing gravity', 'Making a mess, carefully'],
      frames: [[SIT, MUG], [SIT, MUG], [eyeBack(SIT), MUG], [REACH2, MUG], [REACH2, MUG_TIP], [SIT, MUG_DOWN], [blink(SIT), MUG_DOWN], [SIT_T, MUG_DOWN]]
        .map(([pose, mug]) => [ground(pose), ground(mug, mug === MUG_DOWN ? 14 : 12), ...(mug === MUG_DOWN ? [px('b', 17, 13, 3)] : [])])},
    {name: 'Ghost', coat: 'white', mood: 'curious', ms: 150, pal: {a: '#f3f1ec', b: '#d6d2ca', c: '#ffffff', e: '#4f8fd6'},
      lines: ['Chasing an idea', 'Following a hunch', 'Watching closely'],
      frames: [[SIT, 17, 3], [SIT, 15, 2], [eyeUp(SIT), 13, 0], [eyeUp(SIT_T), 15, 1], [SIT_T, 17, 4], [SIT, 14, 5], [BAT, 13, 1], [eyeUp(SIT), 16, 0]]
        .map(([pose, x, y], i) => [ground(pose), px(i % 2 ? 'p' : 'P', x - 1, y), px(i % 2 ? 'p' : 'P', x + 1, y), px('K', x, y, 1, 2),
          ...(i % 2 ? [] : [px('P', x - 1, y + 1), px('P', x + 1, y + 1)])])},
    {name: 'Smokey', coat: 'blue-grey', mood: 'studious', ms: 200, pal: {a: '#7f8fa6', b: '#5d6b80', c: '#aab6c6', e: '#7dc36b'},
      lines: ['Reading the docs', 'Looking it up', 'Turning the page'],
      frames: [[HUNCH, null], [HUNCH, null], [blink(HUNCH), null], [HUNCH, [13, 9, 2]], [HUNCH, [15, 8, 1]], [HUNCH, [16, 9, 2]], [HUNCH, null], [blink(HUNCH), null]]
        .map(([pose, page]) => [ground(pose), at(BOOK, 12, H - 5), ...(page ? [px('W', page[0], page[1], page[2])] : [])])},
    {name: 'Domino', coat: 'tuxedo', mood: 'patient', ms: 240, pal: {a: '#34343a', b: '#26262b', c: '#f5f5f0', e: '#e8c547'},
      lines: ['Fishing for answers', 'Waiting for a bite', 'Casting a line'],
      frames: [[0, 0], [1, 0], [0, 0], [1, 0], [0, 1], [1, 2], [0, 0], [1, 0]].map(([bob, fish]) => [
        px('B', 12, 12, 8, 2), px('b', 13 + bob * 3, 12, 2), ground(BAT),
        px('N', 13, 2), px('N', 14, 1, 2), px('N', 16, 0, 2), px('s', 18, 0, 1, 9 + bob), px('R', 18, 9 + bob), px('W', 18, 10 + bob),
        ...(fish === 1 ? [at(FISH, 13, 8)] : fish === 2 ? [px('b', 14, 11), px('b', 16, 11)] : [])])},
    {name: 'Pumpkin', coat: 'orange', mood: 'hungry', ms: 160, pal: {a: '#f08a2c', b: '#c46518', c: '#ffd9a8'},
      lines: ['Chewing on it', 'Snacking on tokens', 'Having seconds'],
      frames: [[HUNCH, BOWL], [HUNCH_DN, BOWL], [HUNCH_DN, BOWL_HALF], [HUNCH, BOWL_HALF], [blink(HUNCH), BOWL_HALF], [HUNCH_DN, BOWL_HALF], [HUNCH_DN, BOWL], [HUNCH, BOWL]]
        .map(([pose, bowl], i) => [ground(pose), at(bowl, 13, H - 5), ...(i === 3 ? [px('Y', 12, 6), px('n', 13, 5)] : [])])},
    {name: 'Mei', coat: 'siamese', mood: 'hunter', ms: 130, pal: {a: '#efe3cc', b: '#d9c6a3', c: '#fbf5ea', h: '#5a3d30', t: '#5a3d30', e: '#5aa0e0'},
      lines: ['Hunting the bug', 'Stalking the edge case', 'Pouncing'],
      frames: [[SIT, 15], [CROUCH, 15], [CROUCH_W, 15], [CROUCH, 15], [CROUCH_W, 15], [POUNCE, 15], [SIT, 17], [SIT_T, 17], [SIT, 16]]
        .map(([pose, x], i) => [ground(pose, i === 5 ? 2 : 0), at(YARN, x, H - 5), ...(x > 15 ? [px('R', 12, 13, x - 12)] : [])])},
  ];

  // FNV-1a: a small stable hash, so a chat's id always gives the same cat
  const hash = s => { let h = 0x811c9dc5; for (const ch of String(s)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0; return h; };

  const Cats = root.Cats = {
    W, H, ALL: CATS, WHIMSY,
    // the cat of the chat with this id
    of: chatId => CATS[hash(chatId) % CATS.length],
    // the nth line to show beside a cat: the tree's and the cat's take turns
    line(cat, n) {
      const k = Math.floor(Math.max(0, n) / 2);
      return n % 2 ? cat.lines[k % cat.lines.length] : WHIMSY[k % WHIMSY.length];
    },
    // which frame a cat shows at a time in ms; every cat with the same clock stays in step across redraws
    frameAt: (cat, ms) => Math.floor(Math.max(0, ms) / cat.ms) % cat.frames.length,
    // a frame's colours, H rows of W colours or null (see through), for the 'light' or 'dark' Theme
    pixels(cat, i, theme = 'light') {
      const outline = OUTLINE[theme] || OUTLINE.light;
      const pal = {...PROP, K: outline, e: OUTLINE.light, z: OUTLINE.light, h: cat.pal.a, t: cat.pal.a, ...cat.pal};
      const out = Array.from({length: H}, () => Array(W).fill(null));
      const put = (x, y, c) => { if (c && x >= 0 && x < W && y >= 0 && y < H) out[y][x] = c; };
      for (const op of cat.frames[i]) {
        if (op[0] === 'p') { const [, c, x0, y0, w, h] = op; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) put(x, y, pal[c]); continue; }
        const [, rows, ox, oy] = op, g = (y, x) => pal[rows[y - 1]?.[x - 1]], wide = Math.max(...rows.map(r => r.length)) + 2;
        for (let y = 0; y < rows.length + 2; y++) for (let x = 0; x < wide; x++)
          put(ox + x, oy + y, g(y, x) || ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g(y + dy, x + dx)) ? outline : null));
      }
      return out;
    },
  };
})(globalThis);
