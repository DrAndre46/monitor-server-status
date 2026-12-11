// POST /api/server/start (T-50; 02-design.md §3.2, §6.5; R-44; D-108, D-112, D-115): avvia la partita.
// Tutto il flusso (protezioni, stato riletto, login, pagina iniziale, comando, attesa di 60 s) è in `handleCommand`.
// L'export `POST` fa rispondere 405 a Vercel per gli altri metodi.
import { handleCommand } from '../../server/command-handler';

export function POST(request: Request): Promise<Response> {
  return handleCommand(request, 'start');
}
