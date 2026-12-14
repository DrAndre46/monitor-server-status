// Catalogo ModHub finto per i test (T-52): la parte «New Mods» della pagina Mod con la struttura vera del 5/12
// (categorie, «1-250 of 5058», righe con il pulsante `startmoddownload`), nomi inventati. Non è un test.
import { MODS_PAGE } from './mods-page';

export interface CatalogRow {
  readonly id: string;
  readonly title: string;
  readonly file: string;
  readonly version?: string;
  readonly author?: string;
  readonly size?: string;
  /** Nomi delle mod richieste: stanno nell'attributo `title` della cella «Deps», come in GIANTS. */
  readonly deps?: string;
}

export interface CatalogRange {
  readonly from: number;
  readonly to: number;
  readonly total: number;
}

/** Le categorie del campione del 5/12 (valore e testo). */
export const CATEGORIES: readonly (readonly [number, string])[] = [
  [1, 'All'],
  [3, 'Update'],
  [5, 'Latest'],
  [6, 'Best'],
  [7, 'Most Downloaded'],
  [8, 'Package'],
  [9, 'Official Mods'],
  [10, 'Map (Europe)'],
  [11, 'Map (North America)'],
  [12, 'Map (South America)'],
  [13, 'Map (other)'],
  [14, 'Gameplay'],
];

/** Una cella con l'etichetta, come la scrive GIANTS: il contenitore ripete il valore nel `title`. */
function cell(label: string, title: string, shown: string, extra = ''): string {
  return `     <div class="container-row col col-lg-1 col-xs-12 col-lg-hidden-toggle" title="${title}"${extra}>
         <div class="col col-lg-hidden col-xs-3"><b>${label}</b></div>
         <div class="col col-lg-12 col-xs-9">${shown}</div>
     </div>
`;
}

/** Una riga del catalogo. */
export function catalogRow(row: CatalogRow): string {
  const deps = row.deps ?? '';
  const depsCount = deps === '' ? '         ' : `${String(deps.split(',').length)}         `;
  return ` <div class="container-row grid-row">
     <div class="container-row col col-lg-3 col-xs-12" title="${row.title}">
         <div class="col col-lg-hidden col-xs-3"><b>Name</b></div>
         <div class="col col-lg-12 col-xs-9"><i>${row.title}</i></div>
     </div>
${cell('Version', row.version ?? '1.0.0.0', `<i>${row.version ?? '1.0.0.0'}</i>`)}${cell('Author', row.author ?? 'Autore Finto', `<i>${row.author ?? 'Autore Finto'}</i>`)}${cell('Filename', row.file, `<i>${row.file}</i>`)}${cell('Size', row.size ?? '2.91 MB', `<i>${row.size ?? '2.91 MB'}</i>`)}${cell('Deps', deps, depsCount)}     <div class="container-row col-lg-1 col-xs-12">
         <div class="col col-xs-4 col-lg-12 text-center">
<button title="Install ${row.file}" type="submit" name="startmoddownload" value="${row.id}"><img class="icon" src="img/icons/downloadIcon.png" /></button>         </div>
     </div>
 </div>
`;
}

/** Il catalogo intero: dall'intestazione «New Mods» all'inizio del caricamento degli zip. */
export function catalogSection(rows: readonly string[], range: CatalogRange): string {
  const options = CATEGORIES.map(
    ([id, label]) =>
      `    <option id="optionCategory${String(id)}" value="${String(id)}"${id === 1 ? ' selected' : ''}>${label}</option>`,
  ).join('\n');
  return `<h2 id="newMods">New Mods</h2>
<div class="row column">
  <select id="selectCategory" class="narrow-select" onchange="navigateCategory(this.value, 0)">
${options}
  </select>
  <div class="float-right" style="margin: 0.125rem 0">
    <a class="button button-form-submit no-min-width disabled" href="mods.html?lang=en&page=0#newMods">&#x25c0;</a>
    <span>${String(range.from)}-${String(range.to)} of ${String(range.total)}</span>
    <a class="button button-form-submit no-min-width" href="mods.html?lang=en&page=2#newMods">&#x25b6;</a>
  </div>
</div>
<form action="mods.html?lang=en" method="POST">
<div class="container table-grid table2" style="margin-bottom: 0">
 <div class="container-row col-lg-visible col-xs-hidden grid-row">
     <div class="col col-lg-3"><b>Name</b></div>
 </div>
${rows.join('')}</div>
</form>
<a name="modUpload"></a><h2>Upload Mods</h2><form name="modUpload" action="mods.html?lang=en#modUpload" method="POST" enctype="multipart/form-data"><input type="file" name="file" multiple="multiple" /></form>
`;
}

/** Le tre mod del catalogo di prova: una semplice, una con «Deps» e un `&amp;` nell'autore, una già sul server. */
export const CATALOG_ROWS: readonly CatalogRow[] = [
  { id: '366198', title: 'Orion Finta', file: 'FS25_OrionFinta.zip', size: '16.07 MB' },
  {
    id: '372670',
    title: 'Stazione Finta',
    file: 'FS25_StazioneFinta.zip',
    author: 'Rossi &amp; Bianchi',
    size: '1.42 MB',
    deps: 'Precision Farming, Altra Mod',
  },
  { id: '378104', title: 'Silver Finta', file: 'FS25_ExampleSilver.zip', version: '2.1.0.0' },
];

/** La pagina Mod del fixture con un altro catalogo al posto di quello minimo (l'elenco delle mod resta uguale). */
export function withCatalog(
  html: string = MODS_PAGE,
  rows: readonly CatalogRow[] = CATALOG_ROWS,
  range: CatalogRange = { from: 1, to: rows.length, total: 5058 },
): string {
  const start = html.indexOf('<h2 id="newMods">');
  const end = html.indexOf('</section>', start);
  return `${html.slice(0, start)}${catalogSection(rows.map(catalogRow), range)}${html.slice(end)}`;
}
