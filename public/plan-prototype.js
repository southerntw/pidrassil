// PROTOTYPE, throwaway (branch prototype/plan). Question: what should a Plan look like while the agent works?
// Four variants of the same fake Plan, switchable with ?variant=A|B|C|D (or ← → / the bar at the bottom), mounted in
// the real chat page. The Plan is fake and ticks forward by itself; nothing reaches pi or the keeper.
//   A  Sticky bar: a line under the chat header, opens to the checklist
//   B  Inline card: a part of the transcript, below the latest step, updated in place; stays as a record when done
//   C  Side rail: a stepper floating at the right of the transcript
//   D  On the composer: a strip on top of the message box, beside where you type
(function () {
  const VARIANTS = {A: 'Sticky bar', B: 'Inline card', C: 'Side rail', D: 'On the composer'};
  const keys = Object.keys(VARIANTS);
  const pick = () => { const v = new URL(location.href).searchParams.get('variant') || localStorage.getItem('proto.planVariant') || 'A'; return keys.includes(v) ? v : 'A'; };
  let variant = pick(), open = false;

  // ---- the fake Plan: what the `plan` tool would have been called with, most recently
  const PLAN = {
    goal: 'Give pi-monet pages a File card however they were saved',
    steps: [
      'Find out why the Racing Recap pages got no card',
      'Have the keeper report when each page was saved',
      'Put each save under the tool call before it',
      'Test it against the real chat on a second keeper',
      'Run the tests and write up the change',
    ],
    nows: [
      'Reading the session file of the Racing Recap chat',
      'Adding listPages() to lib/canvas.mjs',
      'Matching save times to tool calls in canvas-files.js',
      'Starting a keeper on port 4848',
      'Running npm test',
    ],
  };
  const sim = {done: 0, running: true, paused: false, t: 0};
  const state = () => ({goal: PLAN.goal, now: sim.running ? PLAN.nows[sim.done] : '', steps: PLAN.steps.map((text, i) => ({text, done: i < sim.done, now: sim.running && i === sim.done})), running: sim.running});
  function tick() {
    if (sim.paused) return;
    if (!sim.running) { sim.t++; if (sim.t > 2) { sim.done = 0; sim.running = true; sim.t = 0; } return redraw(); }
    sim.done++;
    if (sim.done >= PLAN.steps.length) { sim.done = PLAN.steps.length; sim.running = false; sim.t = 0; }
    redraw();
  }
  setInterval(tick, 3500);

  // ---- styles, all four variants
  document.head.insertAdjacentHTML('beforeend', `<style>
  .pl-ck{flex:none;width:15px;height:15px;border-radius:50%;border:1.5px solid var(--line2);display:grid;place-items:center;font-size:10px;color:#fff;margin-top:2px}
  .pl-ck.done{background:var(--forest);border-color:var(--forest)}.pl-ck.now{border-color:var(--gold);box-shadow:0 0 0 3px var(--goldbg)}
  .pl-li{display:flex;gap:9px;align-items:flex-start;font-size:13px;line-height:1.45;color:var(--ink)}.pl-li.done span:last-child{color:var(--faint);text-decoration:line-through;text-decoration-color:var(--line2)}
  .pl-li.now span:last-child{font-weight:500}
  .pl-now{font-size:12.5px;color:var(--dim)}.pl-now b{font-weight:600;color:var(--goldink,var(--gold));font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;margin-right:6px}
  .pl-count{font:11.5px var(--mono);color:var(--dim);flex:none}
  .pl-bar{height:3px;border-radius:2px;background:var(--line);overflow:hidden}.pl-bar i{display:block;height:100%;background:var(--forest);transition:width .4s}
  /* A */
  #plA{flex:none;border-bottom:1px solid var(--line);background:var(--bg);padding:0 20px}
  #plA .row{display:flex;align-items:center;gap:10px;max-width:760px;margin:0 auto;padding:8px 8px;cursor:pointer}
  #plA .row .pl-now{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #plA .body{max-width:760px;margin:0 auto;padding:2px 8px 12px;display:flex;flex-direction:column;gap:6px}
  #plA .goal{font:600 14px var(--serif);margin-bottom:2px}
  #plA .ring{flex:none}
  /* B */
  .plB{border:1px solid var(--line2);border-radius:14px;background:var(--surface);box-shadow:var(--sh);padding:12px 16px;display:flex;flex-direction:column;gap:7px}
  .plB .top{display:flex;align-items:baseline;gap:10px}.plB .top b{font:600 14px var(--serif);flex:1}
  .plB .tag{font:600 10.5px var(--sans);letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
  .plB.fin{box-shadow:none;background:transparent}
  /* C */
  #plC{position:absolute;right:16px;top:72px;width:250px;z-index:5;background:color-mix(in srgb,var(--surface) 92%,transparent);backdrop-filter:blur(6px);border:1px solid var(--line2);border-radius:14px;box-shadow:var(--sh2);padding:12px 14px}
  #plC .goal{font:600 13.5px var(--serif);margin:0 0 10px;line-height:1.35}
  #plC ol{list-style:none;margin:0;padding:0;position:relative}
  #plC ol:before{content:'';position:absolute;left:7px;top:8px;bottom:8px;width:1.5px;background:var(--line2)}
  #plC li{position:relative;display:flex;gap:10px;padding:0 0 10px;font-size:12.5px;line-height:1.4}
  #plC li .pl-ck{background:var(--surface)}#plC li .pl-ck.done{background:var(--forest)}
  #plC li.done .tx{color:var(--faint)}#plC li.now .tx{font-weight:500}
  #plC li .sub{display:block;font-weight:400;color:var(--dim);font-size:11.5px;margin-top:2px}
  #plC .hd{display:flex;align-items:center;gap:8px;margin-bottom:6px}#plC .hd .tag{flex:1;font:600 10.5px var(--sans);letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
  #plC.min{width:auto;padding:6px 12px;cursor:pointer}
  main{position:relative}
  /* D */
  #plD{max-width:704px;margin:0 auto -1px;border:1px solid var(--line2);border-bottom:0;border-radius:14px 14px 0 0;background:var(--side);padding:8px 14px 9px;position:relative;top:1px}
  #plD .row{display:flex;align-items:center;gap:10px;cursor:pointer}#plD .row .pl-now{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #plD .body{display:flex;flex-direction:column;gap:6px;padding:10px 0 4px}
  #plD .pl-bar{margin-top:7px}
  /* switcher */
  #plsw{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:999;display:flex;align-items:center;gap:4px;background:#111;color:#fff;border-radius:999px;padding:5px 6px;font:12px var(--sans);box-shadow:0 6px 24px rgba(0,0,0,.35)}
  #plsw button{color:#fff;background:transparent;border:0;padding:4px 9px;border-radius:999px;cursor:pointer;font:inherit}#plsw button:hover{background:#333}
  #plsw .lbl{padding:0 8px;min-width:150px;text-align:center}#plsw .st{color:#9a9;font:11px var(--mono);padding:0 8px;border-left:1px solid #333}
  </style>`);

  // ---- pieces
  const ck = s => `<span class="pl-ck${s.done ? ' done' : s.now ? ' now' : ''}">${s.done ? '✓' : ''}</span>`;
  const list = p => p.steps.map(s => `<div class="pl-li${s.done ? ' done' : s.now ? ' now' : ''}">${ck(s)}<span>${esc(s.text)}</span></div>`).join('');
  const count = p => `${p.steps.filter(s => s.done).length}/${p.steps.length}`;
  const pct = p => Math.round(100 * p.steps.filter(s => s.done).length / p.steps.length);
  const now = p => p.running ? `<span class="pl-now"><b>Now</b>${esc(p.now)}</span>` : `<span class="pl-now"><b style="color:var(--forest)">Done</b>${esc(p.goal)}</span>`;
  const ring = p => { const r = 7, c = 2 * Math.PI * r; return `<svg class="ring" width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="${r}" fill="none" stroke="var(--line2)" stroke-width="2"/><circle cx="9" cy="9" r="${r}" fill="none" stroke="var(--forest)" stroke-width="2" stroke-dasharray="${c * pct(p) / 100} ${c}" transform="rotate(-90 9 9)" stroke-linecap="round"/></svg>`; };

  function clear() { for (const id of ['plA', 'plC', 'plD']) document.getElementById(id)?.remove(); document.querySelectorAll('.plB').forEach(e => e.remove()); }
  function mount() {
    clear();
    if (!st.id) return;
    const p = state();
    if (variant === 'A' && p.running) {
      const el = Object.assign(document.createElement('div'), {id: 'plA'});
      el.innerHTML = `<div class="row" data-pl="toggle">${ring(p)}<span class="pl-count">${count(p)}</span>${now(p)}<span class="pl-count">${open ? '▴' : '▾'}</span></div>`
        + (open ? `<div class="body"><div class="goal">${esc(p.goal)}</div>${list(p)}</div>` : '');
      $('#sum').after(el);
    }
    if (variant === 'B') {
      const el = Object.assign(document.createElement('div'), {className: 'plB' + (p.running ? '' : ' fin')});
      el.innerHTML = `<div class="top"><span class="tag">Plan</span><b>${esc(p.goal)}</b><span class="pl-count">${count(p)}</span></div>`
        + (p.running ? `<div class="pl-bar"><i style="width:${pct(p)}%"></i></div>` : '') + list(p) + (p.running ? `<div style="margin-top:2px">${now(p)}</div>` : '');
      const chat = document.querySelector('#chat .chat'); if (!chat) return;
      // a real run puts it below its latest step, which is at the bottom while pi works; the fake run is always "now"
      const anchor = chat.querySelector('.standalone');
      anchor ? chat.insertBefore(el, anchor) : chat.append(el);
    }
    if (variant === 'C' && p.running) {
      const el = Object.assign(document.createElement('div'), {id: 'plC'});
      if (open) { el.className = 'min'; el.dataset.pl = 'toggle'; el.innerHTML = `<div style="display:flex;gap:8px;align-items:center">${ring(p)}<span class="pl-count">${count(p)}</span></div>`; }
      else el.innerHTML = `<div class="hd"><span class="tag">Plan · ${count(p)}</span><button class="icon-btn" data-pl="toggle" title="Make it small" style="width:22px;height:22px">–</button></div><div class="goal">${esc(p.goal)}</div><ol>`
        + p.steps.map((s, i) => `<li class="${s.done ? 'done' : s.now ? 'now' : ''}">${ck(s)}<span class="tx">${esc(s.text)}${s.now ? `<span class="sub">${esc(p.now)}</span>` : ''}</span></li>`).join('') + `</ol>`;
      $('main').append(el);
    }
    if (variant === 'D' && p.running) {
      const el = Object.assign(document.createElement('div'), {id: 'plD'});
      el.innerHTML = `<div class="row" data-pl="toggle"><span class="pl-count">Step ${Math.min(p.steps.filter(s => s.done).length + 1, p.steps.length)} of ${p.steps.length}</span>${now(p)}<span class="pl-count">${open ? '▾' : '▴'}</span></div>`
        + (open ? `<div class="body"><div style="font:600 13.5px var(--serif)">${esc(p.goal)}</div>${list(p)}</div>` : '') + `<div class="pl-bar"><i style="width:${pct(p)}%"></i></div>`;
      $('#composer .cbox').before(el);
    }
  }
  function redraw() { mount(); drawSw(); }

  // the page redraws the chat often; put the variant back each time
  const realDrawChat = drawChat;
  drawChat = function () { realDrawChat(); mount(); };
  document.addEventListener('click', e => { if (e.target.closest('[data-pl=toggle]')) { open = !open; redraw(); } });

  // ---- the switcher
  const sw = Object.assign(document.createElement('div'), {id: 'plsw'});
  document.body.append(sw);
  function drawSw() {
    const p = state();
    sw.innerHTML = `<button data-sw="-1">←</button><span class="lbl">${variant} · ${VARIANTS[variant]}</span><button data-sw="1">→</button>`
      + `<span class="st">${p.running ? `step ${p.steps.filter(s => s.done).length + 1}/${p.steps.length} running` : 'run done'}</span>`
      + `<button data-sim="pause">${sim.paused ? '▶' : '❚❚'}</button><button data-sim="next" title="Next step">⏭</button>`;
  }
  window.planProto = {set: v => { variant = v; open = false; redraw(); }, open: () => { open = true; redraw(); }};
  function go(d) {
    variant = keys[(keys.indexOf(variant) + d + keys.length) % keys.length]; open = false;
    localStorage.setItem('proto.planVariant', variant);
    const u = new URL(location.href); u.searchParams.set('variant', variant); history.replaceState(history.state, '', u);
    redraw();
  }
  sw.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sw) go(+b.dataset.sw);
    else if (b.dataset.sim === 'pause') { sim.paused = !sim.paused; drawSw(); }
    else if (b.dataset.sim === 'next') { const was = sim.paused; sim.paused = false; tick(); sim.paused = was; drawSw(); }
  });
  addEventListener('keydown', e => {
    if (e.target.closest?.('input,textarea,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(e.key === 'ArrowLeft' ? -1 : 1); }
  });
  redraw();
})();
