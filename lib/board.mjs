// Boards: where the keeper keeps what was drawn on each Chat's Board. See GLOSSARY.md.
//
//   createBoards(dir) -> { file(id), read(id), write(id, doc) }
//
// One JSON file per chat, named by the chat's id, in the keeper's data folder: a board is yours, not pi's, so it is
// neither in the Session file nor in the Project folder. What the shapes mean is the page's business
// (public/board.js); here a board is a document with a list of shapes and a size limit. An empty board has no file.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { bad } from './util.mjs';

const CAP = 4e6; // characters of JSON: thousands of strokes

export function createBoards(dir) {
  const file = id => {
    if (!/^[\w-][\w.-]{0,120}$/.test(String(id))) throw bad('Not a chat id');
    return path.join(dir, id + '.json');
  };
  return {
    file,
    async read(id) {
      try { const doc = JSON.parse(await fsp.readFile(file(id), 'utf8')); return { v: 1, shapes: Array.isArray(doc.shapes) ? doc.shapes : [] }; }
      catch (e) { if (e.code === 400) throw e; return { v: 1, shapes: [] }; }
    },
    async write(id, doc) {
      const f = file(id);
      if (!Array.isArray(doc?.shapes)) throw bad('A board is a list of shapes');
      if (!doc.shapes.length) { await fsp.rm(f, { force: true }); return { shapes: 0 }; }
      const text = JSON.stringify({ v: 1, shapes: doc.shapes });
      if (text.length > CAP) throw bad('This board is too big to save. Clear some of it.', 413);
      await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
      await fsp.writeFile(f + '.part', text); // whole or not at all: a board half written is a board lost
      await fsp.rename(f + '.part', f);
      return { shapes: doc.shapes.length };
    },
  };
}
