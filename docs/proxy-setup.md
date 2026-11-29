# Sampling proxy setup (the "weights" layer)

The proxy is the layer where intoxication becomes real decoding randomness: it sits between your agent CLI and the model API, reads the current stage from `~/.drunk-llm/state.json`, and merges the stage's `sampling_hint` (`temperature`, `top_p`, `min_p`) into every chat-completions request. Sober state or `proxy_enabled: false` → the request passes through byte-identical. Responses (including SSE streams) are passed through unchanged. It binds `127.0.0.1` only and never logs request bodies.

## Run

```bash
# 1. enable in ~/.drunk-llm/config.json:
#    { "proxy_enabled": true, "proxy_port": 8377 }
node proxy/server.mjs
# drunk-proxy: 127.0.0.1:8377 → https://api.kimi.ai/coding/v1 (sampling ON)
```

`DRUNK_UPSTREAM` overrides the upstream; `DRUNK_PROXY_PORT` overrides the port; `DRUNK_LLM_HOME` overrides the state home.

URL join rule: when the upstream ends in `/v1` and the client path starts with `/v1/`, the prefix is applied once (`https://api.kimi.ai/coding/v1` + `/v1/chat/completions` → `/coding/v1/chat/completions`).

Which sampling keys get injected is configurable via `proxy_inject_keys` in `~/.drunk-llm/config.json` (default `["temperature", "top_p", "min_p"]`). If your upstream rejects `min_p` (it is not an OpenAI-standard field), drop it from the list.

## Kimi Code provider

Add to `~/.kimi-code/config.toml`:

```toml
[providers."local:drunk"]
type = "openai"
base_url = "http://127.0.0.1:8377/v1"
api_key = "<your Kimi platform API key>"

[models."drunk/kimi"]
provider = "local:drunk"
model = "kimi-for-coding"
max_context_size = 262144
```

Then start sessions with `-m drunk/kimi` (or set `default_model`).

## Auth spike results (2026-11-29, kimi CLI 2.8.1)

Verified against a mock upstream with a live `kimi -p` run:

1. **The managed OAuth subscription token is NOT shared with custom providers.** A provider without `api_key` fails fast: `provider local:drunk has no credential configured`. You need a Kimi platform API key (or any other OpenAI-compatible provider + key).
2. **With `api_key` set, the full path works.** The captured request at the upstream, with the state at euphoria (0.6‰):

```json
{
  "url": "/v1/chat/completions",
  "authorization": "Bearer dummy-spike-key",
  "model": "kimi-for-coding",
  "temperature": 0.9,
  "top_p": 0.95,
  "min_p": 0.03,
  "messages_count": 6
}
```

The provider's key passes through the proxy untouched, and the stage's sampling hint is merged into the live request. (The mock's canned response was intentionally minimal, so the CLI turn itself reported failure — the request side is what the spike verifies.)

## Fallbacks

- Any OpenAI-compatible endpoint works as upstream (`DRUNK_UPSTREAM`), with that provider's key in the Kimi provider config.
- Without a usable API key, run the plugin without the proxy: the persona/state/tool-gating layers are fully prompt-level and need nothing extra.
