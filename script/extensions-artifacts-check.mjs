/**
 * G5 — contrato puro de artefactos (tamaño, mime, nombre, retención y preview).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ARTIFACT_BYTES,
  artifactPreviewForMime,
  clampRetentionDays,
  isAllowedArtifactMime,
  isArtifactExpired,
  normalizeArtifactEntries,
  retentionUntil,
  sanitizeArtifactName,
} from '../convex/lib/extensionArtifacts.ts';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TEXT_BASE64 = Buffer.from('hola artefacto').toString('base64');

test('artefactos: normaliza base64, mime y nombre', () => {
  const normalized = normalizeArtifactEntries({
    artifact: { base64: TEXT_BASE64, mimeType: 'text/plain', name: 'nota.txt', retentionDays: 3 },
  });
  assert.equal(normalized.errors.length, 0);
  assert.equal(normalized.artifacts.length, 1);
  assert.equal(normalized.artifacts[0].mimeType, 'text/plain');
  assert.equal(normalized.artifacts[0].name, 'nota.txt');
  assert.equal(normalized.artifacts[0].retentionDays, 3);
  assert.equal(normalized.artifacts[0].bytes, 14);
});

test('artefactos: acepta data URI y arrays', () => {
  const normalized = normalizeArtifactEntries([
    { dataBase64: `data:image/png;base64,${PNG_BASE64}`, mime: 'image/png', name: 'pixel.png' },
  ]);
  assert.equal(normalized.artifacts.length, 1);
  assert.equal(normalized.artifacts[0].mimeType, 'image/png');
});

test('artefactos: rechaza mime no allowlisted, base64 inválido y exceso de tamaño', () => {
  assert.equal(normalizeArtifactEntries({ artifact: { base64: TEXT_BASE64, mimeType: 'application/zip' } }).artifacts.length, 0);
  assert.equal(normalizeArtifactEntries({ artifact: { base64: '***', mimeType: 'text/plain' } }).artifacts.length, 0);
  const oversized = 'A'.repeat(Math.ceil((MAX_ARTIFACT_BYTES + 1) * 4) / 3 + 4);
  const result = normalizeArtifactEntries({ artifact: { base64: oversized, mimeType: 'text/plain' } });
  assert.equal(result.artifacts.length, 0);
  assert.ok(result.errors.length > 0);
});

test('artefactos: nombre seguro y retención acotada', () => {
  assert.equal(sanitizeArtifactName('../../etc/passwd', 'image/png'), 'artifact.png');
  assert.equal(sanitizeArtifactName('reporte final.pdf', 'application/pdf'), 'reporte final.pdf');
  assert.equal(clampRetentionDays(0), 1);
  assert.equal(clampRetentionDays(10_000), 365);
  assert.equal(clampRetentionDays('7'), 7);
  assert.ok(retentionUntil(Date.now(), 1) > Date.now());
});

test('artefactos: expiración por retención/estado', () => {
  const now = 1_800_000_000_000;
  assert.equal(isArtifactExpired({ status: 'available', retentionUntil: now + 1 }, now), false);
  assert.equal(isArtifactExpired({ status: 'available', retentionUntil: now }, now), true);
  assert.equal(isArtifactExpired({ status: 'deleted', retentionUntil: now + 1 }, now), true);
});

test('artefactos: preview solo para texto y sin binarios', () => {
  assert.equal(artifactPreviewForMime('hola', 'text/plain'), 'hola');
  assert.equal(artifactPreviewForMime('{"a":1}', 'application/json'), '{"a":1}');
  assert.equal(artifactPreviewForMime('hola', 'image/png'), undefined);
  assert.equal(artifactPreviewForMime('x'.repeat(5_000), 'text/plain')?.length, 2_000);
});

test('artefactos: mime allowlist', () => {
  assert.equal(isAllowedArtifactMime('image/png'), true);
  assert.equal(isAllowedArtifactMime('video/mp4'), true);
  assert.equal(isAllowedArtifactMime('application/pdf'), true);
  assert.equal(isAllowedArtifactMime('application/zip'), false);
  assert.equal(isAllowedArtifactMime('text/html'), false);
});
