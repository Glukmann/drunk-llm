import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx !== -1 ? resolve(process.argv[outIdx + 1]) : join(ROOT, 'dist');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const missing = [];

const ROOT_PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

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
  check(manifest.version === ROOT_PKG.version, 'kimi.plugin.json: version must match package.json');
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
  check(pkg.version === ROOT_PKG.version, 'openclaw package.json: version must match package.json');
  check((pkg.openclaw?.extensions ?? []).includes('./index.mjs'), 'package.json: openclaw.extensions must include ./index.mjs');
  const entry = readFileSync(join(bundle, 'index.mjs'), 'utf8');
  for (const needle of ['before_prompt_build', 'before_tool_call', "registerCommand", 'core']) {
    check(entry.includes(needle), `index.mjs: missing ${needle}`);
  }
  return bundle;
}

function buildClaudeCode() {
  const bundle = join(OUT, 'claude-code');
  mkdirSync(bundle, { recursive: true });
  cpSync(join(ROOT, 'adapters', 'claude-code'), bundle, { recursive: true });
  copyCore(bundle);

  const manifest = JSON.parse(readFileSync(join(bundle, '.claude-plugin', 'plugin.json'), 'utf8'));
  check(manifest.name === 'drink', '.claude-plugin/plugin.json: name must be drink');
  check(manifest.version === ROOT_PKG.version, 'claude plugin.json: version must match package.json');
  const hooks = JSON.parse(readFileSync(join(bundle, 'hooks', 'hooks.json'), 'utf8')).hooks ?? {};
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse']) {
    check(Array.isArray(hooks[event]) && hooks[event].length > 0, `hooks.json: missing ${event}`);
  }
  const serialized = JSON.stringify(hooks);
  for (const needle of ['hook inject', 'hook gate', 'hook session', 'core/engine/drink.mjs']) {
    check(serialized.includes(needle), `hooks.json: missing ${needle}`);
  }
  for (const f of readdirSync(join(bundle, 'commands'))) {
    if (!f.endsWith('.md')) continue;
    const text = readFileSync(join(bundle, 'commands', f), 'utf8');
    check(text.includes('core/engine/drink.mjs'), `claude commands/${f}: no engine reference`);
    check(text.includes('CLAUDE_PLUGIN_ROOT'), `claude commands/${f}: no CLAUDE_PLUGIN_ROOT`);
  }
  check(existsSync(join(bundle, 'system.md')), 'claude: system.md');
  check(existsSync(join(bundle, 'skills', 'drunk', 'SKILL.md')), 'claude: skills/drunk/SKILL.md');
  return bundle;
}

function buildOpencode() {
  const bundle = join(OUT, 'opencode');
  mkdirSync(bundle, { recursive: true });
  cpSync(join(ROOT, 'adapters', 'opencode'), bundle, { recursive: true });
  copyCore(bundle);
  // Some loaders only pick up index.{ts,js} in a plugin directory; keep a shim.
  writeFileSync(join(bundle, 'index.js'), "export { default } from './index.mjs';\n");

  const pkg = JSON.parse(readFileSync(join(bundle, 'package.json'), 'utf8'));
  check(pkg.type === 'module' && pkg.exports === './index.mjs', 'opencode package.json: exports ./index.mjs');
  check(pkg.version === ROOT_PKG.version, 'opencode package.json: version must match package.json');
  const entry = readFileSync(join(bundle, 'index.mjs'), 'utf8');
  for (const needle of ["ctx.session.hook('context'", "ctx.tool.hook('execute.before'", 'command', 'drunk-llm']) {
    check(entry.includes(needle), `opencode index.mjs: missing ${needle}`);
  }
  return bundle;
}

