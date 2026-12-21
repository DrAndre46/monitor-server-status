// GET /api/mods/installed e POST /api/mods/activate|deactivate|delete|upload-token|upload-forward (T-51, T-53;
// 02-design.md §3.2, §6.5; R-45, R-46; D-109, D-119, D-128): gestione delle mod dal sito e zip dal sito. Una sola
// funzione per tutte le rotte, perché Vercel Hobby ammette 12 funzioni per deploy e `api/` ne aveva già 11
// (D-127: Installa da ModHub, T-52, è stato tolto). `upload-forward` dura fino a 260 s: `maxDuration` 300 in
// `vercel.json`.
// `api/mods.ts` (le mod attive dal feed) resta a parte. Gli altri metodi ricevono 405 da Vercel.
import { handleModsRoute } from '../../server/mod-handler';

export function GET(request: Request): Promise<Response> {
  return handleModsRoute(request);
}

export function POST(request: Request): Promise<Response> {
  return handleModsRoute(request);
}
