# 02 — Design

Ogni scelta indica tra parentesi quadre i requisiti (`R-xx`), i principi (`P-xx`) e le decisioni (`D-xx`) che soddisfa. Le nuove decisioni proposte in questo documento sono raccolte in fondo, nella sezione 12.

---

## 1. Architettura e flusso delle richieste

```
Browser (Angular, statico)
   │  cookie di sessione (HttpOnly)
   ▼
Vercel, regione fra1
   ├─ /           → file statici di Angular (CDN)
   └─ /api/*      → funzioni serverless Node
                      │
              ┌───────┴──────────────────────────────┐
              ▼                                      ▼
   Interfaccia web GIANTS (HTTP)              TCP porta di gioco
   · feed, mappa, salvataggio (codice)        (ping)
   · login admin + pagina dei log (lettura; comandi in §6.5)
```

- Il browser parla solo con `/api`. Feed, codice, credenziali admin e indirizzo del server non arrivano mai al client [P-04, R-05, R-12].
- Nessun processo sempre acceso: ogni chiamata a `/api` vive pochi secondi [P-02].
- Le funzioni girano in `fra1`, vicino al nodo di BisectHosting in Germania, quindi latenza bassa [D-01, D-34].
- Runtime: Node.js, la versione LTS supportata da Vercel, perché `node:net` (TCP) richiede Node e non l'Edge runtime [R-13].
- Nessun FTP o SFTP: tutto ciò che serve è nell'interfaccia web GIANTS e nella porta di gioco [D-37].
- L'interfaccia GIANTS è in HTTP semplice: il sito usa solo richieste da liste chiuse, di lettura (§6.4) e di scrittura (§6.5) [P-12, D-36, D-108].

### Flussi principali

| Flusso | Chiamate al server di gioco | Frequenza |
|---|---|---|
| Apertura o refresh di una pagina | feed (1) + TCP (1); la pagina dei log solo se il feed non riporta la partita (§4) | ogni 60 s con la pagina visibile [R-04] |
| Immagine della mappa | feed (1) | al massimo ogni 5 min (cache del browser) [R-12] |
| "Analizza log" | login admin + pagina dei log (1) + salvataggio (1, per R-33) | a richiesta, max 1 ogni 60 s [R-40] |

---

## 2. Struttura del repository

Un solo `package.json` (npm), per non dover gestire un monorepo [D-05].

```
monitor-server-status/
├─ api/                      # funzioni Vercel (un file = un endpoint)
│  ├─ login.ts
│  ├─ logout.ts
│  ├─ session.ts
│  ├─ status.ts
│  ├─ mods.ts
│  ├─ mods/[action].ts       # tutte le rotte di gestione delle mod in una funzione sola: Hobby ne ammette 12 (D-119)
│  ├─ map.ts
│  ├─ log/analyze.ts
│  └─ tsconfig.json          # fa compilare a Vercel le API in CommonJS (D-65)
├─ server/                   # codice solo backend, importato da api/
│  ├─ config.ts              # lettura e validazione delle env
│  ├─ auth/                  # cookie firmati, limite dei tentativi di login, cooldown
│  ├─ sources/               # feed.ts (feed, mappa, salvataggio), giants-web.ts (login e log), ping.ts (I/O), read-body.ts (lettura con limite, D-131)
│  └─ http.ts                # risposte JSON, errori, header di sicurezza
├─ core/                     # logica pura, senza I/O: facile da testare
│  ├─ feed/parse-feed.ts
│  ├─ xml/read-xml.ts        # lettore XML minimo, condiviso da feed e salvataggio (D-84)
│  ├─ savegame/parse-savegame.ts
│  ├─ status/derive-status.ts
│  └─ log/
│     ├─ parse-log-page.ts   # pagina logs.html → nome file, logActive, testo del log
│     ├─ tokenize.ts         # righe → messaggi (timestamp, livello, testo, stack)
│     ├─ noise.ts            # rilevamento del rumore ripetitivo
│     ├─ rules.ts            # dizionario regola → spiegazione in italiano
│     ├─ attribute.ts        # attribuzione alla mod
│     ├─ inventory.ts        # Available / adding / Load mod / scartate
│     ├─ conflicts.ts        # indizi di conflitto
│     └─ analyze.ts          # orchestrazione → LogAnalysis
├─ shared/
│  └─ api-types.ts           # contratti TypeScript condivisi da api/ e src/
├─ src/                      # app Angular
│  ├─ app/ …                 # vedi §9
│  └─ styles/                # tokens.css (variabili) e base.css, vedi §9.5
├─ tests/
│  ├─ fixtures/              # campioni anonimizzati e ridotti (in git)
│  └─ …                      # test di core/ e server/
├─ scripts/
│  └─ make-fixtures.ts       # samples/ → tests/fixtures/ (anonimizza)
├─ samples/                  # campioni reali (fuori da git)
├─ specs/
├─ .env.example
├─ vercel.json               # regione fra1, durata delle funzioni, header
└─ angular.json, tsconfig*.json, vitest.config.ts
```

- `core/` non fa I/O, quindi si testa con i soli fixture. È la parte più delicata e la più testata [P-07].
- `shared/api-types.ts` è l'unica fonte dei tipi: frontend e backend non possono divergere [P-07].

---

## 3. Contratti delle API

Regole comuni:
- tutte le risposte sono JSON, tranne `/api/map`;
- header `Cache-Control: no-store`, tranne `/api/map`;
- senza sessione valida si risponde `401 { error: "UNAUTHENTICATED" }`, tranne `login` [R-02].

### 3.1 Tipi condivisi (`shared/api-types.ts`)

```ts
export type ServerState =
  | 'IN_GIOCO'
  | 'IN_ATTESA'
  | 'IN_AVVIO'
  | 'FERMA'
  | 'IRRAGGIUNGIBILE';

export type Impact = 'alto' | 'medio' | 'basso';
export type Confidence = 'alta' | 'media' | 'bassa';

export interface ApiError {
  error:
    | 'UNAUTHENTICATED'
    | 'INVALID_CREDENTIALS'
    | 'TOO_MANY_ATTEMPTS'
    | 'COOLDOWN'
    | 'FEED_UNAVAILABLE'
    | 'GIANTS_LOGIN_FAILED'     // login admin rifiutato: utente o password nelle env
    | 'LOG_UNAVAILABLE'         // interfaccia GIANTS non raggiungibile o pagina inattesa
    | 'TIMEOUT'
    | 'FORBIDDEN_ORIGIN'        // comando da un indirizzo diverso da quello del sito (D-112)
    | 'COMMANDS_DISABLED'       // comandi disattivati fuori da Production (D-112)
    | 'STATE_CONFLICT'         // comando incoerente con lo stato riletto (R-44)
    | 'COMMAND_FAILED'         // GIANTS non ha confermato il comando
    | 'INVALID_REQUEST'        // corpo della richiesta mancante o fuori forma (R-45, D-119)
    | 'UPLOAD_NOT_CONFIGURED'  // manca BLOB_READ_WRITE_TOKEN: i caricamenti non partono (R-46, D-128)
    | 'INTERNAL';
  message: string;           // in italiano, senza dati sensibili [R-05]
  retryAfterSec?: number;
}

export interface PlayerVehicle {
  name: string;              // Vehicle@name, es. "MF 7400"
  category: string;          // Vehicle@category, es. TRACTORSM
  type: string;              // Vehicle@type
  levels: { fillType: string; level: number }[];  // fillTypes e fillLevels in parallelo; [] se mancano o hanno lunghezze diverse
  isAiActive: boolean | null;  // Vehicle@isAIActive; null se l'attributo manca
}

export interface Player {
  name: string;
  isAdmin: boolean;
  connectedMinutes: number;  // Player@uptime, in minuti (V-3 verificato)
  vehicle: PlayerVehicle | null;  // Vehicle il cui controller è il nome del giocatore; null se non guida [D-68]
}
// Le coordinate x/y/z, di giocatore e veicolo, non entrano mai nel contratto [R-20]

export interface StartupProgress {
  startedAt: string;         // ISO, dal nome del file di log
  phase: 'PROCESSO' | 'RETE' | 'MAPPA' | 'QUASI_PRONTO';
  percent: number;           // stima, 0–100
  elapsedSec: number;
}

export interface StatusResponse {
  state: ServerState;
  checkedAt: string;         // ISO, ora del controllo
  server: {
    name: string;
    mapName: string;
    version: string;
    slotsUsed: number;
    slotsTotal: number;
  } | null;                  // null se il feed non riporta la partita
  players: Player[];
  activeModCount: number | null;
  ping: { ms: number; method: 'tcp' | 'feed' } | null;
  startup: StartupProgress | null;   // solo se state = IN_AVVIO
  runningSince: string | null;       // ISO, dal nome del log in corso, se noto
  notes: string[];           // es. "Tempo di gioco in pausa: nessun giocatore"
  commandsEnabled: boolean;  // false fuori da Production: i pulsanti dei comandi sono spenti [R-44, D-112]
}

export interface ModInfo {
  name: string;              // nome tecnico, es. FS25_Crai2
  title: string;
  author: string;
  version: string;
  hash: string | null;       // null a partita ferma: la pagina Mod di GIANTS non lo dà (D-124)
  isDlc: boolean;            // prefisso pdlc_
}

export interface ModsResponse {
  checkedAt: string;
  active: ModInfo[];         // dal feed; a partita ferma dalla pagina Mod di GIANTS (D-124)
}

// Una mod presente sul server, come la elenca la pagina Mod di GIANTS: attiva o no (R-45, D-119)
export interface InstalledMod {
  file: string;              // es. FS25_Crai2.zip: identificativo delle azioni
  title: string;
  version: string;
  author: string;
  size: string;              // come lo scrive GIANTS, es. «79.44 MB»
  active: boolean;
  modHub: boolean;           // false = non viene da ModHub («Use at your own risk»)
  issues: number;            // problemi segnalati da GIANTS nei file della mod; 0 = nessuno
  neededBy: string[] | null; // null = si può disattivare ed eliminare; altrimenti i file delle mod attive che la richiedono (vuoto se GIANTS non li dice)
}

export interface InstalledModsResponse {
  checkedAt: string;
  mods: InstalledMod[];
  savegameMods: string[] | null; // nomi tecnici (senza .zip) delle mod del salvataggio; null = salvataggio non letto
}

export interface ModsActionResponse {
  checkedAt: string;
  mods: InstalledMod[];      // l'elenco riletto da GIANTS dopo l'azione
}

export interface RuleRef {
  id: string;
  title: string;
  explanation: string;       // italiano
  action: string;            // cosa fare
  impact: Impact;
}

export type AttributionMethod = 'percorso' | 'citazione' | 'tag' | 'load-mod' | 'vicinanza' | 'stack';

// Due forme: una mod trovata con il suo metodo, oppure "Gioco / sconosciuta" senza metodo né certezza (D-75)
export type Attribution =
  | { mod: string; certainty: 'certa' | 'probabile'; method: AttributionMethod }
  | { mod: null; certainty: null; method: null };

export interface MessageGroup {
  rule: RuleRef | null;      // null = non classificato
  level: string;             // Error, Warning, Warning (percorso)…
  attribution: Attribution;
  count: number;
  firstAt: string | null;    // ISO, dal timestamp del log (UTC, V-13; D-71)
  lastAt: string | null;
  examples: { text: string; stack: string[] }[];   // max 3
}

export interface ModReport {
  name: string;
  title: string | null;      // dal log solo per le mod aggiunte (`adding mod`); null per le non aggiunte
  version: string | null;    // da `Available mod`; null se non nota (D-81)
  status: 'attiva' | 'scartata' | 'non-caricata';  // R-32: scartata = il log dice perché
  discardReason: string | null;
  inSavegame: boolean | null;  // se il salvataggio è letto, vero o falso per ogni mod di `reports` (D-84); null = non letto
  counts: Record<Impact, number>;
}

export interface ConflictHint {
  kind: 'DUPLICATO' | 'FS22' | 'STACK_ALTRA_MOD' | 'RICHIESTA_ASSENTE' | 'NON_CARICATA_NEL_SALVATAGGIO' | 'SPECIALIZZAZIONE_DOPPIA';
  mods: string[];
  confidence: Confidence;
  detail: string;            // italiano
}

export interface LogAnalysis {
  analyzedAt: string;        // ISO
  file: { name: string; sizeBytes: number };
  session: {
    startedAt: string | null;
    enteredGameplayAt: string | null;
    lastSaveAt: string | null;
  };
  totals: Record<Impact, number> & { unclassified: number };
  noise: { pattern: string; lines: number; probableSource: string | null }[];
  mods: {
    presentCount: number;    // Available mod
    addedCount: number;      // adding mod, DLC compresi
    dlcCount: number;        // di cui con prefisso pdlc_
    reports: ModReport[];    // solo mod con messaggi, scartate o non caricate
  };
  groups: MessageGroup[];
  conflicts: ConflictHint[];
  savegameRead: boolean;     // false = salvataggio non letto: inSavegame è null e mancano RICHIESTA_ASSENTE e NON_CARICATA_NEL_SALVATAGGIO (D-84)
}
```

### 3.2 Endpoint

