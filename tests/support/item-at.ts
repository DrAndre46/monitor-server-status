/** L'elemento in posizione `index`: se manca il test si ferma qui, con un errore chiaro. */
export function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`Nessun elemento in posizione ${index}: l'elenco ne ha ${items.length}`);
  }
  return item;
}
