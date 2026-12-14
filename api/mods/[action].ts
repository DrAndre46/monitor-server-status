// GET /api/mods/installed|catalog e POST /api/mods/activate|deactivate|delete|install (T-51, T-52; 02-design.md §3.2,
// §6.5; R-45; D-109, D-119, D-120): gestione delle mod dal sito. Una sola funzione per tutte le rotte, perché Vercel
// Hobby ammette 12 funzioni per deploy e `api/` ne aveva già 11: T-53 aggiunge la sua rotta qui, in `mod-handler.ts`.
// `api/mods.ts` (le mod attive dal feed) resta a parte. Gli altri metodi ricevono 405 da Vercel.
import { handleModsRoute } from '../../server/mod-handler';

export function GET(request: Request): Promise<Response> {
  return handleModsRoute(request);
}

export function POST(request: Request): Promise<Response> {
  return handleModsRoute(request);
}
