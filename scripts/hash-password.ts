// Genera il valore di AUTH_PASSWORD_HASH (T-05, 02-design.md §6.1).
// Uso: npm run hash-password (Node ≥ 22.18 esegue il TypeScript direttamente).
// La password si digita da terminale senza eco: non è un argomento, non va nella cronologia della
// shell e non viene mai stampata né salvata. Esce solo l'hash, su stdout; le domande vanno su stderr.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, verifyPassword } from '../server/auth/password.ts';

export const MIN_PASSWORD_LENGTH = 12;

export type KeyAction = 'continue' | 'done' | 'abort';

export interface KeyResult {
  typed: string;
  action: KeyAction;
}

/** Applica ai caratteri digitati un blocco di tasti (anche una password incollata). Pura, per i test. */
export function applyKeys(typed: string, chunk: string): KeyResult {
  // Frecce, Canc e simili arrivano come sequenze che iniziano con ESC: non fanno parte della password
  if (chunk.startsWith('\u001b')) return { typed, action: 'continue' };
  let current = typed;
  for (const char of chunk) {
    if (char === '\r' || char === '\n') return { typed: current, action: 'done' };
    // Ctrl+C e Ctrl+D: in modalità raw non generano un segnale, vanno gestiti a mano
    if (char === '\u0003' || char === '\u0004') return { typed: current, action: 'abort' };
    if (char === '\u007f' || char === '\b') current = [...current].slice(0, -1).join('');
    else if (char >= ' ') current += char;
  }
  return { typed: current, action: 'continue' };
}

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let typed = '';
    const stop = (): void => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stderr.write('\n');
    };
    const onData = (chunk: string): void => {
      const result = applyKeys(typed, chunk);
      typed = result.typed;
      if (result.action === 'continue') return;
      stop();
      if (result.action === 'done') resolve(typed);
      else reject(new Error('Operazione annullata.'));
    };
    process.stderr.write(prompt);
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

async function askPassword(): Promise<string> {
  const password = await readHidden(`Password (almeno ${MIN_PASSWORD_LENGTH} caratteri): `);
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`La password deve avere almeno ${MIN_PASSWORD_LENGTH} caratteri.`);
  }
  // Due volte: un errore di battitura ti lascerebbe fuori dal sito
  if ((await readHidden('Ripeti la password: ')) !== password) {
    throw new Error('Le due password non coincidono.');
  }
  return password;
}

async function main(): Promise<void> {
  // Con l'input da pipe la password finirebbe in un comando o in un file: si rifiuta
  if (!process.stdin.isTTY) {
    throw new Error(
      'Esegui lo script da un terminale: la password non si passa da pipe o da file.',
    );
  }
  const password = await askPassword();
  const hash = await hashPassword(password);
  // Controllo finale: l'hash stampato deve davvero riconoscere la password digitata
  if (!(await verifyPassword(password, hash))) throw new Error("Verifica dell'hash fallita.");
  console.log(hash);
  process.stderr.write(
    'Copia la riga qui sopra in AUTH_PASSWORD_HASH su Vercel (contiene dei $).\n',
  );
}

// Parte solo se lanciato da riga di comando, non quando i test importano `applyKeys`
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'Errore inatteso.'}\n`);
    process.exitCode = 1;
  });
}
