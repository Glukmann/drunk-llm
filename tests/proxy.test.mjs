import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applySampling, createProxy } from '../proxy/server.mjs';

const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-proxy-'));
const setBac = (home, bac) => {
  const now = Date.now();
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    bac, updated_at: now, last_shot_at: now,
    peak: { bac, at: now }, shots: [{ at: now, delta: bac }], sobered_at: null,
  }));
};
const enableProxy = (home) =>
  writeFileSync(join(home, 'config.json'), JSON.stringify({ proxy_enabled: true }));

let upstream;
let upstreamUrl;
before(async () => {
  upstream = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      upstream.lastRequest = { url: req.url, headers: req.headers, body };
      if (req.url.includes('/stream')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"a":1}\n\ndata: [DONE]\n\n');
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;
});
after(() => upstream.close());

const withProxy = async (home, fn) => {
  const server = createProxy({ home, upstream: upstreamUrl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`, server);
  } finally {
    server.close();
  }
};

const chatBody = JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
const postChat = (base, path = '/v1/chat/completions') =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    body: chatBody,
  });

test('applySampling merges hint into JSON and passes junk through', () => {
  const hint = { temperature: 0.9, top_p: 0.95, min_p: 0.03 };
  const out = JSON.parse(applySampling('{"model":"m"}', hint));
  assert.equal(out.temperature, 0.9);
  assert.equal(out.top_p, 0.95);
  assert.equal(out.min_p, 0.03);
  assert.equal(out.model, 'm');
  assert.equal(applySampling('not json', hint), 'not json');
});

test('drunk + enabled: sampling hint and auth reach upstream', async () => {
  const home = tmpHome();
  enableProxy(home);
  setBac(home, 0.6); // euphoria
  await withProxy(home, async (base) => {
    const resp = await postChat(base);
    assert.equal(resp.status, 200);
    const sent = JSON.parse(upstream.lastRequest.body);
    assert.equal(sent.temperature, 0.9);
    assert.equal(sent.top_p, 0.95);
    assert.equal(sent.min_p, 0.03);
    assert.equal(sent.model, 'm');
    assert.equal(upstream.lastRequest.headers.authorization, 'Bearer test-token');
  });
});

test('sober: body forwarded byte-identical', async () => {
  const home = tmpHome();
  enableProxy(home);
  await withProxy(home, async (base) => {
    await postChat(base);
    assert.equal(upstream.lastRequest.body, chatBody);
  });
});

test('proxy disabled in config: body forwarded byte-identical even when drunk', async () => {
  const home = tmpHome();
  setBac(home, 2.0);
  await withProxy(home, async (base) => {
    await postChat(base);
    assert.equal(upstream.lastRequest.body, chatBody);
  });
});

test('SSE stream passes through unchanged', async () => {
  const home = tmpHome();
  enableProxy(home);
  setBac(home, 0.6);
  await withProxy(home, async (base) => {
    const resp = await postChat(base, '/v1/stream');
    assert.equal(await resp.text(), 'data: {"a":1}\n\ndata: [DONE]\n\n');
  });
});

test('upstream down: 502 with plain error, server stays alive', async () => {
  const home = tmpHome();
  enableProxy(home);
  const server = createProxy({ home, upstream: 'http://127.0.0.1:1' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const r1 = await postChat(base);
    assert.equal(r1.status, 502);
    assert.match(await r1.text(), /upstream error/);
    const r2 = await postChat(base);
    assert.equal(r2.status, 502);
  } finally {
    server.close();
  }
});

test('server binds loopback only', async () => {
  const home = tmpHome();
  await withProxy(home, async (_base, server) => {
    assert.equal(server.address().address, '127.0.0.1');
  });
});

test('path-ful upstream: /v1 prefix is not duplicated', async () => {
  const home = tmpHome();
  enableProxy(home);
  setBac(home, 0.6);
  const server = createProxy({ home, upstream: `${upstreamUrl}/coding/v1` });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    await postChat(base);
    assert.equal(upstream.lastRequest.url, '/coding/v1/chat/completions');
  } finally {
    server.close();
  }
});

test('proxy_inject_keys limits which sampling keys are injected', async () => {
  const home = tmpHome();
  writeFileSync(join(home, 'config.json'), JSON.stringify({ proxy_enabled: true, proxy_inject_keys: ['temperature'] }));
  setBac(home, 0.6);
  await withProxy(home, async (base) => {
    await postChat(base);
    const sent = JSON.parse(upstream.lastRequest.body);
    assert.equal(sent.temperature, 0.9);
    assert.equal(sent.top_p, undefined);
    assert.equal(sent.min_p, undefined);
  });
});

test('corrupt state file fails open: request passes through unchanged', async () => {
  const home = tmpHome();
  enableProxy(home);
  writeFileSync(join(home, 'state.json'), JSON.stringify({ shots: 'nope', bac: 'x' }));
  await withProxy(home, async (base) => {
    const resp = await postChat(base);
    assert.equal(resp.status, 200);
    assert.equal(upstream.lastRequest.body, chatBody);
  });
});
