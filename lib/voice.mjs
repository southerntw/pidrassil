// Dictation, as the keeper sees it (docs/adr/0011): it passes each Phrase the page sends to the Speech service on
// this machine (voice/server.mjs) and passes its text back. The keeper does not start the service; while it is not
// there, `status` says so and the page shows no microphone.
import { bad } from './util.mjs';

// a Phrase is 16 kHz mono 16-bit PCM, so a minute is 1.92 MB; the service refuses longer ones too
export const MAX_PHRASE_BYTES = 60 * 16000 * 2;

export function createVoice({ url }) {
  const base = String(url).replace(/\/+$/, '');
  const absent = e => bad(`The Speech service is not running at ${base} (${e.cause?.code || e.message}). Start it with: npm start --prefix voice`, 503);
  return {
    // { on: true } when the service can take a Phrase now; otherwise { on: false, error }, why not
    async status() {
      try {
        const r = await fetch(base + '/health', { signal: AbortSignal.timeout(2000) }), b = await r.json().catch(() => ({}));
        return r.ok && b.ok ? { on: true } : { on: false, error: b.error || `HTTP ${r.status}` };
      } catch (e) { return { on: false, error: absent(e).message }; }
    },
    // the text of one Phrase: { text, ms }
    async phrase(pcm) {
      if (!pcm.length) return { text: '', ms: 0 };
      if (pcm.length > MAX_PHRASE_BYTES) throw bad('A phrase is at most a minute long', 413);
      let r;
      try { r = await fetch(base + '/phrase', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm, signal: AbortSignal.timeout(60000) }); }
      catch (e) { throw absent(e); }
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw bad(`The Speech service: ${b.error || `HTTP ${r.status}`}`, 503);
      return { text: String(b.text || ''), ms: +b.ms || 0 };
    },
  };
}
