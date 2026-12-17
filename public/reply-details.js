// Reply details: the one small line below what pi did for a message of yours that says when it finished, the tokens
// in and out, and what it cost. Loaded by index.html as a plain script (ReplyDetails is a global there) and imported
// by test/reply-details.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// pi answers a message with several model calls, most of them tool calls with no text. The keeper puts on each item
// when its call was written (at), and on the first item of a call what the call used (use). The line adds up every
// call of the Run and goes below the last thing pi did in it, once the Run is over, so the lines on screen add up to
// what the Branch cost.
(function (root) {
  const none = () => ({at: 0, in: 0, out: 0, cache: 0, cost: 0, calls: 0});
  const tok = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
  const money = c => !c ? '$0' : c < .01 ? '<$0.01' : c >= 100 ? '$' + Math.round(c) : '$' + c.toFixed(2);
  const ReplyDetails = root.ReplyDetails = {
    // item id -> {at, in, out, cache, cost, calls}: the line to show below that item
    lines(items, {live} = {}) {
      const out = new Map();
      let sum = none(), last = null; // last: the last thing pi did in the Run so far
      const close = () => { if (last && (sum.calls || sum.at)) out.set(last, sum); sum = none(); last = null; };
      for (const e of items) {
        if (e.k === 'user') { close(); continue; }
        if (e.use) { sum.in += e.use.in; sum.out += e.use.out; sum.cache += e.use.cache; sum.cost += e.use.cost; sum.calls++; }
        if (e.use || e.at) { sum.at = e.at || sum.at; last = e.id; }
      }
      if (!live) close(); // the Run under way has more to come
      return out;
    },
    // the parts of a line to show, for what the settings ask for. clock: a time in ms -> text
    parts(line, {time, tokens, cost}, clock) {
      const out = [];
      if (time && line.at) out.push(clock(line.at));
      if (tokens && line.calls) out.push(tok(line.in) + ' in', tok(line.out) + ' out');
      if (cost && line.calls) out.push(money(line.cost));
      return out;
    },
    // what hovering a line says
    title: line => !line.calls ? '' : (line.calls === 1 ? 'One model call' : `${line.calls} model calls, tool calls included`)
      + (line.cache ? ` · ${tok(line.cache)} of the tokens in came from the cache` : ''),
  };
})(globalThis);
