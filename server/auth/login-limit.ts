// Limite ai tentativi di login falliti (02-design.md §6.2, R-01).
// Best effort: i contatori stanno nella memoria della funzione, che Vercel può riusare o buttare.
// Senza storage condiviso (D-08) non si può fare di meglio; per un solo utente (D-35) basta.

/** Tentativi falliti ammessi nella finestra, poi si risponde 429. */
export const LOGIN_MAX_FAILURES = 5;
/** Finestra di osservazione: 15 minuti. */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
/** Ritardo fisso su ogni tentativo fallito: rallenta chi prova password a raffica. */
export const LOGIN_FAILURE_DELAY_MS = 1000;

// Tetto agli indirizzi ricordati: la memoria della funzione non deve crescere senza limiti
const MAX_TRACKED_CLIENTS = 1000;

export type LoginCheck = { allowed: true } | { allowed: false; retryAfterSec: number };

export class LoginLimiter {
  private readonly maxFailures: number;
  private readonly windowMs: number;
  // Per ogni client, gli istanti dei tentativi falliti ancora dentro la finestra (dal più vecchio)
  private readonly failures = new Map<string, number[]>();

  constructor(maxFailures = LOGIN_MAX_FAILURES, windowMs = LOGIN_WINDOW_MS) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
  }

  /** Dice se il client può provare ad accedere; altrimenti dopo quanti secondi riprovare. */
  check(key: string, now: number = Date.now()): LoginCheck {
    const recent = this.recent(key, now);
    if (recent.length < this.maxFailures) return { allowed: true };
    // Il blocco finisce quando i tentativi in finestra tornano sotto il limite: scade il
    // (n - max + 1)-esimo più vecchio
    const unblockingFailure = recent[recent.length - this.maxFailures] ?? now;
    return { allowed: false, retryAfterSec: (unblockingFailure + this.windowMs - now) / 1000 };
  }

  recordFailure(key: string, now: number = Date.now()): void {
    const recent = this.recent(key, now);
    if (recent.length === 0) this.makeRoom(now);
    this.failures.set(key, [...recent, now]);
  }

  /** Un accesso riuscito azzera i fallimenti: un errore di battitura non pesa per 15 minuti. */
  reset(key: string): void {
    this.failures.delete(key);
  }

  private recent(key: string, now: number): number[] {
    const inWindow = (this.failures.get(key) ?? []).filter((at) => at > now - this.windowMs);
    if (inWindow.length === 0) this.failures.delete(key);
    else this.failures.set(key, inWindow);
    return inWindow;
  }

  private makeRoom(now: number): void {
    if (this.failures.size < MAX_TRACKED_CLIENTS) return;
    for (const key of [...this.failures.keys()]) this.recent(key, now);
    // Se sono tutti ancora in finestra si scorda il più vecchio: l'ordine della Map è di inserimento
    const oldest = this.failures.keys().next();
    if (this.failures.size >= MAX_TRACKED_CLIENTS && !oldest.done)
      this.failures.delete(oldest.value);
  }
}

/** Un'istanza per funzione: vive finché Vercel tiene caldo il processo. */
export const loginLimiter = new LoginLimiter();

/**
 * Identifica il client dall'indirizzo IP. Su Vercel `x-forwarded-for` lo imposta la piattaforma
 * (non il client), quindi il primo valore è affidabile. Senza intestazione tutti condividono "unknown".
 */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip')?.trim() || 'unknown';
}
