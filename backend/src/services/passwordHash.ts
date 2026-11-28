import crypto from 'crypto';

const HASH_PREFIX = 'scrypt';
const SALT_BYTES = 16;
const KEY_LENGTH = 64;
const SCRYPT_OPTIONS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };

/**
 * Generates a salted scrypt hash formatted for CSV storage (`scrypt$<saltHex>$<hashHex>`).
 */
export function hashPassword(password: string): string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password cannot be empty.');
  }

  const saltHex = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derivedKey = crypto.scryptSync(password, saltHex, KEY_LENGTH, SCRYPT_OPTIONS);
  return `${HASH_PREFIX}$${saltHex}$${derivedKey.toString('hex')}`;
}

/**
 * Checks whether a stored string is a well-formed `scrypt$<saltHex>$<hashHex>` hash.
 */
export function isValidPasswordHash(storedHash: string): boolean {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.trim().split('$');
  if (parts.length !== 3) return false;

  const [prefix, saltHex, hashHex] = parts;
  if (prefix !== HASH_PREFIX) return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || saltHex.length < 16) return false;
  if (!/^[0-9a-f]+$/i.test(hashHex) || hashHex.length < 32 || hashHex.length % 2 !== 0) {
    return false;
  }
  return true;
}

/**
 * Verifies a plaintext password against a stored `scrypt$<saltHex>$<hashHex>` hash
 * using constant-time comparison.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || password.length === 0) return false;
  if (!isValidPasswordHash(storedHash)) return false;

  const [, saltHex, hashHex] = storedHash.trim().split('$');
  try {
    const expectedBuf = Buffer.from(hashHex, 'hex');
    const actualBuf = crypto.scryptSync(password, saltHex, expectedBuf.length, SCRYPT_OPTIONS);
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}
