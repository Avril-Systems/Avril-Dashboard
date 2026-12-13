import { NextResponse } from 'next/server';
import { readActiveOrg, unauthorizedResponse } from '@/src/lib/orgSession';
import { oauthError, oauthRateLimited, sensitive } from '@/src/lib/oauth/http';
import { getIntegrationState, type IntegrationSource } from '@/src/lib/integrations/status';
import { getCapabilityAssignmentStatus } from '@/src/lib/integrations/capabilityAssignment';

export const dynamic = 'force-dynamic';

const SOURCES: IntegrationSource[] = ['digitalocean', 'google'];

/** Estado de una integración concreta (Chat, Office y Ajustes). */
export async function GET(req: Request) {
  const session = readActiveOrg(req);
  if (!session) {
    return unauthorizedResponse();
  }
  if (oauthRateLimited(req, 'integration-status', 120)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiadas consultas de estado.');
  }

  const url = new URL(req.url);
  const source = url.searchParams.get('source')?.trim() as IntegrationSource | undefined;
  const provider = url.searchParams.get('provider')?.trim().toLowerCase() ?? '';
  if (!source || !SOURCES.includes(source) || !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(provider)) {
    return oauthError(400, 'BAD_REQUEST', 'source y provider son obligatorios.');
  }

  try {
    const state = await getIntegrationState({
      source,
      provider,
      organizationId: session.organizationId,
      actorAddress: session.address,
      role: session.role,
    });
    const sessionId = url.searchParams.get('sessionId')?.trim() ?? '';
    const agentKey = url.searchParams.get('agentKey')?.trim() ?? '';
    const capability =
      sessionId && agentKey
        ? await getCapabilityAssignmentStatus({
            organizationId: session.organizationId,
            actorAddress: session.address,
            sessionId,
            agentKey,
            source: state.source,
            provider: state.provider,
            role: session.role,
          }).catch(() => null)
        : null;
    return sensitive(
      NextResponse.json({
        ok: true,
        ...state,
        ...(capability
          ? {
              assigned: capability.assigned,
              canEnable: capability.canEnable,
              canRequestEnable: capability.canRequestEnable,
              tools: capability.tools,
            }
          : {}),
      }),
    );
  } catch {
    return oauthError(502, 'INTEGRATION_STATUS_FAILED', 'No se pudo consultar la integración.');
  }
}
