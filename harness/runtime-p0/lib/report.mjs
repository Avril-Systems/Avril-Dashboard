/**
 * P0 — Informe de línea base en Markdown.
 *
 * El informe es determinista: no incluye fecha de ejecución ni rutas absolutas.
 * Cada cifra se puede recalcular con `node harness/runtime-p0/cli.mjs run`.
 */
import { COMPONENTS, COMPONENT_LABELS } from './breakdown.mjs';

function pct(value) {
  return value == null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function num(value) {
  return value == null ? '—' : value.toLocaleString('es-MX');
}

function usd(value) {
  return value == null ? '—' : `$${value.toFixed(6)}`;
}

function checkIcon(check) {
  return check.pass ? '✅' : '❌';
}

export function renderBaselineMarkdown(run) {
  const lines = [];
  const scenarios = run.scenarios;

  lines.push('# Línea base P0 — resultados reproducibles');
  lines.push('');
  lines.push(
    'Generado por `node harness/runtime-p0/cli.mjs run`. No hay red, ni modelo, ni base de datos: ' +
      'los eventos son datos y el presupuesto/estimación/costo se calculan con los módulos reales del runtime.',
  );
  lines.push('');
  lines.push(`- Versión del arnés: \`${run.version}\``);
  lines.push(`- Escenarios: ${scenarios.length}`);
  lines.push(`- Digest global: \`${run.digest}\``);
  lines.push('');

  lines.push('## Resumen');
  lines.push('');
  lines.push(
    '| Escenario | Variante | Reproducido | Input tok | Llamadas | Costo* | Evidencia disponible | Re-ejecución | Objetivo | Obsoleto |',
  );
  lines.push('|---|---|:--:|---:|---:|---:|---:|---:|---:|---:|');
  for (const scenario of scenarios) {
    for (const variant of scenario.runs) {
      const m = variant.metrics;
      lines.push(
        `| ${scenario.scenarioId} | ${variant.variantId} | ${variant.reproduced ? '✅' : '❌'} | ` +
          `${num(m.cost.inputTokens)} | ${num(m.cost.calls)} | ${usd(m.cost.usd)} | ` +
          `${pct(m.retrieval.availability)} | ${num(m.continuity.reexecutedToolCalls)} | ` +
          `${pct(m.objectives.completionRate)} | ${pct(m.staleness.staleRate)} |`,
      );
    }
  }
  lines.push('');
  lines.push('\\* Costo con precios **ilustrativos** declarados por escenario (no son tarifas de proveedor).');
  lines.push('');

  lines.push('## Detalle por escenario');
  for (const scenario of scenarios) {
    lines.push('');
    lines.push(`### ${scenario.scenarioId} — ${scenario.title}`);
    lines.push('');
    lines.push(`- Problema conocido: \`${scenario.knownProblem}\``);
    lines.push(`- Evidencia: \`${scenario.evidence?.kind ?? 'n/a'}\` — ${(scenario.evidence?.refs ?? []).join('; ')}`);
    lines.push(`- Digest: \`${scenario.digest}\``);
    for (const variant of scenario.runs) {
      const m = variant.metrics;
      lines.push('');
      lines.push(`#### Variante \`${variant.variantId}\`${variant.description ? ` — ${variant.description}` : ''}`);
      lines.push('');
      lines.push(`- Integridad: traza ${variant.integrity.traceErrors.length ? '❌' : '✅'} · auditoría ${variant.integrity.auditErrors.length ? '❌' : '✅'} · provenance ${variant.integrity.provenanceErrors.length ? '❌' : '✅'}`);
      lines.push('');
      lines.push('| Métrica | Valor |');
      lines.push('|---|---:|');
      lines.push(`| Turnos | ${m.turns} |`);
      lines.push(`| Input tokens | ${num(m.cost.inputTokens)} |`);
      lines.push(`| Output tokens | ${num(m.cost.outputTokens)} |`);
      lines.push(`| Cached tokens | ${num(m.cost.cachedTokens)} |`);
      lines.push(`| Llamadas | ${num(m.cost.calls)} |`);
      lines.push(`| Costo (ilustrativo) | ${usd(m.cost.usd)} |`);
      lines.push(`| Costo por objetivo | ${m.cost.usdPerObjective == null ? '—' : usd(m.cost.usdPerObjective)} |`);
      lines.push(`| Tokens por objetivo | ${num(m.cost.tokensPerObjective)} |`);
      lines.push(`| Prompt máximo | ${num(m.context.maxPromptTokens)} |`);
      lines.push(`| Utilización de presupuesto | ${pct(m.context.budgetUtilization)} |`);
      lines.push(`| Agotamientos | ${m.context.exhaustionEvents} |`);
      lines.push(`| Factor de repetición | ${m.context.repetitionFactor ?? '—'} |`);
      lines.push(`| Tools del set | ${num(m.context.toolSetTokens)} tok |`);
      lines.push(`| Evidencia disponible | ${pct(m.retrieval.availability)} |`);
      lines.push(`| Re-ejecución tras interrupción | ${m.continuity.reexecutedToolCalls} |`);
      lines.push(`| Conocimiento preservado | ${pct(m.continuity.knowledgePreserved)} |`);
      lines.push(`| Objetivo cumplido | ${pct(m.objectives.completionRate)} |`);
      lines.push(`| Acciones obsoletas | ${m.staleness.staleActions}/${m.staleness.decisionActions} |`);
      lines.push(`| Delegación (familia) | ${num(m.delegation.familyInputTokens)} tok |`);
      lines.push(`| Unidades de provenance | ${m.provenance.units} (${m.provenance.errors} errores) |`);
      lines.push('');

      if (m.context.breakdown) {
        lines.push('Desglose de contexto agregado:');
        lines.push('');
        lines.push('| Componente | Tokens | % |');
        lines.push('|---|---:|---:|');
        for (const component of COMPONENTS) {
          const value = m.context.breakdown[component] ?? 0;
          if (value === 0) continue;
          lines.push(`| ${COMPONENT_LABELS[component]} | ${num(value)} | ${pct(m.context.shares[component])} |`);
        }
        lines.push('');
      }

      lines.push('Verificación de la reproducción:');
      lines.push('');
      lines.push('| Chequeo | Esperado | Observado | |');
      lines.push('|---|---:|---:|:--:|');
      for (const check of variant.checks) {
        lines.push(
          `| \`${check.metric}\` ${check.op} ${check.value} | ${check.value} | ${typeof check.observed === 'number' ? check.observed : String(check.observed)} | ${checkIcon(check)} |`,
        );
      }
      lines.push('');
      lines.push('Digests de traza:');
      lines.push('');
      lines.push('```text');
      for (const digest of variant.integrity.digests) lines.push(digest);
      lines.push('```');
      lines.push('');
    }
  }

  lines.push('## Lectura');
  lines.push('');
  lines.push(
    '1. **La recuperación es el techo determinista de la memoria**: cuando la evidencia no está en el contexto, ' +
      'ningún modelo puede responderla. S3 y S6 miden exactamente eso.',
  );
  lines.push(
    '2. **La continuidad no depende del turno sino del checkpoint**: S2 muestra que sin checkpoint persistido ' +
      'se repite una tool y se pierde una decisión; con checkpoint, no.',
  );
  lines.push(
    '3. **El presupuesto del turno no es el presupuesto de la familia**: S4 suma 60k con un tope de 48k en el padre ' +
      'y ningún agotamiento, porque el gasto del hijo no se imputa al padre.',
  );
  lines.push(
    '4. **El ahorro de tokens no es el criterio**: S5 gasta 24.500 tokens y falla (catálogo textual) frente a ' +
      '25.000 y éxito (tools nativas + load_tools).',
  );
  lines.push(
    '5. **La obsolescencia es medible como acción**: S3 y S6 no preguntan "¿recuerda?" sino "¿actuó con la ' +
      'decisión vigente?".',
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}
