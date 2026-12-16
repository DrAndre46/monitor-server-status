// Contratti delle API (02-design.md §3.1): unica fonte dei tipi per api/ e src/ (P-07).
// Qui non c'è logica né import: solo tipi, così lo importano sia Node sia il browser.

export type ServerState = 'IN_GIOCO' | 'IN_ATTESA' | 'IN_AVVIO' | 'FERMA' | 'IRRAGGIUNGIBILE';

export type Impact = 'alto' | 'medio' | 'basso';
export type Confidence = 'alta' | 'media' | 'bassa';

export interface ApiError {
  error:
    | 'UNAUTHENTICATED'
    | 'INVALID_CREDENTIALS'
    | 'TOO_MANY_ATTEMPTS'
    | 'COOLDOWN'
    | 'FEED_UNAVAILABLE'
    | 'GIANTS_LOGIN_FAILED' // login admin rifiutato: utente o password nelle env
    | 'LOG_UNAVAILABLE' // interfaccia GIANTS non raggiungibile o pagina inattesa
    | 'TIMEOUT'
    | 'FORBIDDEN_ORIGIN' // comando da un indirizzo diverso da quello del sito (D-112)
    | 'COMMANDS_DISABLED' // comandi disattivati fuori da Production (D-112)
    | 'STATE_CONFLICT' // comando incoerente con lo stato riletto dal server (R-44)
    | 'COMMAND_FAILED' // GIANTS non ha confermato il comando (R-44)
    | 'INVALID_REQUEST' // corpo della richiesta mancante o fuori forma (R-45)
    | 'INTERNAL';
  message: string; // in italiano, senza dati sensibili [R-05]
  retryAfterSec?: number;
}

/** Corpo di `POST /api/login` (§3.2). */
export interface LoginRequest {
  username: string;
  password: string;
}

/** Risposta di `GET /api/session` (§3.2). */
export interface SessionResponse {
  user: string;
  expiresAt: string; // ISO
}

/** Veicolo alla guida di un giocatore (R-20, D-68). Senza coordinate: x/y/z non entrano mai nel contratto. */
export interface PlayerVehicle {
  name: string; // Vehicle@name, es. "MF 7400"
  category: string; // Vehicle@category, es. TRACTORSM
  type: string; // Vehicle@type
  levels: { fillType: string; level: number }[]; // fillTypes e fillLevels in parallelo; [] se mancano o hanno lunghezze diverse
  isAiActive: boolean | null; // Vehicle@isAIActive; null se l'attributo manca
}

export interface Player {
  name: string;
  isAdmin: boolean;
  connectedMinutes: number; // Player@uptime, in minuti (V-3 verificato)
  vehicle: PlayerVehicle | null; // Vehicle il cui controller è il nome del giocatore; null se non guida (D-68)
}
// Le coordinate x/y/z, di giocatore e veicolo, non entrano mai nel contratto (R-20)

export interface StartupProgress {
  startedAt: string; // ISO, dal nome del file di log
  phase: 'PROCESSO' | 'RETE' | 'MAPPA' | 'QUASI_PRONTO';
  percent: number; // stima, 0–100
  elapsedSec: number;
}

export interface StatusResponse {
  state: ServerState;
  checkedAt: string; // ISO, ora del controllo
  server: {
    name: string;
    mapName: string;
    version: string;
    slotsUsed: number;
    slotsTotal: number;
  } | null; // null se il feed non riporta la partita
  players: Player[];
  activeModCount: number | null;
  ping: { ms: number; method: 'tcp' | 'feed' } | null;
  startup: StartupProgress | null; // solo se state = IN_AVVIO
  runningSince: string | null; // ISO, dal nome del log in corso, se noto
  notes: string[]; // es. "Tempo di gioco in pausa: nessun giocatore"
  commandsEnabled: boolean; // false fuori da Production: i pulsanti dei comandi sono spenti (R-44, D-112)
}

/**
 * Impostazioni con cui parte la partita, lette dalla pagina GIANTS quando si apre il dialogo di Avvia
 * (R-44, D-115). Solo quelle da mostrare: nessun valore sensibile.
 */
export interface StartSettings {
  slot: number;
  /** Mappa dello slot, o per uno slot vuoto quella scelta per la partita nuova; null se non si legge. */
  mapName: string | null;
  /** Lo slot è vuoto: parte una partita nuova. */
  isNewGame: boolean;
  /** Nome della lingua come lo scrive la pagina, per esempio «Italiano». */
  language: string;
  autoSaveMinutes: number;
  /** true = «Instantly», false = «No»; null = un valore che il sito non conosce. */
  pauseIfEmpty: boolean | null;
  crossplay: boolean;
}

export interface ModInfo {
  name: string; // nome tecnico, es. FS25_Crai2
  title: string;
  author: string;
  version: string;
  hash: string | null; // null a partita ferma: la pagina Mod di GIANTS non lo dà (D-124)
  isDlc: boolean; // prefisso pdlc_
}

/** Una mod presente sul server, come la elenca la pagina Mod di GIANTS: attiva o no (R-45, T-51). */
export interface InstalledMod {
  /** Nome del file, per esempio `FS25_Crai2.zip`: è l'identificativo per le azioni. */
  file: string;
  title: string;
  version: string;
  author: string;
  /** Come lo scrive GIANTS, per esempio «79.44 MB». */
  size: string;
  active: boolean;
  /** false = non viene da ModHub (GIANTS la segna «Use at your own risk»). */
  modHub: boolean;
  /** Numero di problemi che GIANTS segnala nei file della mod; 0 = nessuno. */
  issues: number;
  /**
   * `null` = si può disattivare ed eliminare. Altrimenti GIANTS non lo permette perché altre mod attive la
   * richiedono: sono i loro file (vuoto se GIANTS non dice quali).
   */
  neededBy: string[] | null;
}

