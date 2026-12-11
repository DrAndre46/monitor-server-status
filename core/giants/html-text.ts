// Testo dentro l'HTML delle pagine GIANTS (T-51; R-45; 02-design.md §6.4). Solo logica pura, senza I/O.
// Serve ai parser delle pagine che il sito legge con l'accesso admin (le Mod; la pagina iniziale ha il suo).

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Entità HTML con il punto e virgola (`&amp;`, `&#39;`, `&#x27;`) e `&nbsp` scritto senza, come fa GIANTS
 * («&nbsp</div>»). Un'entità sconosciuta resta com'è.
 */
export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp(?![A-Za-z0-9;])/gi, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
      if (entity.startsWith('#')) {
        const code =
          entity[1]?.toLowerCase() === 'x'
            ? parseInt(entity.slice(2), 16)
            : Number(entity.slice(1));
        return Number.isInteger(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return ENTITIES[entity.toLowerCase()] ?? whole;
    });
}

/** Il testo di un pezzo di HTML: senza tag, con le entità decodificate e gli spazi ridotti a uno. */
export function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
