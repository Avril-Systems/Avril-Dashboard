/**
 * Sincroniza las tools de un endpoint de DigitalOcean con el paquete mínimo
 * que necesita el orquestador. Crea una versión nueva (inmutable) solo si
 * falta alguna tool; nunca elimina las existentes.
 */
import {
  buildGatewayPolicy,
  createEndpointVersion,
  listEndpointVersions,
} from './digitalOceanControlPlane.ts';
import { parseEndpointId } from '../integrations/capabilities.ts';

export async function ensureEndpointTools(input: {
  endpointUrl: string;
  actorId: string;
  desiredTools: string[];
}): Promise<{ tools: string[]; changed: boolean; endpointId: string }> {
  const endpointId = parseEndpointId(input.endpointUrl);
  if (!endpointId) throw new Error('endpoint_id_unparseable');

  const versions = await listEndpointVersions(endpointId);
  const latest = [...versions].sort((a, b) => b.versionNumber - a.versionNumber)[0];
  const current = latest?.tools ?? [];
  const currentSet = new Set(current);
  const missing = Array.from(new Set(input.desiredTools)).filter((tool) => tool && !currentSet.has(tool));
  if (!missing.length) return { tools: current, changed: false, endpointId };

  const union = [...current, ...missing];
  await createEndpointVersion(endpointId, {
    actorId: input.actorId,
    tools: union,
    preloadTools: union,
    policy: buildGatewayPolicy(union),
  });
  return { tools: union, changed: true, endpointId };
}
