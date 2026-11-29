import http from 'node:http';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  defaultHome, loadConfig, loadState, computeBac, computeFlags, resolveStage, loadStages,
} from '../core/engine/drink.mjs';

const DEFAULT_UPSTREAM = 'https://api.kimi.ai/coding/v1';

const ALL_SAMPLING_KEYS = ['temperature', 'top_p', 'min_p'];

export function applySampling(bodyText, hint, keys = ALL_SAMPLING_KEYS) {
  try {
    const body = JSON.parse(bodyText);
    for (const key of keys) {
      if (key in hint) body[key] = hint[key];
    }
    return JSON.stringify(body);
  } catch {
    return bodyText;
  }
}

function joinUrl(upstream, reqUrl) {
  const base = upstream.replace(/\/+$/, '');
  if (base.endsWith('/v1') && reqUrl.startsWith('/v1/')) return base + reqUrl.slice(3);
  return base + reqUrl;
}

function currentSampling(home) {
  try {
    const config = loadConfig(home);
    if (!config.proxy_enabled) return null;
    const state = loadState(home);
    const now = Date.now();
    const { bac: rawBac } = computeBac(state, config, now);
    const bac = Math.round(rawBac * 100) / 100;
    const flags = computeFlags(state, config, now);
    const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
    if (stage.id === 'sober') return null;
    return { hint: stage.sampling_hint, keys: config.proxy_inject_keys ?? ALL_SAMPLING_KEYS };
  } catch {
    return null; // fail open: corrupt state must not break the API path
  }
}

export function createProxy({ home = defaultHome(), upstream = process.env.DRUNK_UPSTREAM || DEFAULT_UPSTREAM } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = Buffer.concat(chunks).toString('utf8');

      const sampling = currentSampling(home);
      if (sampling && req.method === 'POST' && (req.url ?? '').includes('/chat/completions')) {
        body = applySampling(body, sampling.hint, sampling.keys);
      }

      const headers = { ...req.headers };
      delete headers.host;
      delete headers['content-length'];
      delete headers['transfer-encoding'];
      delete headers.connection;

      const resp = await fetch(joinUrl(upstream, req.url ?? ''), {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : body,
        redirect: 'manual',
      });

      const respHeaders = Object.fromEntries(resp.headers.entries());
      delete respHeaders['content-encoding'];
      delete respHeaders['content-length'];
      delete respHeaders['transfer-encoding'];
      delete respHeaders.connection;
      res.writeHead(resp.status, respHeaders);

      if (resp.body) {
        const reader = resp.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`drunk-proxy: upstream error: ${err?.message ?? err}`);
    }
  });
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const home = defaultHome();
  const config = loadConfig(home);
  const port = Number(process.env.DRUNK_PROXY_PORT || config.proxy_port || 8377);
  const upstream = process.env.DRUNK_UPSTREAM || DEFAULT_UPSTREAM;
  createProxy({ home, upstream }).listen(port, '127.0.0.1', () => {
    console.log(`drunk-proxy: 127.0.0.1:${port} → ${upstream} (sampling ${config.proxy_enabled ? 'ON' : 'off — set proxy_enabled in ~/.drunk-llm/config.json'})`);
  });
}
