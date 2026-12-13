/**
 * G5 — purga operativa de artefactos vencidos.
 *
 * Borra el binario de Convex Storage y marca la fila como `deleted`. No se
 * ejecuta automáticamente desde una lectura.
 *
 * Uso: node script/extensions-artifacts-purge.mjs [limit]
 */
import './ts-resolver.mjs';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile('.env.local');

const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const secret = process.env.CONVEX_SERVER_SECRET || '';
if (!url || !secret) {
  console.error('Falta CONVEX_URL / CONVEX_SERVER_SECRET');
  process.exit(2);
}
const limit = Number(process.argv[2] ?? 50);
const client = new ConvexHttpClient(url);
const result = await client.mutation(anyApi.extensionArtifacts.purgeExpiredExtensionArtifactsServer, {
  serverSecret: secret,
  limit: Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), 200)) : 50,
});
console.log(`artefactos purgados: ${result?.purged ?? 0}`);
