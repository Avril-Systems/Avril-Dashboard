/**
 * ProvenancePort — registro de unidades de conocimiento.
 *
 * Guarda el grafo (unidades + derivaciones), no el contenido: el contenido vive
 * en su sistema de origen y se referencia por hash. La verificación es un acto
 * aparte; ver `KnowledgeUnit.epistemic.verification`.
 */
import type { KnowledgeUnit } from '../../../harness-contracts/src/provenance.ts';

export interface ProvenancePort {
  record(unit: KnowledgeUnit): Promise<void>;
  link(fromId: string, toId: string, relation: KnowledgeUnit['derivations'][number]['relation']): Promise<void>;
  get(id: string): Promise<KnowledgeUnit | null>;
  /** Vecindad acotada para explicar una decisión. */
  neighborhood(id: string, depth: number): Promise<KnowledgeUnit[]>;
}