/** Risposta di `GET /api/mods/installed`: l'elenco letto da GIANTS e le mod del salvataggio (R-45). */
export interface InstalledModsResponse {
  checkedAt: string;
  mods: InstalledMod[];
  /** Nomi tecnici (senza `.zip`) delle mod del salvataggio; null = salvataggio non letto. */
  savegameMods: string[] | null;
}

/** Risposta di `POST /api/mods/activate|deactivate|delete`: l'elenco riletto da GIANTS dopo l'azione. */
export interface ModsActionResponse {
  checkedAt: string;
  mods: InstalledMod[];
}

/**
 * Risposta di `POST /api/mods/install` (R-45, D-120): l'elenco riletto da GIANTS e i file comparsi dopo l'invio.
 * `added` vuoto non è un errore: GIANTS può scaricare più lentamente delle letture, o l'id non esiste, o la mod
 * c'è già, e il sito non può distinguere i casi.
 */
export interface ModInstallResponse extends ModsActionResponse {
  added: string[];
}

/** Una mod del catalogo ModHub di GIANTS (R-45, D-120). */
export interface ModHubEntry {
  /** Numero della mod: lo stesso `mod_id` dei link di farming-simulator.com. */
  id: string;
  /** Nome del file, per esempio `FS25_OrionTRex.zip`. */
  file: string;
  title: string;
  version: string;
  author: string;
  /** Come lo scrive GIANTS, per esempio «16.07 MB». */
  size: string;
  /** Nomi delle mod richieste («Deps»); vuoto = nessuna. */
  deps: string[];
}

export interface ModHubCategory {
  /** Valore del parametro `category`. */
  id: number;
  /** Come lo scrive GIANTS (in inglese), per esempio «Map (Europe)». */
  label: string;
}

/** Risposta di `GET /api/mods/catalog`: una pagina del catalogo ModHub di GIANTS (R-45, D-120). */
export interface ModHubCatalogResponse {
  checkedAt: string;
  /** Categoria e pagina (da 1) della pagina letta. */
  category: number;
  page: number;
  /** «1-250 of 5058»: da, a e totale delle mod della categoria. */
  from: number;
  to: number;
  total: number;
  categories: ModHubCategory[];
  entries: ModHubEntry[];
  /** Nomi dei file già sul server, per segnare «Già sul server». */
  installedFiles: string[];
}

export interface ModsResponse {
  checkedAt: string;
  active: ModInfo[]; // dal feed; a partita ferma dalla pagina Mod di GIANTS (D-124)
}

export interface RuleRef {
  id: string;
  title: string;
  explanation: string; // italiano
  action: string; // cosa fare
  impact: Impact;
}

export type AttributionMethod =
  'percorso' | 'citazione' | 'tag' | 'load-mod' | 'vicinanza' | 'stack';

// Due forme: una mod trovata con il suo metodo, oppure "Gioco / sconosciuta" senza metodo né certezza,
// così il compilatore impedisce di inventarli (D-75, P-09)
export type Attribution =
  | { mod: string; certainty: 'certa' | 'probabile'; method: AttributionMethod }
  | { mod: null; certainty: null; method: null };

export interface MessageGroup {
  rule: RuleRef | null; // null = non classificato
  level: string; // Error, Warning, Warning (percorso)…
  attribution: Attribution;
  count: number;
  firstAt: string | null; // ISO, dal timestamp del log (UTC, V-13; D-71)
  lastAt: string | null;
  examples: { text: string; stack: string[] }[]; // max 3
}

export interface ModReport {
  name: string;
  title: string | null; // dal log solo per le mod aggiunte (`adding mod`); null per le non aggiunte
  version: string | null; // da `Available mod`; null se non nota (D-81)
  status: 'attiva' | 'scartata' | 'non-caricata'; // R-32: scartata = il log dice perché
  discardReason: string | null;
  inSavegame: boolean | null; // null = salvataggio non letto
  counts: Record<Impact, number>;
}

export interface ConflictHint {
  kind:
    | 'DUPLICATO'
    | 'FS22'
    | 'STACK_ALTRA_MOD'
    | 'RICHIESTA_ASSENTE'
    | 'NON_CARICATA_NEL_SALVATAGGIO'
    | 'SPECIALIZZAZIONE_DOPPIA';
  mods: string[];
  confidence: Confidence;
  detail: string; // italiano
}

export interface LogAnalysis {
  analyzedAt: string; // ISO
  file: { name: string; sizeBytes: number };
  session: {
    startedAt: string | null;
    enteredGameplayAt: string | null;
    lastSaveAt: string | null;
  };
  totals: Record<Impact, number> & { unclassified: number };
  noise: { pattern: string; lines: number; probableSource: string | null }[];
  mods: {
    presentCount: number; // Available mod
    addedCount: number; // adding mod, DLC compresi
    dlcCount: number; // di cui con prefisso pdlc_
    reports: ModReport[]; // solo mod con messaggi, scartate o non caricate
  };
  groups: MessageGroup[];
  conflicts: ConflictHint[];
  savegameRead: boolean; // false = salvataggio non letto: inSavegame è null e mancano due tipi di indizio (T-26)
}
