// Lettura e validazione delle variabili d'ambiente (02-design.md §8, P-04, D-12).
// Schema scritto a mano, senza librerie. Gli errori nominano le variabili, mai i loro valori.

export interface Config {
  /** Origine dell'interfaccia GIANTS (protocollo, host, porta), senza barra finale. */
  giantsBaseUrl: string;
  feedToken: string;
  giantsWebUser: string;
  giantsWebPassword: string;
  gameHost: string;
  gamePort: number;
  authUser: string;
  /** Password di accesso al sito, in chiaro (D-66). */
  authPassword: string;
  sessionSecret: string;
  /** Fuso IANA degli orari del log, per esempio Europe/Berlin. */
  serverTimezone: string;
  /**
   * Token dello store Vercel Blob per lo zip dal sito (T-53, D-128). Facoltativo: senza, il sito funziona e si
   * fermano solo le rotte dello zip (`UPLOAD_NOT_CONFIGURED`).
   */
  blobReadWriteToken?: string;
}

export type EnvSource = Readonly<Record<string, string | undefined>>;

export interface InvalidVariable {
  name: string;
  reason: string;
}

export class ConfigError extends Error {
  readonly missing: readonly string[];
  readonly invalid: readonly InvalidVariable[];

  constructor(missing: readonly string[], invalid: readonly InvalidVariable[]) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`variabili mancanti: ${missing.join(', ')}`);
    if (invalid.length > 0) {
      parts.push(
        `variabili non valide: ${invalid.map((v) => `${v.name} (${v.reason})`).join(', ')}`,
      );
    }
    super(`Configurazione del server non valida (${parts.join('; ')})`);
    this.name = 'ConfigError';
    this.missing = missing;
    this.invalid = invalid;
  }
}

// Solo i testi di questa classe finiscono nel messaggio d'errore: i messaggi di altre eccezioni
// (per esempio quella di `new URL`) potrebbero riportare il valore ricevuto.
class InvalidValue extends Error {}

const asIs = (raw: string): string => raw;

/** Lunghezza minima della password di accesso (D-66): il limite dei tentativi è best effort, conta la lunghezza. */
export const MIN_PASSWORD_LENGTH = 8;

// Nessun `trim`: la password si tiene tale e quale. Il messaggio non riporta il valore ricevuto.
function parsePassword(raw: string): string {
  if (raw.length < MIN_PASSWORD_LENGTH) {
    throw new InvalidValue(`deve avere almeno ${MIN_PASSWORD_LENGTH} caratteri`);
  }
  return raw;
}

function parseBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new InvalidValue('deve essere un indirizzo che inizia con http:// o https://');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new InvalidValue('deve essere un indirizzo che inizia con http:// o https://');
  }
  // Credenziali, percorso o parametri nell'indirizzo finirebbero in URL e log: si rifiutano
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new InvalidValue('deve contenere solo protocollo, host e porta');
  }
  return url.origin;
}

function parseHost(raw: string): string {
  const host = raw.trim();
  if (!/^[A-Za-z0-9.-]+$/.test(host)) {
    throw new InvalidValue('deve essere un nome host o un indirizzo IPv4, senza porta né http://');
  }
  return host;
}

function parsePort(raw: string): number {
  const text = raw.trim();
  const port = Number(text);
  if (!/^\d+$/.test(text) || port < 1 || port > 65535) {
    throw new InvalidValue('deve essere un numero intero da 1 a 65535');
  }
  return port;
}

function parseTimezone(raw: string): string {
  const timeZone = raw.trim();
  try {
    new Intl.DateTimeFormat('it-IT', { timeZone });
  } catch {
    throw new InvalidValue('deve essere un fuso orario IANA, per esempio Europe/Berlin');
  }
  return timeZone;
}

/** Legge le variabili una per una e ricorda cosa manca o non va, per segnalarlo tutto insieme. */
class EnvReader {
  private readonly env: EnvSource;
  private readonly missing: string[] = [];
  private readonly invalid: InvalidVariable[] = [];

  constructor(env: EnvSource) {
    this.env = env;
  }

  /** Su errore restituisce `placeholder`: non esce mai, perché `assertValid()` lancia prima. */
  read<T>(name: string, parse: (raw: string) => T, placeholder: T): T {
    const raw = this.env[name];
    if (raw === undefined || raw.trim() === '') {
      this.missing.push(name);
      return placeholder;
    }
    try {
      return parse(raw);
    } catch (error) {
      const reason = error instanceof InvalidValue ? error.message : 'valore non valido';
      this.invalid.push({ name, reason });
      return placeholder;
    }
  }

  /** Una variabile facoltativa: assente o vuota vale «non impostata», mai un errore. */
  readOptional(name: string): string | undefined {
    const raw = this.env[name];
    return raw === undefined || raw.trim() === '' ? undefined : raw;
  }

  assertValid(): void {
    if (this.missing.length > 0 || this.invalid.length > 0) {
      throw new ConfigError(this.missing, this.invalid);
    }
  }
}

/**
 * Valida tutte le variabili di §8. Va chiamata all'inizio di ogni funzione e non all'import,
 * così un'env mancante dà un 500 con il dettaglio solo nei log (§4.4) e non rompe i test.
 * Le password e i codici si tengono tali e quali (niente `trim`): un segreto va confrontato esatto.
 */
export function loadConfig(env: EnvSource = process.env): Config {
  const reader = new EnvReader(env);
  const config: Config = {
    giantsBaseUrl: reader.read('GIANTS_BASE_URL', parseBaseUrl, ''),
    feedToken: reader.read('FEED_TOKEN', asIs, ''),
    giantsWebUser: reader.read('GIANTS_WEB_USER', asIs, ''),
    giantsWebPassword: reader.read('GIANTS_WEB_PASSWORD', asIs, ''),
    gameHost: reader.read('GAME_HOST', parseHost, ''),
    gamePort: reader.read('GAME_PORT', parsePort, 0),
    authUser: reader.read('AUTH_USER', asIs, ''),
    authPassword: reader.read('AUTH_PASSWORD', parsePassword, ''),
    sessionSecret: reader.read('SESSION_SECRET', asIs, ''),
    serverTimezone: reader.read('SERVER_TIMEZONE', parseTimezone, ''),
  };
  reader.assertValid();
  const blobReadWriteToken = reader.readOptional('BLOB_READ_WRITE_TOKEN');
  return blobReadWriteToken === undefined ? config : { ...config, blobReadWriteToken };
}

/**
 * Valori che non devono mai comparire in log, errori o risposte (P-04): credenziali, codice del
 * feed, segreto di sessione, token del Blob e tutte le forme dell'indirizzo del server. Serve a `redact()`.
 */
export function sensitiveValues(config: Config): string[] {
  const base = new URL(config.giantsBaseUrl);
  const blob = config.blobReadWriteToken === undefined ? [] : [config.blobReadWriteToken];
  return [
    ...blob,
    config.feedToken,
    config.giantsWebUser,
    config.giantsWebPassword,
    config.authUser,
    config.authPassword,
    config.sessionSecret,
    base.origin,
    base.host,
    base.hostname,
    config.gameHost,
    `${config.gameHost}:${config.gamePort}`,
  ];
}
