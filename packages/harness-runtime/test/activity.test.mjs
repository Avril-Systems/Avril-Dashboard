import test from 'node:test';
import assert from 'node:assert/strict';

import { createActivityReporter } from '../src/activity.ts';

test('CLI activity: indicadores no interactivos de contexto, inferencia, tools y total', () => {
  const chunks = [];
  const reporter = createActivityReporter({ write: (text) => chunks.push(text) });
  reporter.context({ estimatedPromptTokens: 1234, memoryItems: 2, messageCount: 5, toolCount: 1 });
  reporter.modelStart({ provider: 'nvidia', model: 'kimi' });
  reporter.modelEnd({ promptTokens: 100, completionTokens: 20, toolCalls: 0 });
  reporter.tool({ tool: 'echo', ok: true });
  reporter.persisted();
  reporter.done({ elapsedMs: 1500, steps: 2, inputTokens: 120, outputTokens: 30, costUsd: 0.0012 });
  const text = chunks.join('');
  assert.match(text, /contexto: 2 recuerdo\(s\)/);
  assert.match(text, /~1234 tok ensamblados/);
  assert.match(text, /esperando inferencia: nvidia\/kimi/);
  assert.match(text, /inferencia 0\.0s · 100 tok in \/ 20 tok out/);
  assert.match(text, /tool echo: ok/);
  assert.match(text, /resultado persistido/);
  assert.match(text, /total 1\.5s · 2 paso\(s\) · 120 tok in \/ 30 tok out · \$0\.0012/);
});
