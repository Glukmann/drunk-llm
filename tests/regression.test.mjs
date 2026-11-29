import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const stages = JSON.parse(readFileSync(join(ROOT, 'core', 'stages.json'), 'utf8')).stages;
const byId = Object.fromEntries(stages.map((s) => [s.id, s]));

// The measured creative peak (EXPERIMENT.md, iter2): euphoria at 0.6‰.
// These boundaries and the euphoria sampling hint ARE the measurement —
// changing them requires a matrix rerun, see evals/README.md "Regression gate".
test('lock: the re-based stage table matches the measured effective ranges', () => {
  assert.equal(byId.euphoria.bac_min, 0.3);
  assert.equal(byId.euphoria.bac_max, 0.9);
  assert.equal(byId.excitement.bac_min, 0.9);
  assert.equal(byId.excitement.bac_max, 1.8);
  assert.equal(byId.confusion.bac_min, 1.8);
  assert.equal(byId.confusion.bac_max, 2.8);
});

test('lock: the euphoria sampling hint stays at the measured peak config', () => {
  assert.deepEqual(byId.euphoria.sampling_hint, { temperature: 0.9, top_p: 0.95, min_p: 0.03 });
});

test('gate: iter2 eval prompts regenerate byte-identically', () => {
  const runId = `gate-${process.pid}-${Date.now()}`;
  const outDir = join(ROOT, 'evals', 'out', runId);
  try {
    const gen = spawnSync(process.execPath, [
      join(ROOT, 'evals', 'run.mjs'), 'prompts',
      '--levels', '0,0.3,0.6,0.9,1.5',
      '--categories', 'creative,decisive',
      '--run', runId,
    ], { encoding: 'utf8' });
    assert.equal(gen.status, 0, gen.stderr);

    const generatedDir = join(outDir, 'prompts');
    const publishedDir = join(ROOT, 'evals', 'published', 'iter2', 'prompts');
    const generated = readdirSync(generatedDir).sort();
    const published = readdirSync(publishedDir).sort();
    assert.deepEqual(generated, published, 'same prompt file set as the published iter2 run');
    // Prompts embed the generating machine's absolute engine path in the
    // self-serve line; normalize it so the gate is machine-independent.
    const normalize = (text) => text.replaceAll(/node "[^"]*drink\.mjs"/g, 'node "<engine>"');
    for (const f of published) {
      assert.equal(
        normalize(readFileSync(join(generatedDir, f), 'utf8')),
        normalize(readFileSync(join(publishedDir, f), 'utf8')),
        `${f} drifted — stages/personas/block format changed; rerun the matrix (evals/README.md)`,
      );
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('gate: the measured peak still resolves to euphoria', async () => {
  const engine = await import(join(ROOT, 'core', 'engine', 'drink.mjs'));
  assert.equal(engine.resolveStage(0.6, stages, 1).id, 'euphoria');
  assert.equal(engine.resolveStage(0.9, stages, 1).id, 'excitement', 'the peak zone ends where excitement begins');
  assert.equal(engine.resolveStage(1.8, stages, 1).id, 'confusion');
});
