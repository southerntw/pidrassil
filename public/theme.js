// The Theme: which palette the page shows. Loaded by index.html as a plain script in <head>, before anything is
// drawn, so a dark page never flashes light (Theme is a global there); imported by test/theme.test.mjs. See
// GLOSSARY.md and docs/adr/0004.
//
// The choice is a pref: 'light', 'dark', or 'system' (the default), which follows the operating system and changes
// when it does. The page's stylesheet does the rest from data-theme on <html>. What is around the page takes the
// palette's background too: a phone browser's bar (theme-color), and the Android app's system bars (pidrassilTheme).
(function (root) {
  const CHOICES = ['system', 'light', 'dark'];
  const mq = root.matchMedia?.('(prefers-color-scheme: dark)');
  const subs = [];
  let choice = 'system';
  const Theme = root.Theme = {
    CHOICES,
    // each palette's background, as --bg in index.html
    BG: { light: '#f7f5ef', dark: '#141813' },
    // the palette for a choice; anything that is not light or dark follows the system
    resolve: (c, systemDark) => c === 'light' || c === 'dark' ? c : systemDark ? 'dark' : 'light',
    // the palette on screen now
    get current() { return Theme.resolve(choice, !!mq?.matches); },
    apply(c) {
      choice = CHOICES.includes(c) ? c : 'system';
      const bg = Theme.BG[Theme.current], d = root.document;
      if (d) {
        d.documentElement.dataset.theme = Theme.current;
        let meta = d.querySelector('meta[name=theme-color]');
        if (!meta) { meta = d.createElement('meta'); meta.name = 'theme-color'; d.head.appendChild(meta); }
        meta.content = bg;
      }
      root.pidrassilTheme?.postMessage(bg); // the Android app (android/), which colours its bars with it
      subs.forEach(f => f(Theme.current));
    },
    // for what draws its own colours (the terminal): called with 'light' or 'dark' on every change
    onChange: f => { subs.push(f); },
  };
  mq?.addEventListener?.('change', () => { if (choice === 'system') Theme.apply(choice); });
  // before the page's own script: the choice is saved with the other prefs (LS in index.html)
  if (root.document) {
    let saved;
    try { saved = JSON.parse(root.localStorage.getItem('pidrassil.prefs'))?.theme; } catch {}
    Theme.apply(saved);
  }
})(globalThis);
