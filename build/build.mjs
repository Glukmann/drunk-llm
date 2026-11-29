import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx !== -1 ? resolve(process.argv[outIdx + 1]) : join(ROOT, 'dist');

const bundle = join(OUT, 'kimi-code');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(bundle, { recursive: true });
cpSync(join(ROOT, 'adapters', 'kimi-code'), bundle, { recursive: true });
cpSync(join(ROOT, 'core'), join(bundle, 'core'), { recursive: true });

const missing = [];
const manifest = JSON.parse(readFileSync(join(bundle, 'kimi.plugin.json'), 'utf8'));
for (const h of manifest.hooks ?? []) {
  const rel = h.command.replace(/^node \.\//, '').split(' ')[0];
  if (!existsSync(join(bundle, rel))) missing.push(`hook path: ${rel}`);
}
for (const f of readdirSync(join(bundle, 'commands'))) {
  if (!f.endsWith('.md')) continue;
  const text = readFileSync(join(bundle, 'commands', f), 'utf8');
  if (!text.includes('core/engine/drink.mjs')) missing.push(`commands/${f}: no engine reference`);
}
if (!existsSync(join(bundle, 'core', 'engine', 'drink.mjs'))) missing.push('core/engine/drink.mjs');
if (!existsSync(join(bundle, 'core', 'personas'))) missing.push('core/personas/');
if (missing.length) {
  console.error(`build: broken bundle, missing:\n - ${missing.join('\n - ')}`);
  process.exit(1);
}
console.log(`Install: /plugins install ${bundle}`);
