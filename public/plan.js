// Plan: what the agent said it is doing, with the `plan` tool (pi-extensions/plan.mjs), shown above the chat while
// it works. Loaded by index.html as a plain script (Plan is a global there) and imported by test/plan.test.mjs.
// See GLOSSARY.md and docs/adr/0007.
//
// A Plan belongs to one Run: the latest `plan` call since your last message, while that Run is working. Each call
// carries the whole plan, so the latest one is all there is. A call whose arguments are not a plan (cut short, or the
// model got it wrong) is passed over for the one before it.
(function (root) {
  const str = v => typeof v === 'string' ? v.trim() : '';
  const Plan = root.Plan = {
    // the arguments of one `plan` call, as a Plan, or null when they are not one
    read(args) {
      let a = args;
      if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return null; } }
      if (!a || typeof a !== 'object' || !Array.isArray(a.steps)) return null;
      const steps = a.steps.map(s => typeof s === 'string' ? {text: s.trim(), done: false} : {text: str(s?.text), done: s?.done === true}).filter(s => s.text);
      if (!steps.length && !str(a.goal)) return null;
      const at = steps.findIndex(s => !s.done); // the step under way: the first one not done
      return {goal: str(a.goal), now: str(a.now), steps: steps.map((s, i) => ({...s, now: i === at})), done: steps.filter(s => s.done).length, total: steps.length};
    },
    // the Plan to show for a chat's items, or null: none while no Run works, or when this Run made none
    of(items, {live}) {
      if (!live) return null;
      for (let i = items.length - 1; i >= 0; i--) {
        const e = items[i];
        if (e.k === 'user') return null;
        if (e.k === 'tool' && e.tool === 'plan' && !e.err) { const p = Plan.read(e.args); if (p) return p; }
      }
      return null;
    },
  };
})(globalThis);
