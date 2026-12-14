import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveTurnAgentPolicy } from '../../../src/lib/harness/agentPolicy.ts';

const ORCHESTRATOR = {
  sessionOrchestratorKey: 'swarm-strategy',
  agents: [{ agentKey: 'swarm-strategy', name: 'Orquestador', role: 'orchestrator', meta: { orchestrator: true } }],
};

test('Política de agente: el orquestador obtiene el set base con Blueprint y Data', () => {
  const policy = resolveTurnAgentPolicy({ ...ORCHESTRATOR });
  assert.equal(policy.ok, true);
  assert.equal(policy.agentKey, 'swarm-strategy');
  assert.ok(policy.allowedTools.includes('get_company_blueprint'));
  assert.ok(policy.selectedTools.includes('get_company_blueprint'));
  assert.ok(policy.selectedTools.includes('data_query_records'));
});

test('Política de agente: un arnés no puede pedir tools de orquestador', () => {
  const policy = resolveTurnAgentPolicy({
    sessionOrchestratorKey: 'swarm-strategy',
    agents: [
      { agentKey: 'swarm-strategy', role: 'orchestrator', meta: { orchestrator: true } },
      { agentKey: 'prospecting', role: 'prospecting', meta: {} },
    ],
    requestedAgentKey: 'prospecting',
    requestedTools: ['delegate_to_agent'],
  });
  assert.equal(policy.ok, false);
  assert.equal(policy.code, 'TOOL_NOT_ALLOWED');
  assert.deepEqual(policy.missing, ['delegate_to_agent']);
});

test('Política de agente: agente fuera de la sesión o genérico sin tools', () => {
  const notFound = resolveTurnAgentPolicy({ ...ORCHESTRATOR, requestedAgentKey: 'other' });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.code, 'AGENT_NOT_FOUND');

  const generic = resolveTurnAgentPolicy({
    sessionOrchestratorKey: 'swarm-strategy',
    agents: [
      { agentKey: 'swarm-strategy', role: 'orchestrator', meta: { orchestrator: true } },
      { agentKey: 'generic-1', role: 'agent', meta: {} },
    ],
    requestedAgentKey: 'generic-1',
  });
  assert.equal(generic.ok, true);
  assert.deepEqual(generic.selectedTools, []);
  assert.deepEqual(generic.allowedTools, []);
});
