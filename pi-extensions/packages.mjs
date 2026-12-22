// What pi has installed, and switching parts of it on and off (GLOSSARY.md: Package, Extension; docs/adr/0010).
// lib/pi-packages.mjs runs a pi with only this file (`pi -e`) and one question in PIDRASSIL_PACKAGES. pi's own package
// manager answers it here, so what counts as installed or switched off is what pi says, and its settings file is
// written by pi, under pi's lock. Then this pi exits, before it does anything else.
//
//   { op: 'list' }                                  -> the list below
//   { op: 'part', source, type, rel, on }           one part of a package
//   { op: 'package', source, on, entry? }           a whole package. Off answers `entry`, the line it had in pi's
//                                                   settings; on puts that line back, or loads all of it without one
//   { op: 'own', path, on }                         an extension that is not in a package
//
// list: { dir, packages: [{ source, name, about, version, folder, installed, on, parts: [{ type, name, rel, on }] }],
//         own: [{ name, about, path, on }] }
// dir: where your own extensions go; folder: where a package that is a folder on this machine is, else ''
import fs from 'node:fs';
import path from 'node:path';
import { DefaultPackageManager, SettingsManager, getAgentDir } from '@earendil-works/pi-coding-agent'; // static: pi only provides it that way
import { TYPES, aboutOf, isLocal, packageName, partName, switchPart, without } from './package-rules.mjs';

async function answer(q) {
  const cwd = process.cwd(), agentDir = getAgentDir(), settings = SettingsManager.create(cwd, agentDir);
  const pm = new DefaultPackageManager({ cwd, agentDir, settingsManager: settings, commandOutput: 'capture' });
  const all = await pm.resolve(async () => 'skip'); // a package that is not there is listed as such, not installed now
  const lines = [...(settings.getGlobalSettings().packages || [])], sourceOf = l => typeof l === 'string' ? l : l.source;
  const relOf = x => path.relative(x.metadata.baseDir || agentDir, x.path).split(path.sep).join('/');
  const own = all.extensions.filter(x => x.metadata.origin === 'top-level' && x.metadata.scope === 'user' && x.metadata.source !== 'builtin');

  if (q.op === 'list') return {
    dir: path.join(agentDir, 'extensions'),
    packages: pm.listConfiguredPackages().filter(p => p.scope === 'user').map(p => {
      const parts = TYPES.flatMap(type => all[type].filter(x => x.metadata.origin === 'package' && x.metadata.source === p.source).map(x => ({ type, name: partName(relOf(x)), rel: relOf(x), on: x.enabled })));
      let pkg = {}; try { pkg = JSON.parse(fs.readFileSync(path.join(p.installedPath, 'package.json'), 'utf8')); } catch {}
      return { source: p.source, name: packageName(p.source), about: String(pkg.description || ''), version: String(pkg.version || ''), folder: isLocal(p.source) ? p.installedPath || '' : '', installed: !!p.installedPath, on: parts.some(x => x.on), parts };
    }),
    own: own.map(x => { let text = ''; try { text = fs.readFileSync(x.path, 'utf8'); } catch {} return { name: partName(relOf(x)), about: aboutOf(text), path: x.path, on: x.enabled }; }),
  };

  let out = {};
  if (q.op === 'own') {
    const x = own.find(o => o.path === q.path);
    if (!x) throw new Error('That extension is not there any more');
    const rel = relOf(x), rest = without(settings.getGlobalSettings().extensions || [], rel, /^[!+-]/);
    settings.setExtensionPaths(q.on ? rest.some(p => p.startsWith('!')) ? [...rest, '+' + rel] : rest : [...rest, '-' + rel]);
  } else {
    const i = lines.findIndex(l => sourceOf(l) === q.source);
    if (i < 0) throw new Error('That package is not installed any more');
    if (q.op === 'package') {
      if (!TYPES.every(t => lines[i][t]?.length === 0)) out = { entry: lines[i] }; // off already: nothing worth keeping
      lines[i] = q.on ? q.entry && sourceOf(q.entry) === q.source ? q.entry : q.source : { ...(typeof lines[i] === 'object' && lines[i]), source: q.source, ...Object.fromEntries(TYPES.map(t => [t, []])) };
    } else if (q.op === 'part' && TYPES.includes(q.type)) {
      if (!all[q.type].some(x => x.metadata.source === q.source && relOf(x) === q.rel)) throw new Error('That part is not in the package any more');
      const line = typeof lines[i] === 'string' ? { source: lines[i] } : { ...lines[i] }, next = switchPart(line[q.type], q.rel, q.on);
      if (next) line[q.type] = next; else delete line[q.type];
      lines[i] = Object.keys(line).length === 1 ? line.source : line;
    } else throw new Error('Unknown request');
    settings.setPackages(lines);
  }
  await settings.flush();
  const [failed] = settings.drainErrors();
  if (failed) throw failed.error || new Error('pi could not write its settings');
  return out;
}

export default async function () {
  if (!process.env.PIDRASSIL_PACKAGES) return;
  let r; try { r = await answer(JSON.parse(process.env.PIDRASSIL_PACKAGES)); } catch (e) { r = { error: e.message }; }
  fs.writeFileSync(process.env.PIDRASSIL_PACKAGES_OUT, JSON.stringify(r));
  process.exit(0);
}
