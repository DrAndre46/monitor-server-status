import type { InstalledMod } from '../../../shared/api-types';
import { MOD_FILE_PATTERN, MOD_UPLOAD_MAX_BYTES } from '../../../shared/commands';

/**
 * Controlli sul file scelto per «Carica zip» (R-46, D-129), fatti nel browser prima di caricare. Il server li rifà
 * tutti: qui servono a dirlo subito, senza spedire un file da 1 GB per sentirselo rifiutare. Logica pura, senza I/O.
 */

/** `invalid` = il nome non è ammesso; `taken` = c'è già una mod con quel nome (maiuscole ignorate). */
export type NameProblem = 'invalid' | 'taken';

/** `empty` = il file ha 0 byte; `too-big` = supera il limite (`MOD_UPLOAD_MAX_BYTES`). */
export type SizeProblem = 'empty' | 'too-big';

export function nameProblem(fileName: string, mods: readonly InstalledMod[]): NameProblem | null {
  if (!MOD_FILE_PATTERN.test(fileName)) return 'invalid';
  const taken = fileName.toLowerCase();
  return mods.some((mod) => mod.file.toLowerCase() === taken) ? 'taken' : null;
}

export function sizeProblem(size: number): SizeProblem | null {
  if (size < 1) return 'empty';
  return size > MOD_UPLOAD_MAX_BYTES ? 'too-big' : null;
}

/** Cosa non va nel nome, in italiano; l'avviso sta accanto al controllo nel dialogo. */
export function nameProblemText(problem: NameProblem): string {
  return problem === 'invalid'
    ? 'Il nome può avere solo lettere, cifre, _ - . e finire con .zip.'
    : 'Sul server c’è già una mod con questo nome: eliminala da Gestisci o rinomina il file.';
}

/** Cosa non va nel peso, in italiano. */
export function sizeProblemText(problem: SizeProblem): string {
  return problem === 'empty'
    ? 'Il file è vuoto.'
    : 'Il file supera 1 GB: caricalo dal pannello di GIANTS.';
}