| Metodo e percorso | Input | Risposta OK | Errori | Requisiti |
|---|---|---|---|---|
| `POST /api/login` | `{ username: string; password: string }` | `204` + `Set-Cookie` | `401 INVALID_CREDENTIALS`, `429 TOO_MANY_ATTEMPTS` | R-01 |
| `POST /api/logout` | — | `204`, cookie cancellato | — | R-03 |
| `GET /api/session` | — | `200 { user: string; expiresAt: string }` | `401` | R-02 |
| `GET /api/status` | — | `200 StatusResponse` | `401`, `500 INTERNAL`, `502 FEED_UNAVAILABLE` | R-10…R-13, R-20 |
| `GET /api/mods` | — | `200 ModsResponse` | `401`, `500 INTERNAL`, `502 FEED_UNAVAILABLE`, a partita ferma anche `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT` (D-124) | R-30 |
| `GET /api/map` | — | `200 image/jpeg` | `401`, `502` | R-12 |
| `POST /api/log/analyze` | — | `200 LogAnalysis` | `401`, `429 COOLDOWN`, `502 GIANTS_LOGIN_FAILED`, `502 LOG_UNAVAILABLE`, `504 TIMEOUT` | R-14, R-31…R-33, R-40…R-43 |
| `POST /api/server/stop` | — | `204` | `401`, `403 FORBIDDEN_ORIGIN`, `403 COMMANDS_DISABLED`, `409 STATE_CONFLICT`, `429 COOLDOWN`, `502 FEED_UNAVAILABLE`, `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT` | R-44 |
| `POST /api/server/restart` | — | `204` | come `stop` | R-44 |
| `POST /api/server/start` | — | `204` | come `stop` | R-44 |
| `GET /api/server/start-settings` | — | `200 StartSettings` | `401`, `403 COMMANDS_DISABLED`, `409 STATE_CONFLICT`, `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT` | R-44 |
| `GET /api/mods/installed` | — | `200 InstalledModsResponse` | `401`, `403 COMMANDS_DISABLED`, `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT` | R-45 |
| `POST /api/mods/activate`, `POST /api/mods/deactivate` | `{ files: string[] }` (da 1 a 5) | `200 ModsActionResponse` | `400 INVALID_REQUEST`, `401`, `403 FORBIDDEN_ORIGIN`, `403 COMMANDS_DISABLED`, `409 STATE_CONFLICT`, `429 COOLDOWN`, `502 FEED_UNAVAILABLE`, `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT` | R-45 |
| `POST /api/mods/delete` | `{ file: string }` | `200 ModsActionResponse` | come `activate` | R-45 |
| `POST /api/mods/upload-token` | corpo del Blob (`HandleUploadBody`, solo `blob.generate-client-token`): `{ type, payload: { pathname, clientPayload, multipart } }` | `200 { type, clientToken }` | `400 INVALID_REQUEST`, `401`, `403 FORBIDDEN_ORIGIN`, `403 COMMANDS_DISABLED`, `503 UPLOAD_NOT_CONFIGURED`; senza attesa di 60 s, non contatta GIANTS | R-46, D-128 |
| `POST /api/mods/upload-forward` | `{ pathname: string }` (il percorso del Blob caricato) | `200 ModsActionResponse` (elenco riletto) | `400 INVALID_REQUEST`, `401`, `403 FORBIDDEN_ORIGIN`, `403 COMMANDS_DISABLED`, `409 STATE_CONFLICT` (partita non ferma, nome già presente), `429 COOLDOWN`, `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `503 UPLOAD_NOT_CONFIGURED`, `504 TIMEOUT` | R-46, D-128 |

Note:
- Con la sessione valida `/api/status` risponde 200 anche quando il feed non risponde: "Irraggiungibile" è uno stato valido, non un errore [R-10]. Risponde con un errore solo se il feed risponde ma non si può leggere (§4.4, D-54).
- `/api/mods` è separato da `/api/status` perché l'elenco delle mod (1001 voci, circa 150 KB) non serve a ogni refresh. Legge solo il feed: ogni errore del feed, anche timeout e rete, dà `502 FEED_UNAVAILABLE`; XML non valido o formato inatteso `500 INTERNAL`, come per `/api/status`; un feed senza partita dava `active: []` (D-77); dal D-124, in Production, la lista si legge allora dalla pagina Mod di GIANTS (mod e DLC con `Active = Yes`, `hash: null`) e un errore di quella lettura è un errore dell'Elenco, non una lista vuota. La pagina Mod lo chiede una volta all'apertura, senza polling (D-77), con un tempo massimo di 45 s. Lo chiede di nuovo solo uscendo da «Gestisci», se nel frattempo un'azione ha cambiato, o può aver cambiato, le mod attive (D-131).
- `/api/server/stop` e `/api/server/restart` (T-49) sono `POST` senza corpo, in `api/server/stop.ts` e `restart.ts`; il flusso comune sta in `server/command-handler.ts`: protezioni (§6.5) → stato riletto dal feed → login admin → comando. Rispondono `204`; un altro metodo dà `405`. Se il comando non è ammesso dallo stato, `409 STATE_CONFLICT` con il motivo in italiano; se il server non risponde in tempo, `504 TIMEOUT` con il testo «il comando potrebbe essere partito lo stesso» (P-09). Ogni errore ha testo fisso, senza indirizzo né credenziali (P-04) (D-114).
- `/api/server/start` (T-50, D-115) è un `POST` senza corpo, in `api/server/start.ts`, con lo stesso flusso ma con un passo in più: dopo il login legge la pagina iniziale GIANTS (§6.4, `homePage`) e manda i campi del form letti da lì. Pagina con Stop o Riavvia (partita già avviata) → `409 STATE_CONFLICT`; pagina di accesso → `502 GIANTS_LOGIN_FAILED`; form senza i campi attesi, con un campo sconosciuto o di forma diversa → `502 COMMAND_FAILED` «La pagina del server non ha le impostazioni attese: nessun comando inviato.», senza inviare nulla. Gli errori prima dell'invio dicono «nessun comando inviato»; dopo l'invio il timeout dice «potrebbe essere partito lo stesso» (P-09).
- `/api/server/start-settings` (T-50, D-115) è un `GET` in `api/server/start-settings.ts`: login, lettura della pagina iniziale, risposta `StartSettings` (slot, mappa, partita nuova sì/no, lingua, minuti del salvataggio automatico, pausa se vuota, crossplay). Non invia nulla a GIANTS, non legge il feed, non controlla `Origin` e non apre l'attesa di 60 s; richiede sessione e Production (`guardRead`, §6.5). Il testo viene dalla pagina: si ripulisce e si accorcia, e i soldi del salvataggio non passano. I suoi errori non parlano di comandi.
- Le rotte `/api/mods/installed|activate|deactivate|delete` (T-51, D-119) stanno tutte in `api/mods/[action].ts`, che legge la rotta dall'indirizzo e chiama `server/mod-handler.ts`: un altro metodo o un'altra azione dà `404`. `installed` è un `GET` di sola lettura (`guardRead`: sessione e Production, senza `Origin` né attesa): login, pagina Mod di GIANTS (§6.4, `modsPage`) e, in parallelo, il salvataggio dal feed; se il salvataggio non si legge, `savegameMods` è `null` e l'errore va solo nei log, senza segreti. Funziona anche a partita accesa; è il browser a offrire la gestione solo a partita ferma. Le azioni sono `POST` con corpo JSON: protezioni (§6.5, con l'attesa propria delle mod) → corpo → stato riletto dal feed, che deve essere «Partita ferma» (`409 STATE_CONFLICT` con il motivo di `modActionRefusal`) → login → pagina Mod, che deve confermare partita ferma, mod presenti, nessun blocco di GIANTS e stato di partenza giusto (altrimenti `409` senza inviare nulla) → comando → rilettura della pagina subito e dopo 3 e 5 s (al massimo 15 s dall'invio) finché mostra il risultato. Successo: `200` con l'elenco riletto, così il browser non rifà la richiesta da 5 MB. Un corpo illeggibile, con campi in più, con più di 5 file, con file ripetuti o con nomi fuori dal modello è `400 INVALID_REQUEST`. **Installa da ModHub** (T-52, D-120) è stato tolto: niente rotte `catalog` e `install` (D-127).
- `/api/log/analyze` è un `POST`, perché non è idempotente (consuma il cooldown). Errori (D-81): login rifiutato o pagina di accesso al posto dei log → `502 GIANTS_LOGIN_FAILED`; timeout → `504 TIMEOUT`; rete, stato HTTP, reindirizzamento, risposta troppo grande o pagina inattesa → `502 LOG_UNAVAILABLE`. Il salvataggio si legge dal feed web, in parallelo a login e pagina dei log; se non si legge (timeout, stato HTTP, XML non valido) l'analisi esce lo stesso, con `savegameRead: false` e l'errore nei log di Vercel, senza segreti (D-84).

---

## 4. Stati del server

### 4.1 Algoritmo (`core/status/derive-status.ts`)

Obiettivo: il minor numero di chiamate. Nel caso normale bastano feed e ping, in parallelo.

```
1. In parallelo: feed (timeout 5 s) e ping TCP (timeout 2 s).
2. Feed risponde con <Server name=… mapName=…> valorizzati
     ├─ numUsed ≥ 1 → IN_GIOCO
     └─ numUsed = 0 → IN_ATTESA (nota: "tempo di gioco in pausa")
