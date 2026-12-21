// Pagine Mod finte per i test (T-51): partono dal fixture `tests/fixtures/mods-page.html` (struttura della pagina
// vera del 5/12, nomi inventati) e ne cambiano lo stato come farebbe GIANTS dopo un'azione. Non è un test.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROW_START = '<div class="container-row grid-row">';

/** La pagina del fixture: partita ferma (OFFLINE); mod: House (attiva), Warrior (attiva), Silver (non attiva), Station e Silo (attive, bloccate). */
export const MODS_PAGE = readFileSync(
  join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'mods-page.html'),
  'utf8',
);

/** Il pezzo di pagina di ogni mod (riga) e il testo prima della prima riga e dopo l'ultima. */
function splitRows(html: string): string[] {
  return html.split(ROW_START);
}

/** Cambia la cella Active della riga di `file`: Yes o No, come cambia la pagina dopo Attiva o Disattiva. */
export function setActive(html: string, file: string, active: boolean): string {
  return splitRows(html)
    .map((piece) =>
      piece.includes(`title="${file}"`)
        ? piece.replace(
            /(<b>Active<\/b><\/div>\s*<div[^>]*>[\s\S]*?)(Yes|No)(<)/,
            `$1${active ? 'Yes' : 'No'}$3`,
          )
        : piece,
    )
    .join(ROW_START);
}

/** Toglie la riga di `file`, come la pagina dopo Elimina. */
export function removeMod(html: string, file: string): string {
  return splitRows(html)
    .filter((piece) => !piece.includes(`title="${file}"`))
    .join(ROW_START);
}

/** La stessa pagina con la partita accesa: l'indicatore in alto dice ONLINE. */
export function setOnline(html: string): string {
  return html.replace(
    'status-indicator offline"><span>OFFLINE',
    'status-indicator online"><span>ONLINE',
  );
}

/** Aggiunge una mod non attiva con il nome `file`, come la pagina dopo un upload (la riga è quella di Silver). */
export function addMod(html: string, file: string): string {
  const pieces = splitRows(html);
  const silver = pieces.findIndex((piece) => piece.includes('title="FS25_ExampleSilver.zip"'));
  const copy = (pieces[silver] ?? '').replaceAll('FS25_ExampleSilver.zip', file);
  return [...pieces.slice(0, silver + 1), copy, ...pieces.slice(silver + 1)].join(ROW_START);
}
