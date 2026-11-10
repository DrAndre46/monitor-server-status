// GET /api/session (02-design.md §3.2; R-02): dice chi è dentro e fino a quando, o 401.
// Il frontend lo usa per capire se mostrare il login (guard, T-07).
import type { SessionResponse } from '../shared/api-types';
import { loadConfig, type Config } from '../server/config';
import { internalErrorResponse, jsonResponse } from '../server/http';
import { requireSession } from '../server/auth/require-session';

export function GET(request: Request): Response {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const check = requireSession(request, config);
    if (!check.ok) return check.response;
    const body: SessionResponse = {
      user: check.session.u,
      expiresAt: new Date(check.session.exp).toISOString(),
    };
    return jsonResponse(body);
  } catch (error) {
    return internalErrorResponse(error, config);
  }
}
