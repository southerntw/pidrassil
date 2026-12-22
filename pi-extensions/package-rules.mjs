// How pi's settings name the parts of a Package, and what to call them. Used by packages.mjs beside it; apart from it
// because that one only loads inside pi.
import path from 'node:path';

export const TYPES = ['extensions', 'skills', 'prompts', 'themes'];
const bare = p => /^[!+-]/.test(p) ? p.slice(1) : p;
// the ways pi's settings may name one file: a skill also goes by its folder
const names = rel => [rel, rel.replace(/\/SKILL\.md$/, '')];
export const without = (list, rel, marks) => list.filter(p => !(marks.test(p) && names(rel).includes(bare(p))));

// The patterns of one type in a package's line, with one file switched. In pi, no list means everything and an empty
// one nothing, and a list with only +/- in it starts from everything: so what is left must not turn into another kind.
export function switchPart(list, rel, on) {
  if (!on) return [...without(list || [], rel, /^[+-]/), '-' + rel];
  if (!list) return undefined;
  if (!list.length) return [rel];
  const rest = without(list, rel, /^[!+-]/);
  if (!rest.length) return undefined;
  return rest.some(p => !/^[+-]/.test(p)) && !names(rel).some(n => rest.includes(n)) ? [...rest, '+' + rel] : rest;
}
// what a file is called: its name, or its folder's when the name says nothing
export function partName(rel) {
  const bits = rel.split('/'), last = bits.pop().replace(/\.[^.]+$/, '');
  if (!/^(index|extension|main|SKILL)$/i.test(last)) return last;
  while (bits.length > 1 && /^(src|dist|lib|extensions?)$/i.test(bits.at(-1))) bits.pop();
  return bits.at(-1) || last;
}
export const isLocal = source => /^[./~]/.test(source);
export const packageName = source => isLocal(source) ? path.basename(source) : source.replace(/^npm:/, '').replace(/^(git:|https?:\/\/|ssh:\/\/)+/, '').replace(/^git@/, '').replace(/\.git(?=@|$)/, '').replace(/(?<=.)@[^@/]*$/, '');
// the first sentence of the comment a file starts with
export function aboutOf(text) {
  const m = /^\s*(?:\/\*\*?([\s\S]*?)\*\/|((?:[ \t]*\/\/.*\n?)+))/.exec(text);
  const s = (m?.[1] ?? m?.[2] ?? '').split('\n').map(l => l.replace(/^\s*(\*|\/\/)?\s?/, '').trim()).join('\n').trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ');
  return (/^.*?[.!?](?=\s|$)/.exec(s)?.[0] || s).slice(0, 200);
}
