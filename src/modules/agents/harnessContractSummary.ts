/**
 * Formato determinista del contrato de arneses para el modelo/chat.
 *
 * Distingue arnés activo/inactivo y capacidades implementadas, conectables y
 * no desarrolladas. Es puro: se puede probar con la respuesta real del API de
 * contratos sin pasar por Convex ni por el modelo.
 */
export type HarnessContractLike = {
  harnessType?: string;
  label?: string;
  status?: string;
  active?: boolean;
  agentStatus?: string | null;
  summary?: { headline?: string };
  startable?: Array<{ activity?: string; status?: string; countsAsReal?: boolean }>;
  researchable?: Array<{ label?: string; key?: string }>;
  needsHuman?: Array<{ humanAction?: string; label?: string }>;
  missing?: Array<{ label?: string; key?: string }>;
  hypothesis?: Array<{ label?: string; key?: string }>;
  expansion?: Array<{ label?: string }>;
  capabilities?: Array<{ key?: string; label?: string; status?: string }>;
};

const labelList = (entries: Array<{ label?: string; key?: string }> | undefined, limit = 5): string =>
  (entries ?? [])
    .slice(0, limit)
    .map((entry) => entry.label ?? entry.key ?? '')
    .filter(Boolean)
    .join(', ');

export function formatHarnessContracts(data: { harnesses?: HarnessContractLike[] }): string {
  const harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
  if (!harnesses.length) return 'No hay contratos de arnés para evaluar.';

  return harnesses
    .map((harness) => {
      const startable = (harness.startable ?? []).map(
        (activity) =>
          `${activity.activity ?? '?'} (${activity.status ?? '?'}${activity.countsAsReal ? '' : ', sin datos reales'})`
      );
      const human = (harness.needsHuman ?? []).map((entry) => entry.humanAction ?? entry.label ?? '');
      const future = (harness.expansion ?? []).map((entry) => entry.label ?? '').filter(Boolean);
      const capabilities = Array.isArray(harness.capabilities) ? harness.capabilities : [];
      const capLabels = (status: string) =>
        capabilities
          .filter((entry) => entry.status === status)
          .slice(0, 8)
          .map((entry) => entry.label ?? entry.key ?? '')
          .filter(Boolean)
          .join(', ');
      const active = harness.active;

      return [
        `${harness.label ?? harness.harnessType ?? 'Arnés'} [${harness.status ?? '?'}]${
          active === false
            ? ' [SIN AGENTE ACTIVO — no asignable]'
            : active === true
              ? ''
              : ' [AGENTE NO VERIFICADO — usa list_agents]'
        } — ${harness.summary?.headline ?? ''}`,
        active === true
          ? '  Agente activo en la sesión.'
          : active === false
            ? '  No hay agente activo: no recomiendes asignarle trabajo; propone activarlo en Team.'
            : '  No se pudo verificar el agente en este turno; usa list_agents antes de recomendar o delegar.',
        `  Existentes / implementadas: ${capLabels('implemented') || 'ninguna'}.`,
        `  Desconectadas / conectables (requieren asignación o conexión): ${capLabels('connectable') || 'ninguna'}.`,
        `  No desarrolladas (declaradas, sin implementación): ${capLabels('not_connected') || 'ninguna'}.`,
        startable.length ? `  Puede empezar: ${startable.join('; ')}.` : '  No hay actividad startable.',
        (harness.researchable ?? []).length
          ? `  Investigable: ${labelList(harness.researchable)}.`
          : '',
        human.length ? `  Necesita humano: ${human.slice(0, 5).join('; ')}.` : '',
        (harness.missing ?? []).length ? `  Falta: ${labelList(harness.missing)}.` : '',
        (harness.hypothesis ?? []).length
          ? `  Hipótesis (no confirmado): ${labelList(harness.hypothesis)}.`
          : '',
        future.length ? `  Capacidades futuras: ${future.slice(0, 6).join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}
