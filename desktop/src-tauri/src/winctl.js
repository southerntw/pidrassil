// pidrassil desktop: window buttons for the frameless window on Windows.
// Injected into every page the window shows (the bundled setup page and the keeper's web UI).
// Pages mark their header bars with data-drag; the space for the buttons is --winctl-w. The buttons take the
// page's --ink and --faint, so they follow its Theme.
(() => {
  if (window.top !== window || window.__pidrassilWinctl) return;
  window.__pidrassilWinctl = true;
  const W = () => window.__TAURI__?.window?.getCurrentWindow();
  const svg = d => `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1">${d}</svg>`;
  const ICON = {
    min: svg('<path d="M0 5.5h10"/>'),
    max: svg('<rect x=".5" y=".5" width="9" height="9"/>'),
    restore: svg('<rect x=".5" y="2.5" width="7" height="7"/><path d="M2.5 2.5v-2h7v7h-2"/>'),
    close: svg('<path d="M.5.5l9 9M9.5.5l-9 9"/>'),
  };
  const css = `
#pd-winctl{position:fixed;top:0;right:0;z-index:2147483000;display:flex;height:34px;-webkit-user-select:none;user-select:none}
#pd-winctl button{width:46px;height:34px;border:0;margin:0;padding:0;background:transparent;color:var(--ink,#22261f);display:grid;place-items:center;cursor:default;border-radius:0;font:inherit}
#pd-winctl button:hover{background:color-mix(in srgb,var(--ink,#22261f) 8%,transparent)}
#pd-winctl button:active{background:color-mix(in srgb,var(--ink,#22261f) 14%,transparent)}
#pd-winctl button.x:hover{background:#c42b1c;color:#fff}
#pd-winctl button.x:active{background:#b22a1b;color:#fff}
html.pd-blur #pd-winctl button{color:var(--faint,#a9a69b)}`;
  function mount() {
    if (document.getElementById('pd-winctl') || !document.body) return;
    document.documentElement.style.setProperty('--winctl-w', '138px');
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    const bar = document.createElement('div'); bar.id = 'pd-winctl';
    bar.innerHTML = `<button data-w="min" title="Minimize">${ICON.min}</button><button data-w="max" title="Maximize">${ICON.max}</button><button data-w="close" class="x" title="Close to tray">${ICON.close}</button>`;
    document.body.appendChild(bar);
    const maxBtn = bar.querySelector('[data-w=max]');
    const sync = async () => { const m = await W()?.isMaximized().catch(() => false); maxBtn.innerHTML = m ? ICON.restore : ICON.max; maxBtn.title = m ? 'Restore' : 'Maximize'; };
    bar.addEventListener('click', e => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      const w = W(); if (!w) return;
      if (b.dataset.w === 'min') w.minimize();
      else if (b.dataset.w === 'max') w.toggleMaximize().then(sync);
      else w.close(); // the app hides the window to the tray
    });
    window.addEventListener('resize', () => { clearTimeout(sync.t); sync.t = setTimeout(sync, 120); });
    window.addEventListener('blur', () => document.documentElement.classList.add('pd-blur'));
    window.addEventListener('focus', () => document.documentElement.classList.remove('pd-blur'));
    sync();
  }
  // drag the window by any header marked data-drag; double-click maximizes, as on a real title bar
  document.addEventListener('mousedown', e => {
    if (e.button !== 0 || !e.target.closest?.('[data-drag]')) return;
    if (e.target.closest('button,a,input,textarea,select,label,[data-act],[contenteditable],[data-nodrag]')) return;
    const w = W(); if (!w) return;
    e.preventDefault();
    if (e.detail === 2) w.toggleMaximize(); else w.startDragging();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
