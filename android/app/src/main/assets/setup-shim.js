// Lets the desktop app's setup screen (desktop/dist/index.html, copied here as setup.html when the app is built) run in
// the Android app: its two commands, saved_url and connect, go to MainActivity through the pidrassilApp channel, which
// only this bundled page can reach.
(function () {
  const waiting = new Map();
  let n = 0;
  pidrassilApp.onmessage = e => {
    const r = JSON.parse(e.data), w = waiting.get(r.id);
    if (!w) return;
    waiting.delete(r.id);
    if (r.error != null) w.reject(r.error); else w.resolve(r.value);
  };
  const invoke = (cmd, args) => new Promise((resolve, reject) => {
    const id = ++n;
    waiting.set(id, { resolve, reject });
    pidrassilApp.postMessage(JSON.stringify({ id, cmd, args: args || {} }));
  });
  window.__TAURI__ = { core: { invoke } };
  // the app colours its system bars with the page's background, as the keeper's page tells it (public/theme.js)
  addEventListener('DOMContentLoaded', () => {
    const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g) || [];
    if (rgb.length >= 3 && window.pidrassilTheme) pidrassilTheme.postMessage('#' + rgb.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''));
  });
})();
