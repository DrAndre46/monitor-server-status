// POST /api/logout (02-design.md §3.2, §6.1; R-03).
// Non richiede una sessione valida e non legge l'env: deve funzionare anche con il cookie scaduto.
// Non c'è revoca lato server: il cookie si cancella nel browser (per invalidarle tutte, SESSION_SECRET).
import { clearedSessionCookie } from '../server/auth/cookie';
import { apiHeaders } from '../server/http';

export function POST(): Response {
  const headers = apiHeaders({ 'Set-Cookie': clearedSessionCookie() });
  return new Response(null, { status: 204, headers });
}
