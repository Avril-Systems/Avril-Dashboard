/**
 * G1/G2 — transporte `stdio` allowlisted y credenciales `api_key`.
 *
 * Cubre, sin red ni deployment:
 * - política de registro y ejecución para `transport=stdio`;
 * - resolución de credenciales restringida por proveedor y organización;
 * - cliente MCP stdio (initialize, tools/list, tools/call, timeout);
 * - ejecución vía el adaptador real del worker, incluida la guardia anti-mock
 *   y el bloqueo cuando falta la credencial.
 */

import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

// `convex/` usa imports sin extensión; el resolver de pruebas los traduce.
const { decideExtensionInvocation, validateExtensionDefinition } = await import(
  '../convex/lib/extensionPolicy.ts'
);
const {
  buildCredentialHeaders,
  credentialEnvName,
  organizationCredentialRef,
  resolveExtensionCredential,
} = await import('../convex/lib/extensionCredentials.ts');
const { callStdioMcpTool } = await import('../src/lib/mcpStdioClient.ts');
const { ACTIVITY_ADAPTERS } = await import('./harness-activity-adapters.mjs');

// Los servidores de prueba solo se habilitan con esta bandera explícita.
process.env.EXTENSION_ENABLE_TEST_SERVERS = '1';

const ORG = 'org_test_g1_g2';

function stdioExtension(overrides = {}) {
  return {
    key: 'fixture-echo',
    name: 'Fixture Echo',
    type: 'mcp',
    transport: 'stdio',
    stdioServerId: 'fixture-echo',
    authMode: 'none',
    tools: [{ name: 'echo', permission: 'read', requiresHumanApproval: false }],
    ...overrides,
  };
}

function adapterContext(plan) {
  return {
    serverSecret: 'test-secret',
    tenantId: 'tenant-test',
    anyApi: { extensions: { resolveExtensionInvocationServer: 'resolve' } },
    log: () => {},
    convex: {
      query: async () => plan,
      mutation: async () => ({}),
    },
  };
}

function stdioPlan(overrides = {}) {
  return {
    allowed: true,
    code: 'allowed_read',
    kind: 'mcp',
    extensionKey: 'fixture-echo',
    extensionName: 'Fixture Echo',
    endpointUrl: null,
    transport: 'stdio',
    stdioServerId: 'fixture-echo',
    authMode: 'none',
    authProvider: null,
    authActorId: null,
    authHeaderName: null,
    credentialRef: null,
    toolId: 'echo',
    permission: 'read',
    ...overrides,
  };
}

async function withEnv(name, value, fn) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

// ─── Política ────────────────────────────────────────────────────────────────

test('política: stdio exige servidor allowlisted y rechaza endpoint', () => {
  assert.equal(validateExtensionDefinition(stdioExtension()).ok, true);

  const noServer = validateExtensionDefinition({ ...stdioExtension(), stdioServerId: undefined });
  assert.equal(noServer.ok, false);
  assert.ok(noServer.errors.some((error) => error.startsWith('stdioServerId')));

  const unknown = validateExtensionDefinition({ ...stdioExtension(), stdioServerId: 'no-existe' });
  assert.equal(unknown.ok, false);

  const withEndpoint = validateExtensionDefinition({
    ...stdioExtension(),
    endpointUrl: 'https://api.you.com/mcp/free',
  });
  assert.equal(withEndpoint.ok, false);
  assert.ok(withEndpoint.errors.some((error) => error.startsWith('endpointUrl')));

  const oauth = validateExtensionDefinition({ ...stdioExtension(), authMode: 'oauth', authProvider: 'google' });
  assert.equal(oauth.ok, false);

  const apiKey = validateExtensionDefinition({
    ...stdioExtension(),
    authMode: 'api_key',
    authProvider: 'venice',
  });
  assert.equal(apiKey.ok, false, 'el proveedor debe coincidir con el servidor stdio');
});

test('política: los servidores de prueba requieren bandera explícita', () => {
  const previous = process.env.EXTENSION_ENABLE_TEST_SERVERS;
  delete process.env.EXTENSION_ENABLE_TEST_SERVERS;
  try {
    const result = validateExtensionDefinition(stdioExtension());
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('no autorizado')));
  } finally {
    process.env.EXTENSION_ENABLE_TEST_SERVERS = previous ?? '1';
  }
});