3. Feed non risponde (timeout, rete) → IRRAGGIUNGIBILE
4. Feed risponde, ma senza partita (forma verificata l'11/12, V-1: `<Server>` senza attributi, otto slot vuoti, nessuna mod)
     → login GIANTS e lettura della pagina dei log (§6.4)
     ├─ log più recente in scrittura (logActive = 1) e senza "Entered Gameplay" → IN_AVVIO (+ avanzamento)
     └─ altrimenti → FERMA
```

- Il passo 4 non è realizzato: T-28 è chiuso senza farlo [D-105] e vale D-54 (un feed senza partita dà FERMA). Quello che segue sul passo 4 resta come ipotesi.
- Il passo 4 è l'unico che legge il log nel flusso di stato: costa un login e una pagina da meno di 1 MB. Il client lo ripete ogni 60 s in IN_AVVIO e rallenta a 120 s in FERMA, così il login non si ripete inutilmente [P-02, R-04].
- Un log di sessione pesa circa 0,7 MB (due campioni): si legge fino a 8 MB; se la risposta è più grande si interrompe e lo stato è FERMA, con la nota "avvio non verificabile".
- La regola `logActive = 1` al posto di "file modificato da meno di 3 minuti" è un'ipotesi da validare con V-1 e V-2. Tra l'avvio del processo e la creazione del nuovo file la pagina mostra ancora il log precedente, quindi per qualche secondo lo stato sarà FERMA.
- Quando la macchina intera si riavvia (dal pannello di Bisect) anche l'interfaccia GIANTS si ferma: lo stato è IRRAGGIUNGIBILE finché non torna su.

### 4.2 Avanzamento dell'avvio [R-10]

Calcolato sui marcatori osservati nei due log di Bisect (tempi dal nome del file; due soli avvii misurati):

| Marcatore | Fase | Tempo tipico | % mostrata |
|---|---|---|---|
| (file creato) | PROCESSO | 0:00 | 5 |
| `Starting multiplayer server game` / `Started network game` | RETE | +1:22 … +1:30 | 15 |
| `Info: Loading map:` | MAPPA | +1:35 … +1:46 | 20 → 90, interpolato sul tempo (circa 75 s tipici) |
| `Info: Entered Gameplay` | — | +2:48 … +3:03 | 100 → lo stato passa a IN_ATTESA o IN_GIOCO al refresh successivo |

- L'avvio dura circa 3 minuti; su VeryGames erano 11. `StartupPanel` mostra "avvio tipico 3 min".
- Il nome del file e i timestamp del log sono in UTC (V-13): per il tempo trascorso e per le ore mostrate si convertono in ISO con `SERVER_TIMEZONE`, e il browser le mostra nel proprio fuso (D-71).

### 4.3 Dati di contorno [R-11]

| Dato | Fonte nel caso normale | Nota |
|---|---|---|
| Acceso da | nome del log più recente, solo se il log è già stato letto (passo 4 o analisi) | altrimenti "—, disponibile dopo l'analisi del log" |
| Ultimo salvataggio | analisi del log | nel pannello Ultimo log, con l'ora dell'analisi (D-69) |
| Ping | TCP; se fallisce, tempo di risposta del feed (`method: 'feed'`) | [R-13] |
| Ultimo controllo | `checkedAt` | [R-05] |

### 4.4 Errori

| Situazione | Comportamento |
|---|---|
| Timeout del feed | stato IRRAGGIUNGIBILE; ping comunque riportato se TCP risponde (nota: "la macchina risponde, l'interfaccia web no") |
| XML del feed non valido o con un formato inatteso (`INVALID_XML`, `UNEXPECTED_FORMAT`) | `500 INTERNAL` con messaggio generico; il client mostra l'ultimo dato e il badge "non aggiornato" [R-05, D-54] |
| Il feed risponde con uno stato HTTP diverso da 2xx, un reindirizzamento o oltre 8 MB (`HTTP_STATUS`, `REDIRECT`, `TOO_LARGE`) | `502 FEED_UNAVAILABLE`, con il dettaglio solo nei log di Vercel; il client mostra l'ultimo dato e il badge "non aggiornato" [R-05, D-54] |
| Log non raggiungibile al passo 4 | stato FERMA, con la nota "avvio non verificabile: log non raggiungibile" |
| Login GIANTS rifiutato al passo 4 | stato FERMA, con la nota "avvio non verificabile: accesso al pannello rifiutato" |
| Env mancanti | `500 INTERNAL`, con il nome della variabile mancante solo nei log di Vercel, mai nella risposta [P-04] |

- Il passo 4 di §4.1 non legge il log: un feed senza partita dà FERMA, senza note (D-54; T-28 chiuso senza farlo, D-105).

---

## 5. Analisi del log

### 5.1 Pipeline (`core/log/analyze.ts`)

```
lettura (login GIANTS + pagina logs.html; in parallelo il salvataggio dal feed web) → testo → righe → tokenize → rumore → regole → attribuzione → aggregazione
                                                              └→ inventario mod → conflitti
```

1. **Lettura**: login GIANTS e richiesta della pagina `logs.html` (§6.4). `core/log/parse-log-page.ts` estrae il nome del file (`logFile`), `logActive` e il testo da `<div id="log_textarea">`, decodificando le entità HTML (`&amp;`, `&lt;`, …). Il testo, sotto 1 MB nei campioni, sta in memoria; il limite è 8 MB (§4.1) [R-40].
2. **Tokenize**: riconosce
   - `AAAA-MM-GG HH:mm:ss.SSS` all'inizio, che è opzionale (l'intestazione ne è senza);
   - il livello, con le forme `Error:`, `Warning:`, `Warning (…):`, `Error (…):`, `Info:`, `file.lua:N: Warning:` e `[TAG]`;
   - le righe rientrate `=file.lua:N funzione` dopo `LUA call stack:`, che vengono unite al messaggio precedente [R-41];
   - fine riga LF e CRLF (il file del server ha CRLF);
   - le righe di evento senza livello (`NOME joined the game`, `NOME left the game`, `NOME lost connection to the game`, `Game saved successfully`), che alimentano `session` e non i messaggi da spiegare [R-41].
3. **Rumore**: una riga senza livello che si ripete più di 1000 volte con lo stesso testo normalizzato (numeri → `N`) è rumore. Si conta, non si mostra. La probabile origine è la mod caricata o citata più vicina alla prima occorrenza, calcolata in `attribute.ts` (§5.2) [R-41, D-75].
   - Nei due log di Bisect nessuna riga senza livello supera 100 ripetizioni, quindi la soglia non scatta; resta per i log con rumore come `Current located pallets` (D-21).
4. **Regole**: lista ordinata `{ id, pattern: RegExp, title, explanation, action, impact }`. Vince la prima che corrisponde; senza corrispondenza il messaggio va in "non classificato" [R-41].
5. **Attribuzione**: vedi §5.2 [R-42].
6. **Aggregazione**: raggruppa per `(mod, regola, livello)` e conserva al massimo 3 esempi per gruppo, così la risposta resta sotto qualche centinaio di KB [R-43]. I messaggi senza regola si raggruppano anche per testo normalizzato (numeri → `N`, come per il rumore), così «Non classificati» mostra ogni tipo di messaggio da spiegare [R-41, D-81].
7. **Salvataggio e conflitti** (T-26, D-84): `server/sources/feed.ts` legge il `careerSavegame` con il codice del feed (richiesta verificata nel browser e dalla Preview di Vercel, V-10), `core/savegame/parse-savegame.ts` ne ricava le mod (nome, titolo, versione, `required`, hash; BOM e CRLF tollerati, un'altra pagina al posto del salvataggio è un errore) e `core/log/conflicts.ts` cerca i 6 indizi di §5.5 su inventario, messaggi attribuiti e salvataggio. Senza salvataggio `inSavegame` è `null`, mancano due indizi e `savegameRead` è falso [R-32, R-33].

### 5.2 Attribuzione alla mod [R-42]

| Ordine | Metodo | Pattern | Certezza |
|---|---|---|---|
| 1 | percorso | primo `/mods/([^/]+)/` con un nome valido nel testo del messaggio, righe di continuazione comprese (nei campioni `Z://home//profile//FS25-Profile/mods/…`) | certa |
| 2 | citazione | primo nome valido che compare come parola intera (lettere, cifre e `_`, come i nomi dei campioni); copre `'NOME.tipo'`, `in mod "NOME"`, `mod NOME` | certa |
| 3 | tag | il tag `[…]` del messaggio confrontato con i nomi delle mod, senza distinguere maiuscole e minuscole e ignorando `FS25_` da entrambe le parti; se due nomi danno lo stesso tag, il tag non attribuisce | certa |
| 4 | load-mod | ultima riga `Load mod: NOME` precedente, solo fra il primo e l'ultimo `Load mod:` del log: una riga `Load dlc:` chiude la finestra fino al `Load mod:` successivo | probabile |
| 5 | vicinanza | messaggi entro ±1 ms attribuiti con i metodi 1–3, escluse le righe d'inventario (`Available mod`, `Available dlc`, `adding mod`, `Load mod`, `Load dlc`); vale solo se indicano tutti la stessa mod | probabile |
| 6 | stack | prima voce `/mods/NOME/` con un nome valido nel call stack | probabile |

- Vince il primo metodo che trova una mod. Se nessuno la trova, il messaggio va a «Gioco / sconosciuta», con `mod`, `certainty` e `method` a `null` (§3.1, D-75).
- I nomi validi sono quelli dell'inventario (`Available mod`): si evitano falsi positivi su parole qualsiasi.
- Si attribuisce ogni messaggio del tokenizer; l'analisi (T-22) usa quelli da spiegare (§5.3).
- `attribute.ts` dà anche, per ogni messaggio, la mod che trova ciascun metodo preso da solo (`findClues`): serve a confrontare i metodi sui log (P-09) e all'indizio STACK_ALTRA_MOD (§5.5).
- Una riga `Load mod:` con un nome fuori dall'inventario non apre né chiude la finestra del metodo 4: nei campioni `Load mod: Screenshot Mode (v…) by …` sembra scritta dalla mod `FS25_ScreenshotMode` mentre si carica (titolo, versione e autore coincidono con l'inventario; il log non lo dice).
- La finestra del metodo 4 si chiude all'ultimo `Load mod:` perché dopo non si sa quando l'ultima mod ha finito: in entrambi i campioni seguono 440 `… is not available anymore` senza alcun nome, che andrebbero tutti all'ultima mod caricata [D-75].
- Le mod `pdlc_*` e quelle di GIANTS si mostrano come DLC.
- **Rumore** (§5.1, passo 3): la probabile origine è la mod della riga `Load mod:` o del messaggio attribuito con i metodi 1–3 (righe d'inventario escluse) più vicina, per numero di riga, alla prima ripetizione; a pari distanza vince quella che precede [D-75].
- **Misure sui due log** (messaggi da spiegare, 23:54 / 22:19): percorso 488 / 489, citazione 48 / 48, tag 0 / 0, load-mod 5 / 5, vicinanza 23 / 16, stack 4 / 4, «Gioco / sconosciuta» 541 / 563. Dove c'è anche un metodo certo, load-mod e vicinanza indicano sempre la stessa mod (load-mod 23 su 23 in entrambi; vicinanza 421 su 421 e 420 su 420). Lo stack no: le sue 4 attribuzioni vanno tutte a `FS25_Vehicle_Years`, che compare in tutti gli 11 call stack con una voce di mod di ciascun log, tutti dentro `loadSpecsFromXML`, e nell'unico caso confrontabile un metodo certo indica un'altra mod; resta l'ultimo metodo, «probabile», come vuole R-42 [D-75]. In entrambi i log 440 dei «Gioco / sconosciuta» sono `… is not available anymore` senza percorso, nome né stack: il log non dice di quale mod siano.

### 5.3 Regole (`core/log/rules.ts`) [R-41, D-74]

Le regole sono ricavate dai due log di Bisect del 28/10 (T-20). Le prime 14 righe erano già nel design; le 10 segnate «nuova» le ha aggiunte T-20, perché le prime 14 classificavano solo il 67,7% dei messaggi. Il numero è quello dei messaggi nel log delle 23:54 (in quello delle 22:19 cambia solo `traffic-spline`, 28).

| ID | Pattern (semplificato) | Titolo | Impatto | N. |
|---|---|---|---|---|
| `missing-title` | `Missing title in mod` | Mod senza titolo: non caricata | alto | 2 |
| `resource-not-found` | `Can't load resource '…'` | File mancante nella mod | alto | 5 |
| `unknown-specialization` | `unknown specialization` / `Could not find specialization` | Funzione del veicolo non trovata | alto | 6 |
| `spec-already-exists` | `Specialization '…' already exists` | Funzione registrata due volte | medio | 8 |
| `missing-l10n` | `No l10n file(s) found` | Traduzioni mancanti | basso | 2 |
| `perf-warning` | `Warning (performance)` | Avviso di prestazioni | basso | 42 |
| `deprecated-api` | `… is not available anymore` | Mod con script vecchio: funzione non più disponibile | medio | 440 |
| `duplicate-save-id` | `Duplicated saveId` | Identificatore di salvataggio ripetuto | medio | 80 |
| `xml-not-found` | `Failed to open xml file` | File XML non trovato | medio | 49 |
| `load-areas-missing` | `*** LOAD AREAS MISSING ***` (riga senza livello) | Area di carico mancante in un veicolo | medio | 4 |
| `backslash-path` | `backslash in filepath` | Percorso con barre rovesciate | basso | 50 |
| `duplicate-l10n` | `Duplicate l10n entry` | Testo tradotto ripetuto | basso | 41 |
| `traffic-spline` | `abrupt change of traffic spline direction` | Curva brusca nel traffico della mappa | basso | 14 |
| `distance-textures` | `Using too many distance textures` | Troppe texture a distanza | basso | 9 |
| `invalid-rgb-color` (nuova) | `Invalid rgb color '…'` | Colore scritto male nella mod | basso | 81 |
| `l10n-params` (nuova) | `Unable to insert parameters into text` | Testo tradotto con parametri sbagliati | basso | 41 |
| `xml-key-unsupported` (nuova) | `'…' is not supported anymore` | Voce XML non più supportata | basso | 41 |
| `config-not-defined` (nuova) | `Configuration name '…' is not defined` | Configurazione del veicolo non definita | medio | 34 |
| `config-index-missing` (nuova) | `Index '…' not defined for configuration` | Variante di configurazione mancante | medio | 24 |
| `unknown-brand` (nuova) | `'…' is an unknown brand!` | Marca sconosciuta | basso | 17 |
| `moving-part-distance` (nuova) | `No max. update distance set for isActiveDirty` | Parte mobile senza distanza di aggiornamento | basso | 13 |
| `material-template` (nuova) | `Material template '…' not defined` / `Unable to find material template` | Materiale non trovato | basso | 13 |
| `color-parse` (nuova) | `…ItemColor.lua:N: Warning: Failed to parse parameter '…' into the number` | Colore non leggibile | basso | 12 |
| `bale-unload-trigger` (nuova) | `does not have a BaleUnloadTrigger` | Punto di scarico senza scarico delle balle | basso | 10 |

- Passano dalle regole i messaggi `Error` e `Warning`, in tutte le forme di R-41, e in più le sole righe senza livello che una regola cerca di proposito (`unlevelled`: oggi solo `load-areas-missing`). I messaggi `Info` e le altre righe senza livello (`Available mod`, `adding mod`, …) non sono problemi da spiegare: non entrano né fra i classificati né in «Non classificati» [D-74].
- Vince la prima regola che corrisponde (§5.1, passo 4); nei due fixture nessun messaggio corrisponde a due regole.
- Copertura, misurata sui soli `Error` e `Warning`: 93,6% nel log delle 23:54 (1034 su 1105) e 93,5% in quello delle 22:19 (1048 su 1121). L'obiettivo della v1 è almeno l'80%; il resto finisce in «Non classificati», così si vede quali regole aggiungere. I casi con meno di 10 messaggi restano lì di proposito.
- `missing-title` ha `discards: true` e legge il nome della mod: è l'unico posto in cui si riconosce uno scarto, e l'inventario (§5.4) usa la stessa regola [D-74].

### 5.4 Inventario e mod scartate [R-30, R-32]

- **Presenti**: le righe `Available mod: (Hash: H) (Version: V) NOME`. La versione può contenere spazi, quindi il nome è l'ultimo token.
- **Aggiunte**: le righe `adding mod Titolo;versione;autore;NOME HASH`, DLC `pdlc_*` compresi (9 il 28/10, 7 il 10/11, su 11 `Available dlc`). Nome tecnico e hash sono gli ultimi due token; l'autore può contenere virgole, mentre un `;` dell'autore compare come spazio (confronto col feed per nome e hash).
- **Caricate**: le righe `Load mod: NOME`, ma contano solo i nomi dell'inventario: esistono righe `Load mod:` che non sono mod (nel campione `Load mod: Screenshot`).
- **Non aggiunte**: `Available mod` senza `adding mod` (14 il 28/10, 29 il 10/11). Sono **scartate** se il log dice perché, cioè se un loro messaggio corrisponde a una regola di §5.3 con `discards: true` (oggi solo `missing-title`, `Error: Missing title in mod NOME`), altrimenti **non caricate**; `inSavegame` dice se il salvataggio richiede la mod, per ogni mod di `reports` e non solo per le non aggiunte, e vale `null` se il salvataggio non è stato letto (F-SAVE letto durante l'analisi) [R-32, D-84].
- **Nessun doppio conteggio** [D-74]: il pattern dello scarto sta solo in `rules.ts`. Il messaggio conta una volta sola fra i messaggi (impatto alto) e lo stato «scartata» della mod viene dallo stesso messaggio, senza un secondo conteggio.

### 5.5 Conflitti [R-33, D-09]

| Tipo | Regola | Affidabilità |
|---|---|---|
| DUPLICATO | stesso hash con nomi diversi (`Available mod`) → alta; stesso titolo e autore con nomi diversi (`adding mod`) → media | alta / media |
| FS22 | nome che inizia con `FS22_` | media |
| STACK_ALTRA_MOD | Error o Warning attribuito con certezza ad A (percorso, nome o tag) con il percorso di B ≠ A in una voce del call stack | media |
| RICHIESTA_ASSENTE | `careerSavegame` `required="true"` non presente in `Available mod` né in `Available dlc` (F-SAVE si legge dal feed web durante l'analisi, V-10) | alta |
| NON_CARICATA_NEL_SALVATAGGIO | mod nel salvataggio, presente nel server, ma senza `adding mod` e senza motivo nel log (12 il 28/10 con campioni di momenti diversi; 0 il 10/11) | bassa |
| SPECIALIZZAZIONE_DOPPIA | `Specialization 'X' already exists for vehicle type 'A.tipo'` | bassa |

Come sono costruiti (`core/log/conflicts.ts`, T-26, D-84):
- **Granularità**: DUPLICATO uno per gruppo di mod; FS22, NON_CARICATA_NEL_SALVATAGGIO, RICHIESTA_ASSENTE e SPECIALIZZAZIONE_DOPPIA uno per mod; STACK_ALTRA_MOD uno per coppia (A, B), con `mods = [A, B]` e il numero di messaggi nel `detail`. Ordine: affidabilità (alta, media, bassa), poi tipo, poi nome della mod.
- **DUPLICATO** si ricava dal solo log (il salvataggio non ha l'autore): non conta i titoli vuoti né i DLC e il gruppo «stesso titolo» non si ripete se tutte le sue mod hanno già lo stesso hash. Sui due fixture: 0 per hash e 8 gruppi per titolo e autore.
- **STACK_ALTRA_MOD**: una mod che passa da molti caricamenti, come `FS25_Vehicle_Years` nei campioni (D-75), dà un indizio di passaggio. Il `detail` dice in quanti stack compare B, così l'indizio si legge con cautela (P-09). Sui fixture: 1 caso, `FS25_SLH_smallseries` con `FS25_Vehicle_Years`.
- **RICHIESTA_ASSENTE** non si calcola se il log non ha nessuna riga `Available mod` (inventario assente). Sui fixture: 0 (la mappa `FS25_Illschwang` c'è).
- **NON_CARICATA_NEL_SALVATAGGIO** riguarda solo le non caricate senza motivo, non le scartate. Sui fixture: 12 (salvataggio e log di momenti diversi, come in R-33).
- **SPECIALIZZAZIONE_DOPPIA**: la mod è la parte del tipo di veicolo prima del punto, solo se sta nell'inventario. Sui fixture: 4 mod e 8 messaggi.
- Senza salvataggio (`savegameRead` falso) mancano RICHIESTA_ASSENTE e NON_CARICATA_NEL_SALVATAGGIO; gli altri indizi restano.

---

## 6. Sicurezza

### 6.1 Autenticazione [R-01, R-02, R-03, P-05, D-03]

- **Password**: sta in chiaro in `AUTH_PASSWORD`, scelta e cambiata da Andrea sul pannello di Vercel (D-66). Deve avere almeno 8 caratteri, altrimenti `loadConfig` dà errore. Non ci sono hash né script.
- **Confronto**: username e password si confrontano sempre tutti e due, con `crypto.timingSafeEqual` sui digest SHA-256 (hanno la stessa lunghezza), per non rivelare dai tempi di risposta quale campo è sbagliato. La password è tra i valori nascosti da `redact()`.
- **Cookie di sessione**: `fs25_session`, con valore `base64url(payload).firma`, firma HMAC-SHA256 con `SESSION_SECRET` e payload `{ u, exp }`. È `HttpOnly; Secure; SameSite=Lax; Path=/` e dura 30 giorni.
- **Uscita**: il logout cancella il cookie. Non c'è revoca lato server: per invalidare tutte le sessioni si cambia `SESSION_SECRET`.

### 6.2 Limiti di frequenza

Senza storage condiviso [D-08] un contatore lato server non è affidabile. Per questo:

| Cosa | Meccanismo | Limite |
|---|---|---|
| Login | ritardo fisso di 1 s su ogni tentativo fallito, più un contatore in memoria per IP (best effort, 5 tentativi ogni 15 min). Opzionale: regola di rate limiting nel Firewall di Vercel, se inclusa nel piano Hobby (DA VERIFICARE) | [R-01] |
| Analizza log | cookie firmato `fs25_cooldown` con l'ora dell'ultima analisi (`Path=/api/log/analyze`, `Max-Age=60`): il server rifiuta con `429` e `retryAfterSec` se sono passati meno di 60 s. Ogni richiesta che arriva a GIANTS lo rinnova, anche se poi fallisce. Il client mostra il conto alla rovescia | [R-40, D-07, D-81] |
| Comandi (Ferma, Riavvia) | cookie firmato `fs25_command_cooldown` con l'ora dell'ultimo comando (`Path=/api/server`, `Max-Age=60`), diverso da quello dell'analisi: `429 COOLDOWN` con `retryAfterSec` se sono passati meno di 60 s. Ogni richiesta che arriva a GIANTS lo rinnova, anche se poi fallisce. Dopo un comando riuscito il client tiene i pulsanti spenti anche finché lo stato mostrato non cambia, al massimo 3 minuti | [R-44, D-112, D-114] |
| Mod (Attiva, Disattiva, Elimina, e l'inoltro dello zip `upload-forward`) | cookie firmato `fs25_mod_cooldown` con l'ora dell'ultima azione (`Path=/api/mods`, `Max-Age=60`), diverso da quelli di analisi e comandi: `429 COOLDOWN` con `retryAfterSec`. Si rinnova a ogni richiesta che arriva a GIANTS, tranne quando la pagina Mod fa rifiutare l'azione prima dell'invio (`409`, nulla cambiato). L'elenco (`GET /api/mods/installed`) non ha attesa. Il client scrive il conto alla rovescia nei pulsanti, dal clic | [R-45, D-109, D-119] |
| Status | il client non chiama più spesso di 60 s: anche "Aggiorna ora" resta disattivato per 60 s dopo ogni richiesta e mostra i secondi mancanti; nessun blocco lato server | [R-04, D-55] |

- Il cooldown vale per browser: chi cancella i cookie può aggirarlo. È accettabile per un sito con un solo utente (D-35), e lo registro come decisione (D-18).

### 6.3 Altro

- Header: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`. Sulle API li mette `server/http.ts` (CSP `default-src 'self'; img-src 'self' data:`); sulle pagine statiche li mette `vercel.json`, per tutto tranne `/api/`, con la CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://vercel.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` (D-87; `https://vercel.com` in `connect-src` è l'unico host in più, per il caricamento degli zip sul Blob: D-128).
- **CSP**: niente `unsafe-eval`; `'unsafe-inline'` solo per gli stili, che Angular inietta nei componenti. Per questo la build di produzione non inserisce il CSS critico in `index.html` (`optimization.styles.inlineCritical: false` in `angular.json`): lo script e lo stile inline non passerebbero. Il test `tests/vercel-headers.test.ts` controlla `vercel.json` e `angular.json`.
- I messaggi di errore e i log di Vercel non includono mai indirizzo del server, URL del feed, token o credenziali (nemmeno nella forma `password=…` di un indirizzo): un helper `redact()` li rimuove [P-04].

### 6.4 Accesso all'interfaccia GIANTS, lettura [P-12, D-36, R-40]

`server/sources/giants-web.ts` è l'unico modulo di lettura che usa le credenziali admin (le scritture stanno in `giants-control.ts`, §6.5). Non esporta una funzione generica "invia richiesta": ogni funzione costruisce la richiesta da un modello fisso.

| Richiesta ammessa | Metodo e percorso | Scopo |
|---|---|---|
| `login` | `GET index.html?login=true&username=…&password=…`, come il link del pannello: solo questi tre parametri, in quest'ordine, e nessun corpo (D-78) | ottenere la sessione admin |
| `logsPage` | `GET logs.html?lang=en` | pagina con il log Game più recente (e l'elenco dei file) |
| `homePage` | `GET index.html?lang=en`, senza parametri di login e senza corpo (T-50, D-115) | pagina iniziale con il form di avvio: i campi da rimandare con Avvia e le impostazioni da mostrare; legge solo i primi 256 KB |
| `modsPage` | `GET mods.html?lang=en`, senza parametri di login e senza corpo (T-51, D-119) | pagina Mod: elenco con attive e non attive, blocchi per dipendenza, partita online o no; si legge solo fino alla fine del form, il catalogo ModHub che segue (`<h2 id="newMods">`) no. Pesa circa 5 MB: timeout di 25 s e limite di 16 MB, non gli 8 s e 8 MB degli altri (V-19) |

- Il salvataggio non passa da qui: lo legge `server/sources/feed.ts` con il solo codice del feed, in `GET` e senza la sessione admin (T-26, D-84).
- Qualsiasi altro metodo o percorso fa lanciare un errore **prima** di aprire la connessione. Il testo `delete_log` non compare mai nel codice di produzione.
- Il client non segue reindirizzamenti verso un altro host. Timeout di 8 s per richiesta, risposta limitata a 8 MB.
- La password non finisce mai in log, errori o risposte (`redact()`). Il login la manda nell'indirizzo, come il link del pannello (D-78): quell'indirizzo non entra mai in un errore né in un log del sito. **Rischio accettato (D-78)**: resta nel log «Webserver» del server GIANTS.
- Se la risposta alla pagina dei log è invece la pagina di accesso, l'errore è `GIANTS_LOGIN_FAILED`.
- Il cookie di sessione GIANTS (`SessionID`, senza scadenza) vive solo nella memoria della funzione: mai nel browser, mai in un file. Si riusa finché risponde, altrimenti si rifà il login: dopo pochi minuti Vercel può usare un'altra istanza, quindi il riuso è solo un'ottimizzazione e ogni analisi deve saper fare login da sola (V-11, D-80). Gli accessi del sito non disturbano chi è nel pannello (V-11, D-80).
- **Rischio accettato (D-36)**: l'interfaccia è HTTP semplice, quindi utente e password viaggiano in chiaro dal sito al server, e l'account può fermare il server e cancellare i log. Se Davide ottiene da Bisect HTTPS o un utente con meno poteri, si passa a quello senza cambiare il resto.
- **Test** (`tests/giants-readonly.test.ts`): con `fetch` finto, ogni funzione esportata emette solo richieste della lista; un metodo o un percorso diverso viene rifiutato; una ricerca nel codice di produzione non trova `delete_log`.

### 6.5 Comandi di scrittura [P-12, D-108…D-112, D-117, D-118, R-44, R-45, R-46]

`server/sources/giants-control.ts` è l'unico modulo che scrive sull'interfaccia GIANTS. Riusa il login di §6.4 (D-78) e, come `giants-web.ts`, non esporta una funzione generica "invia richiesta": ogni funzione costruisce la richiesta da un modello fisso. Metodo sempre `POST`, stesso host, nessun reindirizzamento verso altri host, timeout e limite di risposta come §6.4.

| Funzione | Percorso e campi del corpo | Scopo |
|---|---|---|
| `stopServer` | `index.html?lang=en`: `stop_server=Stop` | ferma la partita [R-44] |
| `restartServer` | `index.html?lang=en`: `restart_server=Restart` | riavvia la partita [R-44] |
| `startServer` | `index.html?lang=en`: i campi del form letti dalla pagina (`game_name`, `admin_password`, `game_password`, `savegame`, `map_start`, `initialMoney`, `initialLoan`, `economicDifficulty`, `mp_language`, `auto_save_interval`, `stats_interval`, `pause_game_if_empty`, `crossplay_allowed`) rimandati invariati, poi `start_server=Start`. Come il browser: del menu vale l'opzione scelta, la casella parte solo se segnata, e `map_start`, `initialMoney`, `initialLoan`, `economicDifficulty` solo su uno slot vuoto («SAVEGAME n - Empty»). Ogni nome ha un modello stretto per il valore (nome della partita 1–100 caratteri, password 0–100, senza caratteri di controllo); un nome fuori lista, mancante o doppio, o un valore fuori modello, non parte. Nome e password della partita si rimandano com'erano e non escono mai da `startServer` (V-14, D-115, D-116) | avvia la partita [R-44] |
| `activateMods` | `index.html?lang=en`: `modactivate_<file>` per ogni mod (al massimo 5) e `activate_mods` | attiva [R-45] |
| `deactivateMods` | `index.html?lang=en`: `moddeactivate_<file>` per ogni mod (al massimo 5) e `deactivate_mods` | disattiva [R-45] |
| `deleteMod` | `mods.html?lang=en`: `deleteactive=<file>` oppure `deleteinactive=<file>` | elimina [R-45] |
| `uploadMod` | `mods.html?lang=en`: multipart con `file` e `file_upload=Upload`, a flusso con `Content-Length` calcolato (`formUpload` in `form-fetch.ts`, D-128), un solo file per volta (D-129) | carica uno zip, al massimo 1 GB [R-46] |

- **Il `POST` come lo manda Chrome e l'esito sulla pagina** (D-117, V-18): GIANTS risponde `303` a ogni `POST`, eseguito o no (log Webserver dell'11/12), quindi lo stato HTTP vale solo «GIANTS ha risposto». Gli header del comando sono quelli di un form premuto in Chrome: `Content-Type: application/x-www-form-urlencoded` (senza `;charset=UTF-8` di `fetch`), `Origin`, `Referer` (la pagina del form), `Accept`, `Accept-Language`, `User-Agent: Mozilla/5.0 (compatible; FS25-Monitor)` e il cookie di sessione. Ogni funzione restituisce una ricevuta (`status` e il solo percorso del rimando). `command-handler.ts` legge la pagina iniziale **prima** del comando (Ferma e Riavvia con «partita già ferma»: `409`, nessun comando) e, dopo Ferma e Avvia, la **rilegge** subito e dopo 2, 3 e 4 s (limite 11 s) finché mostra lo stato voluto; solo allora `204`. Altrimenti `502 COMMAND_FAILED`: «GIANTS ha risposto, ma la partita risulta ancora in corso (o ferma) dopo N secondi. Aspetta un minuto e guarda lo stato: se non è cambiato, riprova Ferma (o Avvia). Se non funziona nemmeno al secondo tentativo, fermala (o avviala) dal pannello di GIANTS.» Una lettura che fallisce vale «non ancora». Riavvia non ha un esito leggibile: solo la riga di log. Una riga di log per comando (stato, percorso del rimando, cosa ha mostrato la pagina), mai indirizzi né credenziali.
- Fuori lista, e quindi rifiutato **prima** di aprire la connessione: qualsiasi altro metodo, percorso o campo. In particolare `save_settings` e `delete_log`: il testo `delete_log` non compare mai nel codice di produzione.
- **Le rotte delle mod** (T-51, D-119) passano da `server/mod-handler.ts`, chiamato dall'unica funzione `api/mods/[action].ts`: `api/` ha 12 funzioni, il massimo di Hobby (`tests/api/function-limit.test.ts`). Le rotte `upload-token` e `upload-forward` dello zip (T-53, D-128) entrano nella stessa funzione, non in file nuovi. Elimina sceglie `deleteactive` o `deleteinactive` secondo lo stato letto dalla pagina; Attiva e Disattiva mandano i soli campi `modactivate_<file>` o `moddeactivate_<file>` e il pulsante, mai `save_settings`.
- Il nome del file di una mod (`<file>`) e l'id si validano con un modello stretto (lettere, cifre, `_`, `-`, `.`, niente `/` né `..`) prima di costruire il corpo.
- **Protezioni** (D-112), in `server/guards.ts`, applicate dagli endpoint di scrittura prima di toccare GIANTS:
  1. solo `POST`, sessione valida, `Origin` uguale a quello del sito (altrimenti 403). Le letture preparatorie di un comando (`GET /api/server/start-settings`) passano da `guardRead`: solo `GET`, sessione e Production, senza `Origin` né attesa, perché non scrivono nulla;
  2. solo in Production: Preview e locale rifiutano ogni comando (`COMMANDS_DISABLED`) e l'interfaccia disattiva i pulsanti;
  3. stato riletto subito prima di agire: per Ferma e Riavvia dal feed, lo stesso di `/api/status` e con lo stesso ritardo massimo di 60 s; con Avvia anche dalla pagina GIANTS, che serve per i campi del form (D-114, D-115): se mostra Stop o Riavvia la partita è già avviata e Avvia si rifiuta. Un'azione incoerente con la tabella di R-44 si rifiuta, e le azioni sulle mod richiedono «Partita ferma» (R-45);
  4. una sola azione al minuto, con un cookie firmato come D-18 (60 s). Le azioni sulle mod hanno un cookie loro, `fs25_mod_cooldown` (`Path=/api/mods`, 60 s): un'azione sulle mod non blocca Ferma e viceversa. Parte dopo ogni contatto con GIANTS, tranne quando la pagina fa rifiutare l'azione prima dell'invio (D-119);
  5. nessun tentativo automatico dopo un errore: l'errore si mostra in italiano, senza credenziali né indirizzo (`redact()`, P-04).
- **Zip con Vercel Blob privato** (D-110, D-128, D-129, R-46): il browser carica sul Blob privato e la funzione inoltra a GIANTS. Libreria `@vercel/blob` 3.0.
  1. **Controlli nel browser**: estensione `.zip`, nome secondo `MOD_FILE_PATTERN`, peso entro il limite (1 GB), nome non presente nell'elenco di «Gestisci».
  2. **`POST /api/mods/upload-token`**: `handleUpload()` con le protezioni di D-112 (sessione, `Origin`, Production) senza l'attesa di 60 s e senza contattare GIANTS. Accetta solo l'evento `blob.generate-client-token` (ogni altro è `400`). Il percorso è `mod-upload/<uuid>/<nome>.zip`, con `<uuid>` nel formato di un UUID e il nome secondo `MOD_FILE_PATTERN`. Il token ammette solo `application/zip`, `maximumSizeInBytes` al limite, `allowOverwrite` falso, `ttlDays` 1 (rete di sicurezza: il Blob sparisce da solo anche se la funzione muore). Nessun `onUploadCompleted`: Vercel non richiama il sito, che alla richiamata non avrebbe la sessione.
  3. **Caricamento**: `upload(pathname, file, { access: 'private', multipart: true, contentType: 'application/zip', handleUploadUrl: '/api/mods/upload-token', onUploadProgress })`, a pezzi da 8 MB direttamente al Blob (la funzione non vede i byte, quindi nessun limite di 4,5 MB). Il browser parla con `https://vercel.com/api/blob`: `vercel.json` aggiunge `https://vercel.com` a `connect-src` (V-17).
  4. **`POST /api/mods/upload-forward`** `{ pathname }`: `guardCommand` con l'attesa delle mod; il percorso deve avere la forma di cui sopra; stato dal feed «Partita ferma»; login e pagina Mod, che deve confermare partita ferma e **nome assente** (maiuscole ignorate: altrimenti `409`, nulla inviato); `head()` per il peso (oltre il limite: `400`); `get()` a flusso; i primi quattro byte devono essere `PK\x03\x04`; invio con `uploadMod` (`formUpload`) entro 260 s (`AbortSignal`), lasciando 40 s alla verifica e alla pulizia di una funzione da 300 s (`maxDuration` in `vercel.json`); rilettura della pagina Mod subito e dopo 3, 5 e 10 s finché il file compare tra le non attive (D-117: il `303` di GIANTS non prova nulla), ma non oltre 290 s dall'inizio (D-131); `del()` del Blob in `finally`, al massimo 8 s, anche in caso di errore e anche quando l'attesa di 60 s rifiuta la richiesta (`429`, D-131). Successo: `200` con l'elenco riletto. Se il tempo finisce o l'esito non si legge, il messaggio dice di aggiornare l'elenco e, se il file c'è ma sembra incompleto, di eliminarlo da «Gestisci» (la pagina dà il peso solo arrotondato: non si può provare).
  5. **Variabile** `BLOB_READ_WRITE_TOKEN` (§8): la legge la libreria; in `loadConfig()` è facoltativa, e se manca le due rotte rispondono `503 UPLOAD_NOT_CONFIGURED` e il resto del sito non cambia. Mai nei log, negli errori o nel repo (P-04).
  6. **Quote Hobby**: 1 GB di storage (media mensile), 10 GB di trasferimento (la lettura del Blob conta), 2.000 operazioni avanzate al mese: uno zip da 1 GB ne usa circa 131 (avvio, 128 pezzi da 8 MB, fine, scadenza), uno da 100 MB circa 15. Oltre quota Blob si blocca 30 giorni, senza addebito. 260 s per 1 GB richiedono almeno 3,9 MB/s verso GIANTS: la velocità reale e il limite che ne segue si decidono dopo V-17.
- **Rischio accettato (D-36 e D-112)**: l'interfaccia resta HTTP semplice e ora la sessione del sito può fermare la partita; la sessione di 30 giorni con dialogo di conferma è mitigata da `Origin`, Production, stato riletto e cooldown.
- **Il trasporto dei comandi** (D-118, V-18): Ferma, Riavvia e Avvia partono con `formFetch` (`server/sources/form-fetch.ts`, `node:http`/`node:https`) e non con `fetch`, perché undici scrive i nomi degli header in minuscolo (`content-length`, `host`) e il webserver di GIANTS li cerca con le maiuscole esatte. Nomi con la maiuscola iniziale e ordine di Chrome (`Host`, `Connection: keep-alive`, `Content-Length`, `Cache-Control`, `Upgrade-Insecure-Requests`, `Origin`, `Content-Type`, `User-Agent`, `Accept`, `Referer`, `Accept-Language`, `Cookie`), intestazioni e corpo in un solo invio, una connessione per richiesta, nessun reindirizzamento seguito. È solo trasporto: indirizzo, metodo e corpo restano quelli della lista chiusa, controllati prima (P-12). Login e letture restano con `fetch`. La ricevuta ha anche `xStatus` (numero del parametro `x-status` del rimando: Chrome ottiene `-2` quando GIANTS esegue Stop) e la riga di log dice «x-status N» o «senza x-status».
- **Test** (`tests/giants-control.test.ts`): con `fetch` finto, ogni funzione emette solo richieste della lista, con il corpo atteso e sempre `POST`; `startServer` non invia nulla se mancano i campi; nomi non validi, metodi e percorsi diversi vengono rifiutati; `save_settings` e `delete_log` non compaiono nel codice di produzione. `tests/server/guards.test.ts`: `Origin`, Production e cooldown; `tests/api/server-commands.test.ts`: stato incoerente, errori e risposte, lettura della pagina prima e dopo il comando (D-117); `tests/giants-control.test.ts`: header del `POST` e ricevuta; `tests/form-fetch.test.ts`: byte veri su un socket locale (nomi con le maiuscole, ordine, un solo invio, risposta 303) e collegamento dei comandi a `formFetch`.

---

## 7. Cache

| Livello | Cosa | Durata | Note |
|---|---|---|---|
| Browser (HTTP) | `/api/map` | `private, max-age=300` | [R-12] |
| Browser (memoria, signals) | ultimo `StatusResponse` | fino al refresh successivo | usato per "non aggiornato" [R-05] |
| Browser (`sessionStorage`) | ultima `LogAnalysis` | finché la scheda resta aperta | evita di rifare l'analisi cambiando pagina [R-14] |
| Funzione (memoria) | immagine della mappa; la sessione GIANTS non si riusa: ogni analisi rifà il login (D-81) | 300 s | best effort: Vercel può riusare l'istanza oppure no |
| Condivisa tra utenti | — | — | esclusa nella v1 [D-08] |

---

## 8. Configurazione (variabili d'ambiente)

| Variabile | Esempio (in `.env.example`, senza valori reali) |
|---|---|
| `GIANTS_BASE_URL` | indirizzo e porta dell'interfaccia web GIANTS, per feed, mappa, salvataggio e log (era `FEED_BASE_URL`) |
| `FEED_TOKEN` | codice del feed |
| `GIANTS_WEB_USER`, `GIANTS_WEB_PASSWORD` | account admin dell'interfaccia GIANTS, solo per la pagina dei log (D-36, §6.4) |
| `GAME_HOST`, `GAME_PORT` | host e porta di gioco, per il ping |
| `AUTH_USER`, `AUTH_PASSWORD`, `SESSION_SECRET` | `AUTH_PASSWORD`: password di accesso in chiaro, almeno 8 caratteri (D-66) |
| `BLOB_READ_WRITE_TOKEN` | token dello store Vercel Blob privato, solo per gli zip (D-110, D-128, §6.5); facoltativo in `loadConfig()`: se manca, solo le rotte dello zip rispondono `UPLOAD_NOT_CONFIGURED`; solo nelle env di Vercel, mai nel repo [P-04] |
| `SERVER_TIMEZONE` | `UTC` (fuso dei timestamp e del nome del file del log, V-13) |

Niente variabili per FTP o SFTP (D-37). Nessun valore di questa tabella, indirizzo e porte compresi, è scritto nelle specs o nel codice [P-04].

`server/config.ts` le valida tutte all'avvio della funzione con un piccolo schema scritto a mano, senza librerie [D-12, P-04].

---

## 9. Frontend

### 9.1 Pagine e routing [R-06]

| Rotta | Pagina | Dati |
|---|---|---|
| `/login` | Login | `POST /api/login` |
| `/` | Home (dashboard, §9.6) | `status`, `map`, analisi in `sessionStorage` |
| `/utenti` | Utenti online | `status` |
| `/mod` | Mod | `mods` + analisi; la scheda aperta sta nella query string, es. `/mod?scheda=problemi` (D-100). Con «Gestisci» anche `mods/installed` e le azioni (D-119) |
| `/log` | Log | analisi (con filtro per mod da query string, es. `/log?mod=FS25_Crai2`, allineato al menu dei filtri; D-83) |

- Le rotte tranne `/login` sono protette da un `authGuard` [R-02].
- Un interceptor HTTP gestisce i `401`, rimandando a `/login` [R-02].

### 9.2 Componenti principali

Tutti i componenti sono `standalone` e scritti in HTML e CSS nostri [D-29, D-28].

| Componente | Responsabilità | Requisiti |
|---|---|---|
| `AppShell` | struttura della pagina: sidebar, topbar e area dei contenuti (`<router-outlet>`) [D-30] | R-06 |
| `Sidebar` | logo, 4 voci con icona, voce attiva evidenziata; sotto i 900 px diventa un `<dialog>` aperto dalla topbar | R-06 |
| `Topbar` | titolo della pagina, `FreshnessBadge`, pulsante "Aggiorna ora", "Esci", pulsante del menu su telefono | R-03, R-05, R-06 |
| `KpiCard` | indicatore della riga: etichetta, valore grande, riga di supporto, icona | R-10…R-14 |
| `StatusKpi` | indicatore dello stato del server: icona, etichetta e colore per stato (§9.4) | R-10, R-11 |
| `Panel` | contenitore dei pannelli della griglia: titolo, azioni, corpo | — |
| `StartupPanel` | avanzamento dell'avvio: barra, fase, tempo trascorso; visibile solo in `IN_AVVIO` | R-10 |
| `ServerSummary` | pannello "Mappa": immagine a tutta larghezza e, sotto il sottotitolo "Partita", nome, mappa e versione [D-67] | R-12 |
| `PingBadge` | ms e metodo | R-13 |
| `CountUp` | numero che sale fino al valore (§9.8) | R-14 |
| `StatusDetails` | dettagli dello stato a tutto schermo, aperti dalla scheda «Stato» (§9.8) | R-10, R-11 |
| `Tractor` | disegno del trattore nella scheda «Stato» in «In gioco» (§9.8) | R-10 |
| `FreshnessBadge` | "aggiornato alle HH:mm" / "non aggiornato" | R-05 |
| `ChartCanvas` | disegna un grafico Chart.js a partire da una configurazione (§9.7) | R-14 |
| `LogSummaryPanel` | pannello "Ultimo log": pulsante di analisi, riga dell'analisi, totali per impatto (grafico), 3 mod peggiori (grafico), 3 problemi più frequenti, link al Log [D-69] | R-14 |
| `AnalyzeButton` | cooldown, conto alla rovescia, avanzamento | R-40 |
| `PlayerList` | nella pagina Utenti online, per ogni giocatore: nome, badge Admin, "connesso da X min", veicolo, livelli, AI; intestazione "N su M slot" e slot liberi [D-68] | R-20 |
| `ModTabs` | schede della pagina Mod (Elenco, Problemi, Conflitti, Non aggiunte) con il loro numero, agganciate sotto la topbar; frecce, Inizio e Fine da tastiera [D-99]; la scheda aperta sta nell'indirizzo [D-100]; sotto i 600 px nome sopra e numero sotto, con «Escluse» per «Non aggiunte», da 600 px nome e numero nel pallino sulla stessa riga [D-101]; durante il passaggio la barra è elastica [D-103] | R-30…R-33 |
| `TabPager` | le sezioni delle schede scorrono affiancate e col dito si trascinano; mostra una sezione alla volta e porta la nuova in cima [D-103] | R-30…R-33 |
| `ModTable` | tabella HTML con ricerca e filtri attive / non caricate / scartate; le ultime due vengono dall'analisi [D-77]; i numeri dei filtri seguono la ricerca [D-99] | R-30 |
| `ModManage`, `ModManageDialog` | «Gestisci» (R-45, D-119): al posto della tabella, l'elenco letto da GIANTS con ricerca, chip Tutte / Attive / Non attive, caselle (al massimo 5), cestino su ogni riga, lucchetto con «Serve a: …» sulle mod richieste da altre, barra in fondo con «Disattiva (n)», «Attiva (n)» e «Deseleziona», e l'attesa di 60 s scritta nei pulsanti; il dialogo centrato elenca le mod, dice che la partita è ferma, mette in evidenza le mod del salvataggio e resta aperto fino all'esito. Il pulsante «Gestisci» sta nell'intestazione di `ModTable` solo in Production e a partita ferma con dato fresco, altrimenti c'è il motivo scritto (`manageAvailability` in `mod-manage-view.ts`). Lo stato sta in `ModManageStore`, fornito da `AppShell` come `CommandStore` | R-45 |
| `ModUploadDialog` | «Carica zip» (R-46, D-128, D-129): pulsante nell'intestazione di «Gestisci», accanto a «Fine», con le stesse condizioni (Production, partita ferma, dato fresco) e l'attesa di 60 s dopo il caricamento. Il selettore prende un solo `.zip`; il dialogo centrato mostra nome e peso, tre controlli (nome ammesso e assente dall'elenco, sotto il limite, partita ferma), l'avviso «resta non attiva», «Annulla» e «Carica», e resta aperto fino all'esito. Fase 1 «Caricato sul sito» con la percentuale vera (`onUploadProgress`); fase 2 «Invio a GIANTS» con una barra senza percentuale e i secondi trascorsi su 260 al massimo; dice di tenere aperta la pagina e, se si interrompe, di aggiornare l'elenco. Il client aspetta `upload-forward` fino a 300 s. Lo stato sta in `ModManageStore` (D-119) | R-46 |
| `ModIssues`, `ModDiscarded`, `ModConflicts` | liste ordinate per impatto o affidabilità, ognuna con la sua ricerca; `ModIssues` ha anche il filtro «Impatto» [D-99]; `ModDiscarded` separa le scartate con motivo dalle non caricate e avvisa se il salvataggio le richiede | R-31…R-33 |
| `FilterChips`, `SearchField` | filtri a chip (radio nativi) con il numero accanto [D-99] e campo di ricerca di Material 3 [D-100] | R-30, R-43 |
| `Log` | pagina Log: legge l'analisi dallo store e il parametro `?mod=`; senza analisi dice di usare «Analizza log» nella Home [D-83] | R-41…R-43 |
| `LogFilters`, `LogGroupList` | filtri (mod, impatto con «Non classificati», livello, ricerca; i numeri di «Impatto» seguono gli altri tre [D-99]; il menu «Mod» elenca le mod che passano ricerca, impatto e livello, con i loro numeri [D-100]); gruppi per mod e poi per regola, espandibili con `<details>`, con spiegazione, «Cosa fare», esempi e call stack [D-83] | R-41…R-43 |
| `Toast` | avvisi temporanei (es. errore di rete), con `role="status"`: compare a ogni aggiornamento fallito e si chiude dopo 8 s o con ✕ [D-55] | R-05 |
| `Icon` | icona SVG inline scelta per nome | — |

### 9.3 Stato

- `StatusStore` è un servizio con signals: `status`, `lastError`, `isStale`. Fa polling ogni 60 s (anche nello stato FERMA: i 120 s di §4.1 erano di T-28, chiuso senza farlo, D-105) solo con `document.visibilityState === 'visible'`, e quando la scheda torna visibile richiama subito l'API se l'ultima richiesta ha più di 60 s [R-04, D-55]. È fornito dalla `AppShell`, quindi dopo il logout il polling si ferma [D-55]. Ogni richiesta si interrompe dopo 15 s e conta come un errore (Toast e «non aggiornato»), così un blocco della rete del browser non ferma il polling [D-56].
- `AnalysisStore` (`core/analysis-store.ts`) gestisce `analysis`, `error`, `loading` e il conto alla rovescia di 60 s (`cooldownSec`), e salva l'analisi in `sessionStorage` [R-14, R-40]. Come lo `StatusStore` è fornito dalla `AppShell`: Home e Mod leggono la stessa analisi e, quando la shell si chiude (logout o 401), l'analisi salvata si cancella; ricaricando la pagina resta. La richiesta si annulla dopo 30 s; un `429` fa ripartire il conto dai `retryAfterSec` del server e non è un errore [D-82].
- Non serve una libreria di stato: signals e servizi bastano per 5 pagine. Il concetto è vicino a un service con `$scope` condiviso in AngularJS, ma reattivo [D-28].

### 9.4 Stato del server: primo indicatore della riga [D-31]

`StatusKpi` è il primo indicatore della riga della Home (§9.6). Mostra:
- icona ed etichetta dello stato: "In gioco", "In attesa di giocatori", "In avvio", "Partita ferma", "Irraggiungibile";
- un punto e un bordo del colore dello stato (`--status-*`, §9.5);
- una riga di supporto: in gioco solo "Acceso alle HH:mm", quando l'ora è nota (in M1 l'API non la dà: §4.3, D-67); dopo un'analisi, se l'API non la dà e il server è acceso (in gioco o in attesa), l'ora viene da `session.startedAt` e il testo dice da quale analisi: "Acceso alle 12:44 · da analisi delle 21:10" [R-11, D-82]; negli altri stati la nota dell'API o il testo dello stato, per esempio "Il server risponde, ma la partita non è avviata", seguiti da "Acceso alle HH:mm" se noto [R-11, D-57, D-67]. Il numero dei giocatori non si scrive qui: sta nell'indicatore "Giocatori";
- "Salvato alle …" non sta più qui: compare nel pannello Ultimo log [D-69].

Durante l'avvio compare sotto la riga lo `StartupPanel`, a tutta larghezza: barra di avanzamento determinata (un `<div role="progressbar">` con `aria-valuenow`), fase, percentuale, tempo trascorso e "avvio tipico 3 min" [R-10]. È l'unico resto del vecchio "ciclo di vita" (variante B).

| Stato | Colore | Icona |
|---|---|---|
| `IN_GIOCO` | `--status-playing` | play |
| `IN_ATTESA` | `--status-waiting` | pausa |
| `IN_AVVIO` | `--status-starting` | sincronizzazione |
| `FERMA` | `--status-stopped` | stop |
| `IRRAGGIUNGIBILE` | `--status-unreachable` | antenna barrata |

Il colore non è mai l'unico indicatore: ogni stato ha anche icona ed etichetta [P-08].

**Comandi della partita e delle mod [D-111, D-115, R-44, R-45]**: i pulsanti Avvia, Ferma e Riavvia stanno nella schermata «Stato del server» (i dettagli a tutto schermo che si aprono dalla scheda Stato, in una scheda «Comandi della partita») e si mostrano secondo la tabella di R-44: dove lo stato non ammette comandi non ci sono pulsanti ma il motivo scritto; dopo un comando riuscito restano spenti finché lo stato cambia, al massimo 3 minuti (D-114); a partita ferma c'è il solo Avvia, pieno e a tutta larghezza, e dopo l'invio un riquadro «Avvio richiesto m:ss fa» con il tempo trascorso (D-115); attiva, disattiva, elimina e installa stanno nella pagina Mod. Ogni azione apre un dialogo semplice (2A) con giocatori online e ora dell'ultimo salvataggio (per le mod, l'elenco di quelle usate dal salvataggio in evidenza); in Preview e in locale i pulsanti sono disattivati con la spiegazione. Il dialogo di Avvia ha in più il riepilogo «Impostazioni lette ora da GIANTS» (2B, D-115) e non avvisa dei progressi non salvati: la partita è ferma. L'aspetto dei pulsanti e del dialogo è una scelta di design: prima del codice si prepara l'artefatto con le proposte (D-98).

### 9.5 Stile [D-29, D-94, D-11]

- **CSS puro** [D-29]: un file `nome.css` per componente (incapsulamento predefinito di Angular) [D-40], più `src/styles/tokens.css` (variabili) e `src/styles/base.css` (reset, tipografia, classi comuni `.card`, `.badge`, `.btn`). Niente SCSS, niente Tailwind, niente libreria di componenti.
- **Tema** [D-11]: i valori scuri sono la base in `:root`; sotto `@media (prefers-color-scheme: light)` si ridefiniscono quelli chiari, con `color-scheme: dark light`. Nessun interruttore manuale. Nei componenti non si scrive mai un colore: solo `var(--…)`.
- **Aspetto** [D-94]: Material Design 3 applicato nel nostro CSS: card con bordo di 1 px, pulsanti a pillola con contorno (pieno il principale), strato di stato al passaggio e alla pressione, voce attiva del menu a pillola.
- **Spazi e forme**: scala `--space-1…6` (4, 8, 12, 16, 24, 32 px); `--radius` 12 px per card e pannelli, `--radius-sm` 8 px per badge e chip, `--radius-field` 4 px per i campi (alti 44 px, D-95), a contorno con l'etichetta che sale sul bordo (classe `.text-field`, D-100); pulsanti alti 40 px con area di tocco di 48 px.
- **Tipografia** [D-94, D-99]: Roboto se il dispositivo lo ha, altrimenti il font di sistema, quindi nessun file da scaricare. Scala di Material Design 3, un token `--type-…` per ruolo, usato con `font: var(--type-…)`; nei componenti non si scrive mai una misura del testo (lo controlla `tests/styles/tokens.test.ts`). I campi di testo restano a 16 px, altrimenti iPhone ingrandisce la pagina. Numeri con `font-variant-numeric: tabular-nums`.

| Token | Misura (px) | Peso | Uso |
|---|---|---|---|
| `--type-page-title` | 22/28 | 400 | titolo di pagina (topbar) e del dettaglio a tutto schermo |
| `--type-section-title` | 22/28 | 500 | titolo di un pannello |
| `--type-item` | 16/24 | 500 | sottotitolo e nome di un elemento (mod, giocatore, gruppo) |
| `--type-body` | 16/24 | 400 | testo e campi |
| `--type-label` | 14/20 | 500 | etichette di campi e filtri, intestazioni di tabella, chip, pulsanti, schede |
| `--type-support` | 14/20 | 400 | testo secondario |
| `--type-caption` | 12/16 | 500 | badge e note piccole |
| `--type-field-label` | 12/16 | 400 | etichetta salita sul bordo di un campo (D-100) |
| `--type-code` | 13/20 | 400 | testo del log (carattere a spaziatura fissa) |
| `--type-number-small`, `--type-number`, `--type-number-large` | 20/28, 24/32, 28/36 | 400, 400, 500 | numeri e stato negli indicatori e nei grafici |
- **Icone**: una quindicina di SVG inline scritti da noi nel componente `Icon`; niente font di icone né librerie.
- **Layout**: mobile-first con CSS Grid, media query e container query; il CDK di Angular non serve.

Token di colore [D-94]: ruoli di Material Design 3 esportati da Material Theme Builder (sorgente `#166534`); blu e giallo dalle tavolozze di `@angular/material`. Ogni colore di testo e di stato ha almeno 4,5:1 su `--bg`, `--surface` e `--surface-raised` in entrambi i temi (P-08): lo controlla `tests/styles/tokens.test.ts`.

| Token | Scuro | Chiaro | Uso (ruolo M3) |
|---|---|---|---|
| `--bg`, `--surface` | `#101510` | `#f6fbf3` | sfondo e card (surface) |
| `--surface-raised` | `#1c211c` | `#ebefe7` | topbar, hover, intestazioni (surface container) |
| `--border` | `#414941` | `#c1c9be` | bordi decorativi (outline variant) |
| `--outline` | `#8b938a` | `#717970` | bordi di pulsanti e campi (outline) |
| `--text` | `#dfe4dc` | `#181d18` | testo (on surface) |
| `--text-muted` | `#c1c9be` | `#414941` | testo secondario e pulsanti spenti (on surface variant) |
| `--accent` | `#99d4a3` | `#326941` | pulsanti, voce attiva (primary) |
| `--accent-on` | `#003918` | `#ffffff` | testo sul pulsante pieno (on primary) |
| `--secondary-container` | `#394b3b` | `#d3e8d2` | voce attiva del menu, binario di avanzamento, pallino dei numeri nelle schede (D-101) |
| `--on-secondary-container` | `#d3e8d2` | `#394b3b` | testo sopra il precedente |
| `--status-playing` | = `--accent` | = `--accent` | In gioco |
| `--status-waiting` | `#bec2ff` | `#343dff` | In attesa |
| `--status-starting` | `#cdcd00` | `#626200` | In avvio |
| `--status-stopped` | = `--text-muted` | = `--text-muted` | Partita ferma |
| `--status-unreachable` | `#ffb4ab` | `#ba1a1a` | Irraggiungibile (error) |
| `--impact-high` | = `--status-unreachable` | = `--status-unreachable` | impatto alto |
| `--impact-medium` | = `--status-starting` | = `--status-starting` | impatto medio |
| `--impact-low` | = `--status-waiting` | = `--status-waiting` | impatto basso |

Al posto dei componenti di Material si usa HTML nativo, che è già accessibile:

| Prima (Material) | Ora |
|---|---|
| `mat-sidenav`, `mat-toolbar` | `Sidebar` e `Topbar` nostre; su telefono `<dialog>` |
| `mat-card`, `mat-chip`, `mat-list` | classi `.card`, `.badge` e liste `<ul>` |
| `mat-table` | `<table>` con CSS; sotto i 600 px ogni riga diventa un blocco, senza scroll orizzontale (D-77) |
| `mat-expansion-panel` | `<details>` e `<summary>` |
| `mat-form-field`, `mat-button` | `<input>` con `<label>` e `<button>` con la classe `.btn` |
| `mat-progress-bar` | `<div role="progressbar">` |
| `mat-snack-bar` | `Toast` con `role="status"` |

### 9.6 Layout della dashboard [D-30]

Schermo largo (da 900 px in su):

```
┌──────────┬───────────────────────────────────────────────────────────────┐
│ FS25     │ Home                        ● aggiornato alle 21:22   ⟳  Esci │
│ Monitor  ├───────────────────────────────────────────────────────────────┤
│          │ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐        │
│ ▌ Home   │ │ Stato  │ │Giocat. │ │ Ping   │ │ Mod    │ │Errori  │  riga  │
│   Utenti │ │In gioco│ │ 5 / 8  │ │ 23 ms  │ │ 1001   │ │log: 212│  KPI   │
│   Mod    │ └────────┘ └────────┘ └────────┘ └────────┘ └────────┘        │
│   Log    │ ┌─ Avvio del server (solo in IN_AVVIO) ───────────────────┐   │
│          │ │ [▓▓▓▓▓▓▓░░░] Caricamento mappa · 2 min                  │   │
│          │ └─────────────────────────────────────────────────────────┘   │
│          │ ┌─ Ultimo log ───────────────┐ ┌─ Mappa ───────────────────┐  │
│          │ │ Analizzato alle 11:08      │ │ [mappa a tutta larghezza] │  │
│          │ │ (ciambella per impatto)    │ │ Partita                   │  │
│          │ │ (barre delle 3 mod)        │ │ Nome · Mappa · Versione   │  │
│          │ │ (3 problemi più frequenti) │ │                           │  │
│          │ │ [Analizza log] Apri il Log │ │                           │  │
│          │ └────────────────────────────┘ └───────────────────────────┘  │
└──────────┴───────────────────────────────────────────────────────────────┘
```

Telefono (sotto i 900 px, 360 px minimo):

```
┌────────────────────────────┐
│ ☰  Home            ⟳  Esci │
│ ● aggiornato alle 21:22    │
├────────────────────────────┤
│ ┌────────────────────────┐ │
│ │ Stato: In gioco        │ │
│ └────────────────────────┘ │
│ ┌──────────┐ ┌──────────┐  │
│ │ Giocat.  │ │ Ping     │  │
│ │ 5 / 8    │ │ 23 ms    │  │
│ └──────────┘ └──────────┘  │
│ ┌──────────┐ ┌──────────┐  │
│ │ Mod      │ │ Errori   │  │
│ └──────────┘ └──────────┘  │
│ ┌─ Ultimo log ───────────┐ │
│ ┌─ Mappa ────────────────┐ │
└────────────────────────────┘
```

Regole:
- **Sidebar**: larga 232 px, fissa a sinistra. Sotto i 900 px sparisce e il pulsante ☰ della topbar apre un `<dialog>` modale con le stesse voci: l'elemento nativo gestisce già focus e tasto Esc. Il menu si chiude quando si sceglie una voce, toccando il velo accanto [D-102] o con il pulsante ✕ "Chiudi il menu", che serve sui telefoni senza tasto Esc (D-50). All'apertura il focus va al pannello del menu e non al ✕, che su iPhone resterebbe cerchiato [D-102].
- **Topbar**: sempre visibile in alto; contiene l'ultimo controllo (R-05), "Aggiorna ora" ed "Esci" (R-03), quindi questi tre controlli sono raggiungibili da ogni pagina. Se l'uscita non riesce si resta sulla pagina e sotto la topbar compare "Uscita non riuscita: riprova." (D-50). «Aggiorna ora» spento usa `aria-disabled` e non `disabled`, come «Analizza log» (§9.2): il focus non si perde (D-89). Il titolo, 22 px, va a capo su due righe invece di accorciarsi con i puntini (D-60); i pulsanti sono alti 40 px; sul telefono «Esci» mostra la sola icona, con il nome per gli screen reader, e a 360 px «Utenti online» sta su una riga (D-94).
- **Area dei contenuti**: larghezza massima 1280 px, margine di 24 px (16 su telefono). Nessuno scroll orizzontale a 360 px [R-06].
- **Riga degli indicatori**: sotto i 900 px due colonne, con l'indicatore dello stato su tutta la riga, come nello schema del telefono; da 900 px lo stato resta su tutta la riga e gli altri quattro stanno in quattro colonne; quando il blocco è largo almeno 948 px (cinque card da 180 px) diventano cinque colonne uguali. La soglia segue la larghezza del blocco (`@container`), non quella della finestra [D-57, D-107]. A 360 px restano 328 px utili, quindi con card da almeno 180 px starebbe una sola colonna.
- **Pannelli** [D-67]: da 900 px CSS Grid a due colonne uguali, "Ultimo log" a sinistra e "Mappa" a destra; sotto i 900 px una colonna, con "Ultimo log" prima della Mappa. In M1 c'è solo la Mappa, nella colonna di destra, e quella di sinistra resta vuota (D-67, punto 5); sul telefono la Mappa occupa tutta la larghezza.
- **Altre pagine**: stesso guscio. Utenti online = un pannello con l'elenco dei giocatori, ognuno con tutti i dati del feed tranne la posizione (veicolo, livelli, AI; D-68): è l'unico posto dove compare l'elenco. Mod = quattro schede agganciate sotto la topbar, Elenco, Problemi, Conflitti e Non aggiunte («Escluse» sotto i 600 px), ognuna con il suo numero (D-99, D-100, D-101): Elenco ha la tabella; le altre tre le liste dell’analisi, ognuna con «Analisi del log delle HH:mm · file» sopra, e senza analisi rimandano ad «Analizza log» nella Home. Le sezioni scorrono da una scheda all’altra, anche col dito [D-103]. Log = filtri e gruppi espandibili.

Indicatori della Home:

| Indicatore | Valore | Riga di supporto | Fonte |
|---|---|---|---|
| Stato | etichetta dello stato (§9.4) | in gioco "Acceso alle HH:mm" (se noto, anche dall'analisi: D-82); negli altri stati la nota dello stato (D-67) | `status`, analisi |
| Giocatori | `5 / 8` | "Nessun giocatore connesso" se zero | `status` |
| Ping | `23 ms` | "dal server del sito" e metodo (`tcp` o `feed`) [R-13] | `status.ping` |
| Mod attive | `1001` | "nel salvataggio" (R-30) | `status.activeModCount` |
| Errori nel log | numero di messaggi ad alto impatto; 0 prima di un'analisi (D-97) | "Analizzato alle 21:10" oppure "Nessuna analisi: usa Analizza log" | analisi in `sessionStorage` |

### 9.7 Grafici con Chart.js [D-33]

- Si usa il pacchetto `chart.js` direttamente, senza wrapper come `ng2-charts`: per 2 grafici basta il componente `ChartCanvas` e c'è una dipendenza in meno.
- **Registrazione selettiva**: solo `DoughnutController`, `BarController`, `ArcElement`, `BarElement`, `CategoryScale`, `LinearScale` e `Tooltip`, per tenere il bundle piccolo. La legenda è in HTML, non quella di Chart.js.
- **Caricamento**: `ChartCanvas` importa `chart.js` con `import()` dinamico, quindi la pagina di login non lo scarica.

| Grafico | Dove | Tipo | Dati |
|---|---|---|---|
| Messaggi per impatto | pannello Ultimo log | ciambella (alto / medio / basso) | `LogAnalysis.totals` |
| Mod con più problemi | pannello Ultimo log | barre orizzontali impilate per impatto, prime 3 | `LogAnalysis.mods.reports[].counts` |

- **Quando arrivano**: i due grafici stanno nel pannello Ultimo log, quindi da T-23 (M2). In M1 nessun componente usa Chart.js: l'anello degli slot è stato tolto (D-67) e la dipendenza resta per T-23.
- **Solo istantanee**: nessun grafico nel tempo, perché richiederebbe uno storico, escluso dalla v1 [D-08, P-02].
- **Tema**: i colori si leggono dalle variabili CSS con `getComputedStyle` alla creazione e si rileggono quando cambia `prefers-color-scheme` (listener `matchMedia`); nel grafico non c'è nessun colore scritto a mano.
- **Accessibilità**: un `<canvas>` non è leggibile da uno screen reader, quindi accanto a ogni grafico c'è una legenda HTML con etichette e numeri (es. "Alto 212 · Medio 148 · Basso 390") e il canvas ha `role="img"` con un `aria-label` riassuntivo. Il colore non è l'unico indicatore [P-08, P-09].
- **Test**: la configurazione di ogni grafico esce da una funzione pura (es. `buildImpactChart(totals)`), che si prova con Vitest senza canvas [P-07]; il disegno si controlla a mano.
- **CSP**: Chart.js disegna su canvas e non richiede script, stili esterni né `eval`: con la CSP di §6.3 i due grafici si disegnano, il tooltip funziona e non ci sono violazioni (provato in locale il 2026-11-16, D-87). V-9 è chiusa: Andrea l'ha provata anche sulla Preview di Vercel il 2026-11-17 (la CSP blocca solo la barra di feedback di Vercel, che esiste solo sulle Preview).

### 9.8 Animazioni [D-94]

Durate e curve di Material Design 3 stanno in `tokens.css` (`--motion-*`, `--ease-*`, `--spring-*`). Con «Riduci movimento» tutto resta fermo: una regola in `base.css` per il CSS, e il codice TypeScript lo controlla prima di animare.

| | Animazione | Dove | Come |
|---|---|---|---|
| A | onda dal punto toccato e strato di stato | tutti i pulsanti `.btn` | un solo ascoltatore `pointerdown` (`core/press-effects`) e CSS |
| B | gli indicatori entrano in sequenza (400 ms, 70 ms l'uno dall'altro) | Home | CSS |
| C | dissolvenza della pagina che esce, entrata che cresce appena | cambio di rotta | `withViewTransitions()` e CSS; senza supporto del browser la pagina cambia subito |
| D | il menu scorre da sinistra e lo sfondo si vela | menu del telefono | CSS (`@starting-style`) |
| E | barra di avanzamento continua | pannello «Ultimo log» durante l'analisi | CSS, `role="progressbar"` |
| F | il pallino pulsa due volte | scheda «Stato» in «In gioco» | CSS |
| G | i numeri salgono; la ciambella si chiude con un rimbalzo | indicatori e «Ultimo log» | `CountUp` e le opzioni di Chart.js |
| H | il pulsante premuto si squadra e rimbalza (molla veloce) | tutti i pulsanti `.btn` | CSS e la classe messa da A |
| I | forma che muta mentre l'analisi è in corso | «Analizza log» | CSS |
| J | la scheda si allarga fino a riempire lo schermo | scheda «Stato» → dettagli (`StatusDetails`, un `<dialog>`) | `clip-path` dal riquadro della scheda (molla lenta) |
| K | il trattore entra e parcheggia in meno di 5 s | scheda «Stato» in «In gioco» | SVG proprio e CSS |
| L | le sezioni scorrono affiancate (400 ms) e col dito seguono il tocco; cambia con un colpo veloce o oltre un terzo della larghezza | schede della pagina Mod | `TabPager` con `requestAnimationFrame` [D-103] |
| M | la barra sotto la scheda si allunga verso la nuova e si ricompone, insieme a L | schede della pagina Mod | `ModTabs` [D-103] |

---

## 10. Strategia di test [P-07, D-14, D-15]

| Livello | Cosa | Come |
|---|---|---|
| Unità `core/` | parser del feed, del salvataggio e del log; `derive-status`; regole; attribuzione; conflitti | Vitest con i fixture in `tests/fixtures/`, test a tabella sui casi di stato |
| Integrazione `server/` + `api/` | handler con feed, interfaccia GIANTS e TCP finti (mock) | Vitest; verifica di codici HTTP, cookie e assenza di segreti nelle risposte |
| Componenti Angular | `StatusKpi` (tutti gli stati), `AnalyzeButton` (cooldown), filtri del Log | Vitest con Angular Testing Library o TestBed |
| Configurazione dei grafici | funzioni pure che producono dati e opzioni di ogni grafico (§9.7) | Vitest, senza canvas |
| Sicurezza | nessun token né password admin negli output: test che serializza ogni risposta e cerca i valori finti | Vitest |
| Sola lettura | il client GIANTS emette solo le richieste della lista di §6.4; `delete_log` non è nel codice di produzione | Vitest con `fetch` finto, `tests/giants-readonly.test.ts` |
| Manuale | smoke test sulla Preview Vercel prima di ogni merge su `main`; verifiche V-6, V-7, V-8 al primo deploy e V-11 in T-16 | checklist in `03-task.md` |

**Fixture**: `scripts/make-fixtures.ts` legge `samples/` e produce file anonimizzati:
- nomi dei giocatori sostituiti con `Giocatore1…N`, anche nelle righe `joined the game`, `left the game` e `lost connection to the game`;
- BOM e fine riga CRLF dei file originali conservati dove servono ai test del parser;
- `logs-page.html`: la pagina `logs.html` ricostruita attorno al log anonimizzato (modulo, `log_textarea` con entità HTML, `logActive`), perché il campione reale è un salvataggio del browser con aggiunte di estensioni;
- log interi, senza tagli [D-47]: i due log di Bisect pesano già meno di 1 MB (726–737 KB) e non hanno rumore ripetitivo (§5.3). Un log più grande o con rumore, come quelli di VeryGames, andrebbe ridotto a 200 righe di rumore e tagliato alle sezioni utili, sotto 1 MB: lo si aggiunge allo script solo se serve.

Nessun test dipende dalla rete.

Comandi: `npm run typecheck` (`tsc --noEmit` su tutti i tsconfig) e `npm test` (Vitest). Entrambi devono passare per chiudere ogni task.

---

## 11. Tracciabilità

| Requisito | Sezioni |
|---|---|
| R-01…R-03 | §3.2, §6.1, §6.2, §9.1 |
| R-04, R-05 | §1, §4.4, §7, §9.3 |
| R-06 | §9.1, §9.5, §9.6 |
| R-10, R-11 | §4, §9.4 |
| R-12, R-13 | §3.2, §4.3, §7 |
| R-14 | §3.1, §7, §9.2, §9.7 |
| R-20 | §3.1, §9.2 |
| R-30…R-33 | §3.2, §5.4, §5.5 |
| R-32 | §5.4 (non aggiunte: scartate o non caricate) |
| R-40…R-43 | §5, §6.2, §6.4, §9.2 |

---

## 12. Decisioni nate dal design (approvate il 2026-10-27, registrate in `decisioni.md`)

| ID | Decisione | Alternative | Motivo |
|---|---|---|---|
| ~~D-17~~ | ~~Il log analizzato è il `log_*.txt` più recente nella **radice** dell'FTP~~ (sostituita da D-36 e D-37) | file in `logs/` | Valeva su VeryGames |
| D-18 | Cooldown dell'analisi con un cookie firmato, per browser | contatore lato server | Senza storage è l'unico limite affidabile; per un solo utente basta |
| ~~D-19~~ | ~~Hash della password con `scrypt` di `node:crypto`~~ (sostituita da D-66) | bcrypt, argon2 | Valeva fino a D-66 |
| D-20 | Un solo `package.json`, con `core/` puro separato da `server/` e `api/` | monorepo con workspace | Più semplice da gestire per un progetto piccolo |
| D-21 | Il rumore ripetitivo del log viene escluso dai conteggi | conteggio grezzo | Il 95% delle righe è rumore e falserebbe i totali |

Decisioni del 2026-10-29 per il passaggio a BisectHosting (registrate in `decisioni.md`):

| ID | Decisione | Alternative | Motivo |
|---|---|---|---|
| D-34 | Il server passa da VeryGames a BisectHosting; fonti, accesso e campioni delle specs si riallineano | — | Cambio di hosting comunicato da Andrea |
| D-35 | Un solo utente, Davide, proprietario del server | sito condiviso con gli amici | Scelta di Andrea |
| D-36 | Il log si legge dalla pagina dei log dell'interfaccia GIANTS con l'account admin, solo richieste di lettura (§6.4) | caricamento manuale; v1 senza log | Scelta di Andrea: comodità di Davide. Rischi accettati e mitigati da P-12 |
| D-37 | Nessun FTP o SFTP nella v1 | libreria SFTP per `mods/` e `instance_logs/` | Il log e il feed bastano; meno dipendenze e meno segreti |

D-22 (Angular Material, M3) è stata scelta da Andrea il 2026-10-27 e poi sostituita il 2026-10-28, quando ha chiesto un design più da dashboard. Le decisioni D-29…D-33 (CSS puro, sidebar e topbar, stato come indicatore, stile scuro moderno, Chart.js) sono registrate in `decisioni.md` e descritte in §9.4…§9.7. D-23 (card tonale M3) è sostituita da D-31, quindi il mockup Material della Fase 4 è superato: gli schemi di §9.6 sono il riferimento finché non c'è un nuovo mockup.

---

## 13. Convenzioni di codice [D-24…D-28, P-07]

### 13.1 Strumenti
| Cosa | Strumento | Comando |
|---|---|---|
| Typecheck | `tsc --noEmit` su tutti i `tsconfig` | `npm run typecheck` |
| Lint | ESLint con `angular-eslint` e `typescript-eslint` (regole raccomandate `strict`) | `npm run lint` |
| Formato | Prettier | `npm run format` (scrive), `npm run format:check` (controlla) |
| Test | Vitest | `npm test` |
| Tutto insieme | typecheck + lint + format:check + test | `npm run check` |

- Nessun hook locale (husky): i controlli girano a mano con `npm run check` e in CI.
- Prettier decide l'aspetto del codice (virgolette, spazi, a capo): non si discute a mano.

### 13.2 Lingua
- In inglese: nomi di variabili, funzioni, classi, tipi, file e cartelle.
- In italiano: commenti, messaggi di commit, testi dell'interfaccia e messaggi d'errore mostrati all'utente.

### 13.3 Commit e branch
- Si lavora direttamente su `dev`, senza un branch né una PR per ogni task [D-44]. Un branch `task/T-xx` (es. `task/T-04`) con la PR verso `dev` si usa solo per i task grandi o rischiosi, quando Andrea vuole rivedere il diff e lo chiede. A `main` si rilascia a fine milestone con la PR di un branch `release/…` creato da `dev`, che lascia solo ciò che serve alla produzione, più `README.md` e `docs/`; la unisce Andrea con un merge commit, poi `dev` registra `main` con `git merge -s ours` [D-06, D-42, D-64, D-104, D-130].
- Il push su `dev` e su `main` lo decide solo Andrea, ogni volta: le chat preparano i commit, lanciano `npm run check` e si fermano prima del push [D-44].
- Messaggi di commit generici, in italiano, di una riga, che spiegano brevemente il lavoro fatto. Esempi: "Aggiungo il parser del feed", "Correggo il timeout del ping", "Scrivo i test dello stato del server". Niente prefissi tipo `feat:` o `fix:`.
- Commit piccoli: uno per passo logico del task, non uno solo alla fine.

### 13.4 Stile Angular e TypeScript
- Guida di stile ufficiale di Angular (quella del 2025, default di Angular 22) [D-40]: file `nome.ts`, `nome.html`, `nome.css`, `nome.spec.ts`; classi senza suffisso (`App`, non `AppComponent`); selettori con prefisso `app-`; una classe per file. Guard, interceptor e servizio dell'accesso: `auth-guard.ts`, `auth-interceptor.ts`, `auth.ts` (D-49).
- Componenti `standalone`; niente `NgModule`.
- Stato con `signal`, `computed` ed `effect` (§9.3); `ChangeDetectionStrategy.OnPush` su ogni componente.
- Template con la sintassi `@if`, `@for` e `@switch`, non con `*ngIf` e `*ngFor`.
- Dipendenze con `inject()`.
- Niente `any` (nemmeno esplicito): si usa `unknown` più un controllo del tipo; niente `!` (non-null assertion) senza un commento che spieghi perché è sicuro.
- Tipi condivisi solo da `shared/api-types.ts`; `core/` non importa mai da `server/`, `api/` o `src/`.
- Funzioni sotto le 40 righe; se crescono, si spezzano.
- Un commento di una riga, in italiano, sul **perché** di ogni scelta non ovvia (non su cosa fa il codice).
- Nessun segreto, token o URL del feed nel codice o nei log [P-04].
- `noUncheckedIndexedAccess` è attivo in `tsconfig.json`: ciò che si legge da un elenco per posizione può mancare, e il codice dice cosa fare in quel caso (D-131).

### 13.5 Integrazione continua (GitHub Actions)
GitHub Actions è il servizio di GitHub che esegue dei comandi in automatico ogni volta che si apre o si aggiorna una PR, o che si fa un push su `dev`. Il file è `.github/workflows/ci.yml`.
- Si attiva su ogni PR verso `dev` e `main` e su ogni push su `dev` [D-44].
- Passi: `npm ci`, poi `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`.
- Una PR si unisce solo con la CI verde; fa eccezione la PR di rilascio verso `main`, che non ha `.github/` e quindi nessuna CI (D-73): il controllo è la CI verde dell'ultimo push su `dev` e la Preview di Vercel. Un push su `dev` si chiede solo dopo `npm run check` verde in locale; se la CI su `dev` diventa rossa, si corregge prima di ogni altro lavoro, perché il push non è bloccato dalla CI.
- Nessun segreto nella CI: i test non usano la rete né variabili d'ambiente reali.

