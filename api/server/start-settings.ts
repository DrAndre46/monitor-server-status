// GET /api/server/start-settings (T-50; 02-design.md §3.2, §6.5; R-44; D-115): le impostazioni con cui
// partirebbe la partita, lette dalla pagina GIANTS, per il dialogo di conferma di Avvia.
// L'export `GET` fa rispondere 405 a Vercel per gli altri metodi.
import { handleStartSettings } from '../../server/command-handler';

export function GET(request: Request): Promise<Response> {
  return handleStartSettings(request);
}
