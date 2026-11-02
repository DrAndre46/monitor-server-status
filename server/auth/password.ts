// Hash e verifica della password con scrypt di node:crypto (D-19, 02-design.md §6.1).
// Nessun import locale: lo script hash-password.ts lo esegue Node direttamente, senza build.
// Formato di AUTH_PASSWORD_HASH: scrypt$N$r$p$salt$hash, con salt e hash in base64url.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export interface ScryptParams {
  /** Costo di CPU e memoria: potenza di 2. */
  N: number;
  /** Dimensione dei blocchi. */
  r: number;
  /** Parallelismo. */
  p: number;
}

// N=2^16, r=8, p=2 (64 MiB, circa 0,2 s): una delle combinazioni equivalenti consigliate da OWASP.
// I parametri sono scritti nell'hash, quindi si possono alzare in futuro senza rompere i vecchi hash.
export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { N: 65536, r: 8, p: 2 };

const SALT_BYTES = 16;
const KEY_BYTES = 64;
// Limiti accettati in lettura: un valore storto in env non deve poter esaurire la memoria della funzione
const MIN_N = 2 ** 14;
const MAX_N = 2 ** 20;
const MAX_R_OR_P = 16;
const MAX_MEMORY_BYTES = 256 * 1024 * 1024;
const MIN_SALT_BYTES = 16;
const MAX_KEY_BYTES = 128;

/** Problema nel formato di AUTH_PASSWORD_HASH: è un errore di configurazione, non una password errata. */
export class PasswordHashError extends Error {
  constructor(reason: string) {
    // Il valore dell'hash non entra mai nel messaggio (P-04)
    super(`AUTH_PASSWORD_HASH non valido: ${reason}. Rigenera l'hash con npm run hash-password.`);
    this.name = 'PasswordHashError';
  }
}

interface ParsedHash {
  params: ScryptParams;
  salt: Buffer;
  hash: Buffer;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function memoryNeeded({ N, r, p }: ScryptParams): number {
  return 128 * r * (N + p + 2);
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function assertParamsInRange(params: ScryptParams): void {
  const { N, r, p } = params;
  if (!isPowerOfTwo(N) || N < MIN_N || N > MAX_N)
    throw new PasswordHashError('parametro N fuori dai limiti');
  if (!Number.isInteger(r) || r < 1 || r > MAX_R_OR_P)
    throw new PasswordHashError('parametro r fuori dai limiti');
  if (!Number.isInteger(p) || p < 1 || p > MAX_R_OR_P)
    throw new PasswordHashError('parametro p fuori dai limiti');
  if (memoryNeeded(params) > MAX_MEMORY_BYTES)
    throw new PasswordHashError('parametri troppo costosi');
}

function decodeBase64url(text: string, minBytes: number, maxBytes: number): Buffer {
  if (!BASE64URL.test(text))
    throw new PasswordHashError('salt o hash non codificati correttamente');
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length < minBytes || bytes.length > maxBytes) {
    throw new PasswordHashError('salt o hash di lunghezza inattesa');
  }
  return bytes;
}

function parseInteger(text: string): number {
  if (!/^\d{1,9}$/.test(text)) throw new PasswordHashError('parametri non numerici');
  return Number(text);
}

/** Legge `scrypt$N$r$p$salt$hash`. Il `trim` perdona uno spazio o un a capo incollato con il valore. */
export function parsePasswordHash(stored: string): ParsedHash {
  const parts = stored.trim().split('$');
  const [scheme, n, r, p, salt, hash] = parts;
  if (parts.length !== 6 || scheme !== 'scrypt')
    throw new PasswordHashError('formato non riconosciuto');
  const params: ScryptParams = {
    N: parseInteger(n ?? ''),
    r: parseInteger(r ?? ''),
    p: parseInteger(p ?? ''),
  };
  assertParamsInRange(params);
  return {
    params,
    salt: decodeBase64url(salt ?? '', MIN_SALT_BYTES, MAX_KEY_BYTES),
    hash: decodeBase64url(hash ?? '', MIN_SALT_BYTES, MAX_KEY_BYTES),
  };
}

// Versione asincrona di scrypt: non blocca l'event loop mentre la funzione gestisce altre richieste
function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  params: ScryptParams,
): Promise<Buffer> {
  const options = { N: params.N, r: params.r, p: params.p, maxmem: memoryNeeded(params) * 2 };
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Crea l'hash da mettere in AUTH_PASSWORD_HASH. Il salt è casuale: la stessa password dà hash diversi. */
export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
): Promise<string> {
  if (password === '') throw new Error('La password non può essere vuota.');
  assertParamsInRange(params);
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, KEY_BYTES, params);
  const encoded = [salt, key].map((bytes) => bytes.toString('base64url'));
  return ['scrypt', params.N, params.r, params.p, ...encoded].join('$');
}

/**
 * Vero se la password corrisponde all'hash. Un hash illeggibile lancia `PasswordHashError`
 * invece di rispondere «password errata»: sarebbe un errore di configurazione nascosto (§4.4).
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const { params, salt, hash } = parsePasswordHash(stored);
  const candidate = await deriveKey(password, salt, hash.length, params);
  // timingSafeEqual: il tempo di confronto non dipende da quanti byte coincidono
  return timingSafeEqual(candidate, hash);
}