test('política: inputSchema acotado y objeto', () => {
  const asArray = validateExtensionDefinition({
    ...stdioExtension(),
    tools: [
      {
        name: 'echo',
        permission: 'read',
        requiresHumanApproval: false,
        inputSchema: ['no', 'es', 'objeto'],
      },
    ],
  });
  assert.equal(asArray.ok, false);

  const tooBig = validateExtensionDefinition({
    ...stdioExtension(),
    tools: [
      {
        name: 'echo',
        permission: 'read',
        requiresHumanApproval: false,
        inputSchema: { description: 'x'.repeat(20_001) },
      },
    ],
  });
  assert.equal(tooBig.ok, false);
});

test('decisión: stdio se autoriza sin endpoint y rechaza servidor desconocido', () => {
  const context = {
    organizationId: ORG,
    sessionId: 'session-1',
    agentKey: 'marketing',
    sessionBelongsToOrganization: true,
    agentExistsInSession: true,
  };
  const assignment = {
    organizationId: ORG,
    sessionId: 'session-1',
    agentKey: 'marketing',
    enabled: true,
    allowedTools: ['echo'],
  };
  const extension = {
    ...stdioExtension(),
    organizationId: ORG,
    enabled: true,
  };

  const allowed = decideExtensionInvocation({ context, extension, assignment, toolId: 'echo' });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.code, 'allowed_read');

  const denied = decideExtensionInvocation({
    context,
    extension: { ...extension, stdioServerId: 'no-existe' },
    assignment,
    toolId: 'echo',
  });
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, 'stdio_server_not_allowed');
});

// ─── Credenciales ────────────────────────────────────────────────────────────

test('credenciales: solo el namespace del proveedor y la organización propia', () => {
  assert.equal(credentialEnvName({ provider: 'venice', credentialRef: 'PATH', organizationId: ORG }), null);
  assert.equal(
    credentialEnvName({ provider: 'venice', credentialRef: 'VENICE_INFERENCE_KEY', organizationId: ORG }),
    null,
  );
  assert.equal(
    credentialEnvName({ provider: 'desconocido', credentialRef: 'VENICE_API_KEY', organizationId: ORG }),
    null,
  );
  assert.equal(
    credentialEnvName({ provider: 'venice', credentialRef: 'VENICE_API_KEY', organizationId: ORG }),
    'VENICE_API_KEY',
  );

  const orgRef = organizationCredentialRef('venice', ORG);
  assert.ok(orgRef?.startsWith('VENICE_API_KEY__ORG_'));
  assert.equal(credentialEnvName({ provider: 'venice', credentialRef: orgRef, organizationId: ORG }), orgRef);
  assert.equal(credentialEnvName({ provider: 'venice', credentialRef: orgRef, organizationId: 'otra_org' }), null);
});

test('credenciales: resolución por proveedor/organización y bloqueo si falta', async () => {
  const orgRef = organizationCredentialRef('venice', ORG);

  await withEnv('VENICE_API_KEY', undefined, () => {
    assert.throws(
      () =>
        resolveExtensionCredential({
          organizationId: ORG,
          provider: 'venice',
          credentialRef: 'VENICE_API_KEY',
        }),
      (error) => error?.code === 'credential_unavailable',
    );
  });

  await withEnv('VENICE_API_KEY', '  test-key  ', () => {
    const credential = resolveExtensionCredential({
      organizationId: ORG,
      provider: 'venice',
      credentialRef: 'VENICE_API_KEY',
    });
    assert.equal(credential.value, 'test-key');
    assert.equal(credential.source, 'avril-managed');
    assert.equal(credential.envName, 'VENICE_API_KEY');
  });

  await withEnv(orgRef, 'org-key', () => {
    const credential = resolveExtensionCredential({
      organizationId: ORG,
      provider: 'venice',
      credentialRef: orgRef,
    });
    assert.equal(credential.value, 'org-key');
    assert.equal(credential.source, 'organization');

    assert.throws(
      () =>
        resolveExtensionCredential({
          organizationId: 'otra_org',
          provider: 'venice',
          credentialRef: orgRef,
        }),
      (error) => error?.code === 'credential_ref_not_allowed',
    );
  });
});

