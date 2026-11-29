import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx !== -1 ? resolve(process.argv[outIdx + 1]) : join(ROOT, 'dist');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const missing = [];

function check(cond, label) {
  if (!cond) missing.push(label);
}

function copyCore(bundle) {
  cpSync(join(ROOT, 'core'), join(bundle, 'core'), { recursive: true });
  check(existsSync(join(bundle, 'core', 'engine', 'drink.mjs')), `${bundle}: core/engine/drink.mjs`);
  check(existsSync(join(bundle, 'core', 'personas')), `${bundle}: core/personas/`);
}

function buildKimiCode() {
  const bundle = join(OUT, 'kimi-code');
  mkdirSync(bundle, { recursive: true });
  cpSync(join(ROOT, 'adapters', 'kimi-code'), bundle, { recursive: true });
  copyCore(bundle);

  const manifest = JSON.parse(readFileSync(join(bundle, 'kimi.plugin.json'), 'utf8'));
  for (const h of manifest.hooks ?? []) {
    const rel = h.command.replace(/^node \.\//, '').split(' ')[0];
    check(existsSync(join(bundle, rel)), `hook path: ${rel}`);
  }
  for (const f of readdirSync(join(bundle, 'commands'))) {
    if (!f.endsWith('.md')) continue;
    const text = readFileSync(join(bundle, 'commands', f), 'utf8');
    check(text.includes('core/engine/drink.mjs'), `commands/${f}: no engine reference`);
  }
  return bundle;
}

function buildOpenclaw() {
  const bundle = join(OUT, 'openclaw');
  mkdirSync(bundle, { recursive: true });
  cpSync(join(ROOT, 'adapters', 'openclaw'), bundle, { recursive: true });
  copyCore(bundle);

  const manifest = JSON.parse(readFileSync(join(bundle, 'openclaw.plugin.json'), 'utf8'));
  check(manifest.id === 'drunk-llm', 'openclaw.plugin.json: id must be drunk-llm');
  check((manifest.commandAliases ?? []).some((a) => a.name === 'drink'), 'openclaw.plugin.json: commandAliases must include drink');
  const pkg = JSON.parse(readFileSync(join(bundle, 'package.json'), 'utf8'));
  check((pkg.openclaw?.extensions ?? []).includes('./index.mjs'), 'package.json: openclaw.extensions must include ./index.mjs');
  const entry = readFileSync(join(bundle, 'index.mjs'), 'utf8');
  for (const needle of ['before_prompt_build', 'before_tool_call', "registerCommand", 'core']) {
    check(entry.includes(needle), `index.mjs: missing ${needle}`);
  }
  return bundle;
}

const kimi = buildKimiCode();
const openclaw = buildOpenclaw();

if (missing.length) {
  console.error(`build: broken bundle, missing:\n - ${missing.join('\n - ')}`);
  process.exit(1);
}
console.log(`Kimi Code: /plugins install ${kimi}`);
console.log(`OpenClaw:  openclaw plugins install --link ${openclaw} --force && openclaw plugins enable drunk-llm`);
