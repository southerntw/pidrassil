// lib/voice.mjs against a stand-in Speech service on a real port: it answers with how many samples it heard.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createVoice, MAX_PHRASE_BYTES } from '../lib/voice.mjs';

const listen = handler => new Promise(r => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => r(s)); });
const urlOf = s => `http://127.0.0.1:${s.address().port}`;
const servers = [];
after(() => servers.forEach(s => s.close()));

async function service({ ready = true } = {}) {
  const s = await listen(async (req, res) => {
    const send = (code, b) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.url === '/health') return ready ? send(200, { ok: true }) : send(503, { ok: false, error: 'loading the model' });
    let n = 0; for await (const c of req) n += c.length;
    send(200, { text: `heard ${n / 2} samples`, ms: 5 });
  });
  servers.push(s);
  return s;
}

test('a Phrase goes to the Speech service and its text comes back', async () => {
  const voice = createVoice({ url: urlOf(await service()) + '/' });
  assert.deepEqual(await voice.status(), { on: true });
  assert.deepEqual(await voice.phrase(Buffer.alloc(3200)), { text: 'heard 1600 samples', ms: 5 });
});

test('an empty Phrase is no text, without asking the service', async () => {
  const voice = createVoice({ url: 'http://127.0.0.1:9' });
  assert.deepEqual(await voice.phrase(Buffer.alloc(0)), { text: '', ms: 0 });
});

test('a Phrase over a minute is refused', async () => {
  const voice = createVoice({ url: urlOf(await service()) });
  await assert.rejects(voice.phrase(Buffer.alloc(MAX_PHRASE_BYTES + 2)), e => e.code === 413);
});

test('a service still loading its model is not on, and says why', async () => {
  const voice = createVoice({ url: urlOf(await service({ ready: false })) });
  assert.deepEqual(await voice.status(), { on: false, error: 'loading the model' });
});

test('no service: not on, and a Phrase fails with how to start it', async () => {
  const s = await listen(() => {}), url = urlOf(s);
  await new Promise(r => s.close(r)); // a port nothing listens on
  const voice = createVoice({ url });
  const st = await voice.status();
  assert.equal(st.on, false);
  assert.match(st.error, /not running.*npm start --prefix voice/);
  await assert.rejects(voice.phrase(Buffer.alloc(320)), e => e.code === 503 && /not running/.test(e.message));
});
