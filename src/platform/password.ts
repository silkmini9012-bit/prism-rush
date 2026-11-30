// Device-account password storage: PBKDF2-SHA256, 120,000 iterations, 16-byte random salt,
// 256-bit derived key. Only (salt, hash, iterations) are stored — never the password.
export const PBKDF2_ITERATIONS = 120_000;
export const SALT_BYTES = 16;

export interface PasswordRecord {
  algo: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // hex
  hash: string; // hex
}

const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string): Uint8Array => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error('Web Crypto unavailable (needs a secure context)');
  return c.subtle;
}

export async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return toHex(new Uint8Array(bits));
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<PasswordRecord> {
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  return { algo: 'PBKDF2-SHA256', iterations, salt: toHex(salt), hash: await derive(password, salt, iterations) };
}

/** Constant-time comparison of the derived key. */
export async function verifyPassword(password: string, rec: PasswordRecord): Promise<boolean> {
  const got = await derive(password, fromHex(rec.salt), rec.iterations);
  if (got.length !== rec.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return diff === 0;
}

export function randomId(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40; // uuid v4 shape so ids look like Supabase ones
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
