// What pi has installed on this machine, for the Extensions menu: Packages, and extensions of your own.
//
//   list()        -> what pi-extensions/packages.mjs lists
//   change(what)  one of { install: source } { update: source } { remove: source } { package: source, on }
//                 { part: { source, type, rel }, on } { own: path, on }; resolves with the list after it
//   folder()      -> the folder your own extensions go in, made when it is not there
//
// pi does all of it (docs/adr/0010): `pi.ask(question)` runs the helper extension and `pi.command(args)` a pi command
// (both lib/pi-process.mjs). One change at a time, so none is made from a list another one is changing.
// file: where the settings of Packages you switched off are kept, to put back what you had chosen in them.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { bad } from './util.mjs';

// what someone types or pastes, as a source pi can install; `pi install npm:x` from a README is fine too
export function sourceOf(text) {
  const s = String(text || '').trim().replace(/^pi\s+install\s+/, '').trim();
  if (/\s/.test(s) || !/^(npm:[@\w]|git:[\w]|https?:\/\/\w|ssh:\/\/\w|~?\/)/.test(s)) throw bad('Start with npm:, git: or https://, such as npm:pi-background');
  return s;
}

export function createPiPackages({ pi, file }) {
  let last = Promise.resolve();
  const inTurn = fn => { const p = last.then(fn); last = p.catch(() => {}); return p; };
  const readOff = async () => { try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return {}; } };
  const writeOff = async off => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, JSON.stringify(off, null, 2) + '\n'); };
  const known = async source => {
    const p = (await pi.ask({ op: 'list' })).packages.find(p => p.source === source);
    if (!p) throw bad('That package is not installed any more', 409);
    return p.folder || source; // pi's settings name a folder relative to themselves, its commands to where they run
  };
  async function switchPackage(source, on) {
    const off = await readOff(), { entry } = await pi.ask({ op: 'package', source, on, entry: off[source] });
    if (on) delete off[source]; else if (entry) off[source] = entry;
    await writeOff(off);
  }
  return {
    list: () => inTurn(() => pi.ask({ op: 'list' })),
    change: what => inTurn(async () => {
      const on = !!what.on;
      if (what.install) await pi.command(['install', sourceOf(what.install)]);
      else if (what.update) await pi.command(['update', await known(what.update)]);
      else if (what.remove) await pi.command(['remove', await known(what.remove)]);
      else if (what.package) await switchPackage(String(what.package), on);
      else if (what.part) await pi.ask({ op: 'part', source: String(what.part.source), type: String(what.part.type), rel: String(what.part.rel), on });
      else if (what.own) await pi.ask({ op: 'own', path: String(what.own), on });
      else throw bad('Nothing to change');
      return pi.ask({ op: 'list' });
    }),
    async folder() {
      const { dir } = await inTurn(() => pi.ask({ op: 'list' }));
      await fsp.mkdir(dir, { recursive: true });
      return dir;
    },
  };
}
