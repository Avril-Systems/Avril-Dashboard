/**
 * Composición del adaptador Convex con las funciones reales del Dashboard.
 *
 * No define tablas ni funciones Convex nuevas: solo conecta el puerto
 * StorePort del runtime con los wrappers existentes. Se validará contra un
 * entorno aislado; aquí queda tipado y listo para usar.
 */
import { createConvexStore } from '../../../packages/harness-runtime/src/adapters/convexStore.ts';
import {
  appendOrchestrationEvent,
  claimAgentToolProposal,
  claimHarnessTurn,
  createAgentToolProposal,
  getChatMemory,
  getHarnessTurnResult,
  getOrCreateAgentChat,
  listMessagesForSummary,
  listRecentMessages,
  recordAgentToolCall,
  recordInferenceUsage,
  releaseHarnessTurnClaim,
  saveHarnessTurnResult,
  sendAgentMessage,
  sendMessage,
} from '../convexServer.ts';
import { createAgentCheckpoint, getLatestAgentCheckpoint } from '../checkpointServer.ts';
import {
  recordAgentMissionUsage,
  releaseAgentMissionTurn,
  reserveAgentMissionTurn,
} from '../missionServer.ts';

export function getConvexHarnessStore() {
  return createConvexStore({
    getOrCreateAgentChat,
    getChatMemory,
    listRecentMessages,
    listMessagesBefore: listMessagesForSummary,
    sendMessage,
    sendAgentMessage,
    recordAgentToolCall,
    recordInferenceUsage,
    createAgentCheckpoint,
    getLatestAgentCheckpoint,
    getTurnResult: getHarnessTurnResult,
    saveTurnResult: saveHarnessTurnResult,
    claimTurn: claimHarnessTurn,
    releaseTurnClaim: releaseHarnessTurnClaim,
    createAgentToolProposal,
    claimAgentToolProposal,
    appendOrchestrationEvent,
    reserveAgentMissionTurn,
    releaseAgentMissionTurn,
    recordAgentMissionUsage,
  });
}
