// POST /api/login (02-design.md §3.2, §6.1, §6.2; R-01).
// Handler con API web standard (D-48). L'export `POST` fa rispondere 405 a Vercel per gli altri metodi.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { LoginRequest } from '../shared/api-types';
import { apiHeaders, errorResponse, internalErrorResponse } from '../server/http';
import { loadConfig, type Config } from '../server/config';
import { sessionCookie } from '../server/auth/cookie';
import { LOGIN_FAILURE_DELAY_MS, clientKey, loginLimiter } from '../server/auth/login-limit';
import { verifyPassword } from '../server/auth/password';
import { createSessionToken } from '../server/auth/session';

// Un corpo enorme o un campo lunghissimo non è un login vero: si scarta prima di fare lo scrypt
const MAX_BODY_CHARS = 4096;
const MAX_FIELD_CHARS = 1000;

async function readCredentials(request: Request): Promise<LoginRequest | null> {
  let value: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return null;
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { username, password } = value as Record<string, unknown>;
  const valid = (field: unknown): field is string =>
    typeof field === 'string' && field !== '' && field.length <= MAX_FIELD_CHARS;
  return valid(username) && valid(password) ? { username, password } : null;
}

// Si confrontano i digest SHA-256, sempre lunghi uguali: timingSafeEqual rifiuta lunghezze diverse
function sameText(a: string, b: string): boolean {
  const digest = (text: string): Buffer => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

async function credentialsMatch(given: LoginRequest, config: Config): Promise<boolean> {
  // La password si verifica anche se l'utente è sbagliato: i tempi non rivelano quale campo è errato
  const passwordOk = await verifyPassword(given.password, config.authPasswordHash);
  const userOk = sameText(given.username, config.authUser);
  return userOk && passwordOk;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function handleLogin(request: Request, config: Config): Promise<Response> {
  const client = clientKey(request);
  const check = loginLimiter.check(client);
  if (!check.allowed) {
    return errorResponse('TOO_MANY_ATTEMPTS', { retryAfterSec: check.retryAfterSec });
  }
  // Il tentativo si conta subito come fallito, prima dello scrypt (circa 0,3 s): richieste in
  // parallelo vedrebbero tutte il contatore ancora vuoto e aggirerebbero il limite. Se riesce, `reset` lo toglie.
  loginLimiter.recordFailure(client);
  const credentials = await readCredentials(request);
  if (credentials === null || !(await credentialsMatch(credentials, config))) {
    await sleep(LOGIN_FAILURE_DELAY_MS);
    return errorResponse('INVALID_CREDENTIALS');
  }
  loginLimiter.reset(client);
  const token = createSessionToken(config.authUser, config.sessionSecret);
  const headers = apiHeaders({ 'Set-Cookie': sessionCookie(token) });
  return new Response(null, { status: 204, headers });
}

export async function POST(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    return await handleLogin(request, config);
  } catch (error) {
    return internalErrorResponse(error, config);
  }
}
