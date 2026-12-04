/**
 * Render del Company Blueprint para el prompt de un agente (I03).
 *
 * Se apoya en el presupuesto de I02: el bloque va dentro del systemPrompt, así
 * que `estimateTokens(systemPrompt)` ya lo descuenta del historial. No hay una
 * segunda memoria ni una consulta por sección.
 */
import {
  BLUEPRINT_SECTIONS,
  STATUS_LABELS,
  computeBlueprintGaps,
  getSectionDef,
} from '../../../convex/lib/blueprint.ts';
import type { BlueprintSource, WorkspaceBlueprint } from '../../../convex/lib/blueprint.ts';
import { estimateTokens } from '../memory/context.ts';

function sourceLabel(source: BlueprintSource | undefined): string {
  if (!source) return '';
  const detail = source.url || source.activityId || source.tool || source.label;
  return detail ? ` · fuente: ${detail}` : '';
}

/**
 * Bloque compacto y priorizado. Devuelve null si no hay blueprint que mostrar
 * (el llamador decide si omite el bloque).
 */
export function buildCompanyBlueprintPromptBlock(
  blueprint: WorkspaceBlueprint | null | undefined,
  maxTokens: number,
  options: { canSave?: boolean } = {}
): string {
  const canSave = options.canSave !== false;
  const header =
    'Company Blueprint del workspace (memoria empresarial; prevalece sobre el historial):';
  const rules = [
    'Reglas: lo desconocido sigue desconocido y no se inventa. Lo confirmado no se contradice.',
    ...(canSave
      ? [
          'Puedes investigar con tus capacidades y guardar hallazgos con `save_company_blueprint` como researched/hypothesis (pendiente de revisión); nunca confirmado.',
          'Si no tienes una capacidad de lectura asignada, dilo y pide que asignen `web-fetch`; no inventes la investigación.',
        ]
      : [
          'No puedes modificar el Blueprint: úsalo como contexto y, si falta algo, dilo al operador.',
        ]),
  ];

  if (!blueprint) {
    return [
      header,
      '- Sin completar todavía. Pide la URL y los datos básicos, o investiga con tus capacidades.',
      '- Faltan las 8 secciones: identidad, sitio web, propuesta de valor, cliente ideal, productos/servicios, modelo de negocio, canales y recursos.',
      ...rules,
    ].join('\n');
  }

  const gaps = computeBlueprintGaps(blueprint.sections);
  const lines: string[] = [header];
  let used = estimateTokens(header);

  for (const def of BLUEPRINT_SECTIONS) {
    const section = blueprint.sections.find((entry) => entry.key === def.key);
    if (!section || section.status === 'unknown' || section.values.length === 0) continue;

    const line = `- ${def.label} [${STATUS_LABELS[section.status]}]${sourceLabel(section.sources[0])}: ${section.values.join(' · ')}`;
    const cost = estimateTokens(line);
    if (used + cost > maxTokens) {
      lines.push('- … (hay más secciones; se omiten por presupuesto)');
      break;
    }
    lines.push(line);
    used += cost;
  }

  const missing = gaps.missing.map((key) => getSectionDef(key).short);
  const pending = gaps.pendingReview.map((key) => getSectionDef(key).short);
  lines.push(`- Desconocido explícito: ${missing.length ? missing.join(', ') : '—'}.`);
  if (pending.length) lines.push(`- Pendiente de revisión del usuario: ${pending.join(', ')}.`);
  lines.push(...rules);

  return lines.join('\n');
}
