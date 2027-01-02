// Riconosce la pagina di accesso di GIANTS, che arriva al posto di quella chiesta quando la sessione non vale.
// Usata dai tre parser delle pagine e da `giants-control.ts`: se GIANTS cambia la pagina, si corregge solo qui.
// Funzione pura, senza I/O.

// Verificato in V-11 (D-80): la pagina di accesso reale si riconosce dal campo password
const PASSWORD_FIELD = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;

/** Vero se l'HTML contiene il campo password della pagina di accesso. */
export function isLoginPage(html: string): boolean {
  return PASSWORD_FIELD.test(html);
}
