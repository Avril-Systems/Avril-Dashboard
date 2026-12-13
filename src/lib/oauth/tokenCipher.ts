/**
 * Cifrado de tokens OAuth y utilidades PKCE.
 *
 * Solo se ejecuta en procesos de servidor (Next route handlers y el worker).
 * Convex guarda el resultado (ciphertext + iv + tag) y nunca ve la clave.
 *
 * Algoritmo: AES-256-GCM con IV aleatorio de 12 bytes. La clave es
 * `OAUTH_TOKEN_ENCRYPTION_KEY`, 32 bytes en base64url (43 caracteres sin
 * padding), dedicada y distinta de `DASHBOARD_SESSION_SECRET`.
 */

import crypto from 'node:crypto';

export const OAUTH_KEY_ENV = 'OAUTH_TOKEN_ENCRYPTION_KEY';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class OAuthCryptoError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'OAuthCryptoError';
    this.code = code;
  }
}

export type SealedSecret = {
  ciphertext: string;
  iv: string;
  tag: string;
};

export function decodeKey(raw: string | undefined | null): Buffer {
  if (!raw || raw.trim() === '') {
    throw new OAuthCryptoError('missing_key', `Falta ${OAUTH_KEY_ENV}.`);
  }
  let key: Buffer;
  try {
    key = Buffer.from(raw.trim(), 'base64url');
  } catch {
    throw new OAuthCryptoError('invalid_key', `${OAUTH_KEY_ENV} no es base64url válido.`);
  }
  if (key.length !== KEY_BYTES) {
    throw new OAuthCryptoError(
      'invalid_key',
      `${OAUTH_KEY_ENV} debe tener 32 bytes (base64url de 43 caracteres); tiene ${key.length}.`,
    );
  }
  return key;
}

export function getEncryptionKey(): Buffer {
  return decodeKey(process.env[OAUTH_KEY_ENV]);
}

export function sealSecret(
  plaintext: string,
  key: Buffer = getEncryptionKey(),
  aad?: string,
): SealedSecret {
  if (typeof plaintext !== 'string' || plaintext === '') {
    throw new OAuthCryptoError('empty_secret', 'No se puede cifrar un secreto vacío.');
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString('base64url'),
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
  };
}

export function openSecret(
  payload: SealedSecret,
  key: Buffer = getEncryptionKey(),
  aad?: string,
): string {
  if (!payload || !payload.ciphertext || !payload.iv || !payload.tag) {
    throw new OAuthCryptoError('invalid_payload', 'Cipher incompleto.');
  }
  const iv = Buffer.from(payload.iv, 'base64url');
  const tag = Buffer.from(payload.tag, 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new OAuthCryptoError('invalid_payload', 'IV o tag con longitud inválida.');
  }
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new OAuthCryptoError('decrypt_failed', 'No se pudo descifrar: clave incorrecta o dato alterado.');
  }
}

/** State y verifier aleatorios (256 bits). */
export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
