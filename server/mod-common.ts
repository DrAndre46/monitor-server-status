// Pezzi comuni delle rotte delle mod (T-51, T-53; R-45, R-46; D-119, D-128): gli errori del client GIANTS tradotti in
// errori dell'API, e la rilettura della pagina Mod. Li usano `mod-handler.ts` (azioni) e `mod-upload.ts` (zip).
// Il messaggio dei nostri errori ha solo testi fissi: indirizzo, utente, password e cookie non escono mai (P-04).
import type { ModsPage } from '../core/giants/parse-mods-page';
import type { Config } from './config';
import { errorResponse, internalErrorResponse, redact } from './http';
import { GiantsControlError } from './sources/giants-control';
import {
  GIANTS_MODS_TIMEOUT_MS,
  GiantsWebError,
  modsPage,
  type GiantsSession,
} from './sources/giants-web';

/** A che punto è l'operazione quando succede un errore: `read` = si legge soltanto; `before` = nulla è partito; `sent` = inviata. */
export type Stage = 'read' | 'before' | 'sent';

/** La pagina Mod adesso; `null` se non si riesce a leggerla, o non entro `timeoutMs` se chi chiama ha meno tempo. */
export async function readPage(
  config: Config,
  session: GiantsSession,
  timeoutMs: number = GIANTS_MODS_TIMEOUT_MS,
): Promise<ModsPage | null> {
  try {
    return await modsPage(config, session, { timeoutMs });
  } catch (error) {
    if (error instanceof GiantsWebError) return null;
    throw error;
  }
}

export function isGiantsError(error: unknown): error is GiantsWebError | GiantsControlError {
  return error instanceof GiantsWebError || error instanceof GiantsControlError;
}

/** «Testo: nessuna modifica fatta.»; in sola lettura non c'è nulla da modificare e resta «Testo.». */
function notDone(base: string, stage: Stage, retry = false): string {
  return `${base}${stage === 'read' ? '' : ': nessuna modifica fatta'}.${retry ? ' Riprova tra poco.' : ''}`;
}

/** Errore del client GIANTS → errore dell'API (§3.2, §6.5). */
export function giantsErrorResponse(
  error: GiantsWebError | GiantsControlError,
  config: Config,
  stage: Stage,
): Response {
  // Il messaggio ha solo testi fissi, senza indirizzo, utente, password né cookie; redact è una seconda protezione (P-04)
  console.error(redact(`Mod: ${error.message}`, config));
  switch (error.reason) {
    case 'LOGIN_FAILED':
      return errorResponse('GIANTS_LOGIN_FAILED');
    case 'TIMEOUT':
      // Dopo l'invio l'azione può essere partita prima dello scadere del tempo: lo si dice (P-09)
      return errorResponse('TIMEOUT', {
        message:
          stage === 'sent'
            ? "Il server non ha risposto in tempo: la modifica potrebbe essere stata eseguita lo stesso. Aggiorna l'elenco prima di riprovare."
            : notDone('Il server non ha risposto in tempo', stage, true),
      });
    // Una richiesta fuori dalla lista chiusa è un errore del sito, non di GIANTS: non parte mai (P-12)
    case 'FORBIDDEN_REQUEST':
      return internalErrorResponse(error, config);
    case 'UNEXPECTED_PAGE':
    case 'UNEXPECTED_FORM':
    case 'TOO_LARGE': {
      // Il motivo viene dal parser (testi fissi, numeri e al più un estratto ripulito): aiuta a capire cosa manca
      // senza i log di Vercel (D-123); `redact` è una seconda protezione per indirizzi e codici (P-04)
      const detail =
        error instanceof GiantsWebError && error.detail !== null
          ? ` (${redact(error.detail, config)})`
          : '';
      return errorResponse('COMMAND_FAILED', {
        message: notDone(`La pagina delle mod del server non ha il formato atteso${detail}`, stage),
      });
    }
    default:
      return errorResponse('COMMAND_FAILED', {
        message:
          stage === 'sent'
            ? "Il server ha risposto in modo inatteso: la modifica potrebbe non essere stata eseguita. Aggiorna l'elenco prima di riprovare."
            : notDone("Non sono riuscito a leggere l'elenco delle mod dal server", stage, true),
      });
  }
}
