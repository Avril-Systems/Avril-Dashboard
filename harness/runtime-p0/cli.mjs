#!/usr/bin/env node
/**
 * P0 — CLI de línea base.
 *
 *   node harness/runtime-p0/cli.mjs list
 *   node harness/runtime-p0/cli.mjs run   [--out dir] [--scenario id]
 *   node harness/runtime-p0/cli.mjs verify [--out dir]
 *
 * `run` escribe artefactos deterministas. `verify` re-ejecuta y compara hashes y
 * métricas contra `out/baseline.json`; cualquier diferencia es un fallo de
 * reproducibilidad (exit 1).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, getScenario } from './scenarios/index.mjs';
import { runAll, compareWithBaseline } from './lib/replay.mjs';
import { renderBaselineMarkdown } from './lib/report.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = path.join(HERE, 'out');
const PUBLISHED = path.join(HERE, 'baseline');

function parseArgs(argv) {
  const args = { command: argv[0] ?? 'help', out: DEFAULT_OUT, scenario: null };
  for (let index = 1; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--out') args.out = path.resolve(argv[index + 1]);
    else if (value === '--scenario') args.scenario = argv[index + 1];
    else if (value.startsWith('--out=')) args.out = path.resolve(value.slice(6));
    else if (value.startsWith('--scenario=')) args.scenario = value.slice(11);
  }
  return args;
}

function slimRun(run) {
  return {
    version: run.version,
    digest: run.digest,
    scenarios: run.scenarios.map((scenario) => ({
      scenarioId: scenario.scenarioId,
      title: scenario.title,
      knownProblem: scenario.knownProblem,
      evidence: scenario.evidence,
      digest: scenario.digest,
      runs: scenario.runs.map((variant) => ({
        variantId: variant.variantId,
        description: variant.description,
        reproduced: variant.reproduced,
        integrity: {
          ok: variant.integrity.ok,
          digests: variant.integrity.digests,
          auditRoots: variant.integrity.auditRoots,
          traceErrors: variant.integrity.traceErrors,
          auditErrors: variant.integrity.auditErrors,
          provenanceErrors: variant.integrity.provenanceErrors,
        },
        metrics: variant.metrics,
        checks: variant.checks,
      })),
    })),
  };
}

async function writeArtifacts(run, outDir) {
  await mkdir(outDir, { recursive: true });
  await mkdir(path.join(outDir, 'traces'), { recursive: true });
  await mkdir(path.join(outDir, 'provenance'), { recursive: true });
  await mkdir(path.join(outDir, 'audit'), { recursive: true });

  for (const scenario of run.scenarios) {
    for (const variant of scenario.runs) {
      const traceDir = path.join(outDir, 'traces', scenario.scenarioId, variant.variantId);
      const auditDir = path.join(outDir, 'audit', scenario.scenarioId, variant.variantId);
      await mkdir(traceDir, { recursive: true });
      await mkdir(auditDir, { recursive: true });

      for (const record of variant.turns) {
        const traceLines = record.trace.events.map((event) => JSON.stringify(event)).join('\n');
        const auditLines = record.audit.records.map((entry) => JSON.stringify(entry)).join('\n');
        await writeFile(path.join(traceDir, `${record.turnId}.jsonl`), `${traceLines}\n`, 'utf8');
        await writeFile(path.join(auditDir, `${record.turnId}.jsonl`), `${auditLines}\n`, 'utf8');
      }

      const units = variant.turns.flatMap((record) => record.provenance.units);
      const provenanceLines = units.map((unit) => JSON.stringify(unit)).join('\n');
      await writeFile(
        path.join(outDir, 'provenance', `${scenario.scenarioId}.${variant.variantId}.jsonl`),
        `${provenanceLines}\n`,
        'utf8',
      );
    }
  }

  // `out/` es desechable (ignorado por git). La línea base publicada vive en
  // `baseline/` y es la que se versiona y la que lee `verify`.
  const slim = `${JSON.stringify(slimRun(run), null, 2)}\n`;
  const markdown = renderBaselineMarkdown(run);
  await writeFile(path.join(outDir, 'baseline.json'), slim, 'utf8');
  await writeFile(path.join(outDir, 'baseline.md'), markdown, 'utf8');
  await mkdir(PUBLISHED, { recursive: true });
  await writeFile(path.join(PUBLISHED, 'baseline.json'), slim, 'utf8');
  await writeFile(path.join(PUBLISHED, 'baseline.md'), markdown, 'utf8');
}

function printSummary(run) {
  console.log(`P0 ${run.version} · digest ${run.digest}`);
  for (const scenario of run.scenarios) {
    for (const variant of scenario.runs) {
      const m = variant.metrics;
      const mark = variant.reproduced ? 'OK  ' : 'FAIL';
      console.log(
        `${mark} ${scenario.scenarioId}/${variant.variantId}`.padEnd(52) +
          `in=${String(m.cost.inputTokens).padStart(6)} ` +
          `calls=${String(m.cost.calls).padStart(2)} ` +
          `retrieval=${m.retrieval.availability ?? '—'} ` +
          `objectives=${m.objectives.completionRate ?? '—'}`,
      );
    }
  }
  const failed = run.scenarios.some((scenario) => scenario.runs.some((variant) => !variant.reproduced));
  return failed;
}

async function commandRun(args) {
  const scenarios = args.scenario ? [getScenario(args.scenario)] : SCENARIOS;
  const run = runAll(scenarios);
  await writeArtifacts(run, args.out);
  const failed = printSummary(run);
  console.log(
    `\nArtefactos en ${path.relative(process.cwd(), args.out)} · línea base publicada en ${path.relative(process.cwd(), PUBLISHED)}`,
  );
  if (failed) {
    console.error('Hay escenarios que no reproducen su línea base.');
    process.exitCode = 1;
  }
}

async function commandVerify(args) {
  const baselinePath = path.join(PUBLISHED, 'baseline.json');
  const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
  const run = runAll(SCENARIOS);
  const differences = compareWithBaseline(run, baseline);
  if (differences.length > 0) {
    console.error('Reproducibilidad rota:');
    for (const difference of differences) console.error(`  - ${difference}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Reproducible: ${run.scenarios.length} escenarios, digest ${run.digest}`);
}

function commandList() {
  for (const scenario of SCENARIOS) {
    const variants = scenario.variants?.map((variant) => variant.id).join(', ') ?? 'default';
    console.log(`${scenario.id}\n  ${scenario.title}\n  problema: ${scenario.knownProblem}\n  variantes: ${variants}\n`);
  }
}

function usage() {
  console.log(`Uso:
  node harness/runtime-p0/cli.mjs list
  node harness/runtime-p0/cli.mjs run    [--out dir] [--scenario id]
  node harness/runtime-p0/cli.mjs verify`);
}

const args = parseArgs(process.argv.slice(2));
try {
  switch (args.command) {
    case 'run':
      await commandRun(args);
      break;
    case 'verify':
      await commandVerify(args);
      break;
    case 'list':
      commandList();
      break;
    default:
      usage();
      if (args.command !== 'help') process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
}