function buildGemini() {
  const bundle = join(OUT, 'gemini');
  mkdirSync(bundle, { recursive: true });
  cpSync(join(ROOT, 'adapters', 'gemini'), bundle, { recursive: true });
  copyCore(bundle);

  const manifest = JSON.parse(readFileSync(join(bundle, 'gemini-extension.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  check(manifest.name === 'drunk-llm', 'gemini-extension.json: name must be drunk-llm (matches the install dir)');
  check(manifest.version === pkg.version, 'gemini-extension.json: version must match package.json');
  check(manifest.contextFileName === 'GEMINI.md', 'gemini-extension.json: contextFileName must be GEMINI.md');
  const hooksFile = JSON.parse(readFileSync(join(bundle, 'hooks', 'hooks.json'), 'utf8'));
  check(typeof hooksFile.description === 'string' && hooksFile.description.length > 0, 'gemini hooks.json: description required at root');
  const events = hooksFile.hooks ?? {};
  check(Array.isArray(events.BeforeAgent) && events.BeforeAgent.length > 0, 'gemini hooks.json: missing BeforeAgent');
  check(Array.isArray(events.BeforeTool) && events.BeforeTool.length > 0, 'gemini hooks.json: missing BeforeTool');
  const serialized = JSON.stringify(events);
  for (const needle of ['hook inject-gemini', 'hook gate-gemini', '${extensionPath}/core/engine/drink.mjs', 'run_shell_command|write_file|replace']) {
    check(serialized.includes(needle), `gemini hooks.json: missing ${needle}`);
  }
  check(existsSync(join(bundle, 'GEMINI.md')), 'gemini: GEMINI.md');
  const commandsDir = join(bundle, 'commands', 'drink');
  const tomls = readdirSync(commandsDir).filter((f) => f.endsWith('.toml'));
  check(tomls.length === 7, `gemini: expected 7 drink commands, found ${tomls.length}`);
  for (const f of tomls) {
    const text = readFileSync(join(commandsDir, f), 'utf8');
    check(text.includes('description ='), `gemini commands/drink/${f}: no description`);
    check(text.includes('.gemini/extensions/drunk-llm/core/engine/drink.mjs'), `gemini commands/drink/${f}: no engine path`);
  }
  return bundle;
}

function buildCodex() {
  const bundle = join(OUT, 'codex');
  mkdirSync(bundle, { recursive: true });
  cpSync(join(ROOT, 'adapters', 'codex'), bundle, { recursive: true });
  cpSync(join(ROOT, 'core'), join(bundle, 'hooks', 'drunk-llm'), { recursive: true });

  const hooks = JSON.parse(readFileSync(join(bundle, 'hooks.json'), 'utf8'));
  check(!('hooks' in hooks), 'codex hooks.json: events live at the root, no "hooks" wrapper');
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse']) {
    check(Array.isArray(hooks[event]) && hooks[event].length > 0, `codex hooks.json: missing ${event}`);
  }
  const serialized = JSON.stringify(hooks);
  for (const needle of ['hook inject', 'hook gate-codex', 'hook session', '$HOME/.codex/hooks/drunk-llm/engine/drink.mjs']) {
    check(serialized.includes(needle), `codex hooks.json: missing ${needle}`);
  }
  check(existsSync(join(bundle, 'hooks', 'drunk-llm', 'engine', 'drink.mjs')), 'codex: engine in hooks/drunk-llm');
  check(existsSync(join(bundle, 'hooks', 'drunk-llm', 'system.md')), 'codex: system.md in hooks/drunk-llm');
  check(existsSync(join(bundle, 'hooks', 'drunk-llm', 'personas')), 'codex: personas in hooks/drunk-llm');
  for (const f of readdirSync(join(bundle, 'prompts'))) {
    if (!f.endsWith('.md')) continue;
    const text = readFileSync(join(bundle, 'prompts', f), 'utf8');
    check(text.includes('$HOME/.codex/hooks/drunk-llm/engine/drink.mjs'), `codex prompts/${f}: no engine path`);
  }
  return bundle;
}

const kimi = buildKimiCode();
const openclaw = buildOpenclaw();
const claude = buildClaudeCode();
const opencode = buildOpencode();
const codex = buildCodex();
const gemini = buildGemini();

if (missing.length) {
  console.error(`build: broken bundle, missing:\n - ${missing.join('\n - ')}`);
  process.exit(1);
}
console.log(`Kimi Code:   /plugins install ${kimi}`);
console.log(`OpenClaw:    openclaw plugins install --link ${openclaw} --force && openclaw plugins enable drunk-llm`);
console.log(`Claude Code: claude --plugin-dir ${claude}`);
console.log(`OpenCode:    add to opencode.json(c): { "plugins": ["${opencode}"] }`);
console.log(`Codex CLI:   cp -R ${codex}/hooks/drunk-llm ~/.codex/hooks/ && cp ${codex}/hooks.json ~/.codex/hooks.json`);
console.log(`Gemini CLI:  gemini extensions install ${gemini}`);
