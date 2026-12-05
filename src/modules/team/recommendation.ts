/**
 * Recomendación base de equipo por intención.
 *
 * Vive fuera de la tarjeta de Team para que la UI y el orquestador usen la
 * misma heurística y no den recomendaciones contradictorias. Es orientativa:
 * el orquestador puede ajustarla con contratos, capacidades y equipo activo.
 */
import type { HarnessType } from '../../../convex/lib/harnessActivities.ts';

export type HarnessRecommendation = { key: HarnessType; reason: string };

export function recommendHarnesses(intention: string): HarnessRecommendation[] {
  const text = String(intention ?? '').toLowerCase();
  if (/waitlist|registro|registros|lead|captaci[oó]n|interesad/.test(text)) {
    return [
      { key: 'marketing', reason: 'La intención es captar registros: mensaje, landing y campaña.' },
      { key: 'prospecting', reason: 'Necesitas encontrar y priorizar audiencias afines.' },
    ];
  }
  if (/cliente|venta|cuenta|b2b|empresa/.test(text)) {
    return [
      { key: 'b2b', reason: 'La intención apunta a cuentas y conversaciones comerciales.' },
      { key: 'marketing', reason: 'Marketing prepara el mensaje y la evidencia pública.' },
    ];
  }
  if (/soporte|ticket|incidencia|cliente existente/.test(text)) {
    return [
      { key: 'support', reason: 'La intención requiere triaje y respuesta a clientes.' },
      { key: 'b2b', reason: 'B2B puede cubrir la relación con cuentas.' },
    ];
  }
  return [
    { key: 'marketing', reason: 'Marketing suele ser el primer arnés para validar mensaje y audiencia.' },
    { key: 'prospecting', reason: 'Prospección ayuda a encontrar las primeras oportunidades.' },
  ];
}
