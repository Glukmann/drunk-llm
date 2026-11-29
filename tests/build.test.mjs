import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...opts });

test('build assembles a self-contained installable bundle', () => {
  const out = mkdtempSync(join(tmpdir(), 'drunk-dist-'));
  const build = run([join(ROOT, 'build', 'build.mjs'), '--out', out]);
  assert.equal(build.status, 0, build.stderr);
  assert.match(build.stdout, /Kimi Code: {2,}\/plugins install /);
  assert.match(build.stdout, /OpenClaw: {2,}openclaw plugins install --link /);
  assert.match(build.stdout, /Claude Code: claude --plugin-dir /);

  const bundle = join(out, 'kimi-code');
  const manifest = JSON.parse(readFileSync(join(bundle, 'kimi.plugin.json'), 'utf8'));
  for (const h of manifest.hooks) {
    const rel = h.command.replace(/^node \.\//, '').split(' ')[0];
    assert.ok(existsSync(join(bundle, rel)), `hook path inside bundle: ${rel}`);
  }

  const engine = join(bundle, 'core', 'engine', 'drink.mjs');
  assert.ok(existsSync(engine), 'engine inside bundle');

  const home = mkdtempSync(join(tmpdir(), 'drunk-home-'));
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const soberInject = run([engine, 'hook', 'inject'], { env, input: '{}' });
  assert.equal(soberInject.status, 0);
  assert.equal(soberInject.stdout.trim(), '');

  assert.equal(run([engine, 'shot'], { env }).status, 0);
  const drunkInject = run([engine, 'hook', 'inject'], { env, input: '{}' });
  assert.match(drunkInject.stdout, /^\[DRUNK: /);
  assert.match(drunkInject.stdout, /stage: euphoria/);
});

test('build assembles a self-contained openclaw bundle', () => {
  const out = mkdtempSync(join(tmpdir(), 'drunk-dist-'));
  const build = run([join(ROOT, 'build', 'build.mjs'), '--out', out]);
  assert.equal(build.status, 0, build.stderr);

  const bundle = join(out, 'openclaw');
  const manifest = JSON.parse(readFileSync(join(bundle, 'openclaw.plugin.json'), 'utf8'));
  assert.equal(manifest.id, 'drunk-llm');
  assert.ok(manifest.commandAliases.some((a) => a.name === 'drink'));

  const pkg = JSON.parse(readFileSync(join(bundle, 'package.json'), 'utf8'));
  assert.ok(pkg.openclaw.extensions.includes('./index.mjs'));

  assert.ok(existsSync(join(bundle, 'index.mjs')), 'plugin entry inside bundle');
  assert.ok(existsSync(join(bundle, 'core', 'engine', 'drink.mjs')), 'engine inside bundle');
  assert.ok(existsSync(join(bundle, 'core', 'personas', 'euphoria.md')), 'personas inside bundle');
});

test('README exists with install, safety and license lines', () => {
  const text = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(text, /plugins install/);
  assert.match(text, /safety policy/i);
  assert.match(text, /MIT/);
});