test('credenciales: cabeceras sin filtrar el valor en errores', () => {
  assert.deepEqual(
    buildCredentialHeaders({ provider: 'venice', value: 'abc123' }),
    { Authorization: 'Bearer abc123' },
  );
  assert.deepEqual(
    buildCredentialHeaders({ provider: 'venice', value: 'abc123', headerName: 'X-Api-Key' }),
    { 'X-Api-Key': 'abc123' },
  );
});

// ─── Cliente stdio ───────────────────────────────────────────────────────────

test('cliente stdio: initialize + tools/list + tools/call', async () => {
  const result = await callStdioMcpTool({
    server: { script: 'script/fixtures/echo-mcp-server.mjs' },
    toolId: 'echo',
    args: { message: 'hola' },
  });
  assert.equal(typeof result.text, 'string');
  assert.match(result.text, /hola/);
  const parsed = JSON.parse(result.text);
  assert.equal(parsed.ok, true);
});

test('cliente stdio: timeout mata el proceso y reporta timeout', async () => {
  await assert.rejects(
    callStdioMcpTool({
      server: { script: 'script/fixtures/echo-mcp-server.mjs', callTimeoutMs: 1_000 },
      toolId: 'slow',
      args: {},
    }),
    (error) => error?.code === 'timeout',
  );
});

test('cliente stdio: tool inexistente se reporta como tool_error', async () => {
  await assert.rejects(
    callStdioMcpTool({
      server: { script: 'script/fixtures/echo-mcp-server.mjs' },
      toolId: 'no-existe',
      args: {},
    }),
    (error) => error?.code === 'tool_error',
  );
});

// ─── Adaptador del worker ────────────────────────────────────────────────────

test('adaptador: ejecuta stdio y proyecta el resultado real', async () => {
  const result = await ACTIVITY_ADAPTERS.extension_invoke(
    {
      extensionId: 'ext-1',
      toolId: 'echo',
      sessionId: 'session-1',
      agentKey: 'marketing',
      organizationId: ORG,
      args: { message: 'desde-avril' },
    },
    adapterContext(stdioPlan()),
  );
  assert.match(result.text, /desde-avril/);
  assert.equal(result.summary.toolId, 'echo');
  assert.equal(result.summary.sourceTruncated, false);
});

test('adaptador: sin credencial la actividad queda bloqueada, nunca mock', async () => {
  await withEnv('VENICE_API_KEY', undefined, async () => {
    await assert.rejects(
      ACTIVITY_ADAPTERS.extension_invoke(
        {
          extensionId: 'ext-1',
          toolId: 'echo',
          sessionId: 'session-1',
          agentKey: 'marketing',
          organizationId: ORG,
          args: { message: 'sin clave' },
        },
        adapterContext(
          stdioPlan({
            authMode: 'api_key',
            authProvider: 'venice',
            credentialRef: 'VENICE_API_KEY',
            permission: 'read',
          }),
        ),
      ),
      (error) => error?.name === 'AdapterBlockedError' && /auth_required/.test(error.message),
    );
  });
});

test('adaptador: un [MOCK] se rechaza salvo en pruebas explícitas', async () => {
  const input = {
    extensionId: 'ext-1',
    toolId: 'mock',
    sessionId: 'session-1',
    agentKey: 'marketing',
    organizationId: ORG,
    args: {},
  };

  await withEnv('EXTENSION_ALLOW_MOCK', undefined, async () => {
    await assert.rejects(
      ACTIVITY_ADAPTERS.extension_invoke(input, adapterContext(stdioPlan({ toolId: 'mock' }))),
      (error) => /mock_result_rejected/.test(String(error?.message ?? '')),
    );
  });

  await withEnv('EXTENSION_ALLOW_MOCK', '1', async () => {
    const result = await ACTIVITY_ADAPTERS.extension_invoke(
      input,
      adapterContext(stdioPlan({ toolId: 'mock' })),
    );
    assert.match(result.text, /\[MOCK\]/);
  });
});
