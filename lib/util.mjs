// Small helpers shared by the keeper's modules.

// the text of a pi message's content (a string, or blocks of which only the text ones count)
export const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n') : '';
export const clip = (s, n) => s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more characters)` : s;
export const lastLine = s => String(s || '').trim().split('\n').pop() || '';
// quote for a POSIX shell
export const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// an error the http handler answers with this status instead of 500
export const bad = (msg, code = 400) => Object.assign(new Error(msg), { code });

// what a chat cost: pi records usage and dollars on every reply, and on requests that are not one (replies: 0), such as
// those that keep an idle chat's prompt cache warm
export const noSpent = () => ({ cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, replies: 0 });
export function addSpent(s, u, replies = 1) {
  if (!u) return;
  s.cost += u.cost?.total || 0; s.input += u.input || 0; s.output += u.output || 0; s.cacheRead += u.cacheRead || 0; s.cacheWrite += u.cacheWrite || 0; s.replies += replies;
}
