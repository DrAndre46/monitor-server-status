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
        ┌─────────────┼───────────────────┬──────────────────┐
        ▼             ▼                   ▼                  ▼
   Feed GIANTS    Immagine mappa       FTPS (porta 21)    TCP porta 10000
   HTTP :8080     HTTP :8080           radice + logs/     (ping)
```

- Il browser parla solo con `/api`. Feed, token e FTP non arrivano mai al client [P-04, R-05, R-12].
- Nessun processo sempre acceso: ogni chiamata a `/api` vive pochi secondi [P-02].
- Le funzioni girano in `fra1`, vicino al server in Germania, quindi latenza bassa verso feed e FTP [D-01].
- Runtime: Node.js, la versione LTS supportata da Vercel, perché `basic-ftp` e `node:net` (TCP) richiedono Node e non l'Edge runtime [R-13, R-40].

### Flussi principali

| Flusso | Chiamate al server di gioco | Frequenza |
|---|---|---|
| Apertura o refresh di una pagina | feed (1) + TCP (1); FTP solo se il feed non riporta la partita (§4) | ogni 60 s con la pagina visibile [R-04] |
| Immagine della mappa | feed (1) | al massimo ogni 5 min (cache del browser) [R-12] |
| "Analizza log" | FTP: elenco della radice + download del log | a richiesta, max 1 ogni 60 s [R-40] |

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
│  ├─ map.ts
│  └─ log/analyze.ts
├─ server/                   # codice solo backend, importato da api/
│  ├─ config.ts              # lettura e validazione delle env
│  ├─ auth/                  # hash password, cookie firmati, cooldown
│  ├─ sources/               # feed.ts, ftp.ts, ping.ts (I/O)
│  └─ http.ts                # risposte JSON, errori, header di sicurezza
├─ core/                     # logica pura, senza I/O: facile da testare
│  ├─ feed/parse-feed.ts
│  ├─ savegame/parse-savegame.ts
│  ├─ status/derive-status.ts
│  └─ log/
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
│  ├─ hash-password.ts       # genera AUTH_PASSWORD_HASH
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
    | 'FTP_UNAVAILABLE'
    | 'TIMEOUT'
    | 'INTERNAL';
  message: string;           // in italiano, senza dati sensibili [R-05]
  retryAfterSec?: number;
}

export interface Player {
  name: string;
  isAdmin: boolean;
  connectedMinutes: number;  // Player@uptime, in minuti (V-3 verificato)
}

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
}

export interface ModInfo {
  name: string;              // nome tecnico, es. FS25_Crai2
  title: string;
  author: string;
  version: string;
  hash: string;
  isDlc: boolean;            // prefisso pdlc_
}

export interface ModsResponse {
  checkedAt: string;
  active: ModInfo[];         // dal feed
}

export interface RuleRef {
  id: string;
  title: string;
  explanation: string;       // italiano
  action: string;            // cosa fare
  impact: Impact;
}

export interface Attribution {
  mod: string | null;        // null = "Gioco / sconosciuta"
  certainty: 'certa' | 'probabile';
  method: 'percorso' | 'citazione' | 'tag' | 'load-mod' | 'vicinanza' | 'stack';
}

export interface MessageGroup {
  rule: RuleRef | null;      // null = non classificato
  level: string;             // Error, Warning, Warning (percorso)…
  attribution: Attribution;
  count: number;
  firstAt: string | null;    // ora locale del server, "AAAA-MM-GG HH:mm:ss"
  lastAt: string | null;
  examples: { text: string; stack: string[] }[];   // max 3
}

export interface ModReport {
  name: string;
  title: string | null;
  status: 'attiva' | 'scartata' | 'presente';
  discardReason: string | null;
  counts: Record<Impact, number>;
}

export interface ConflictHint {
  kind: 'DUPLICATO' | 'FS22' | 'STACK_ALTRA_MOD' | 'RICHIESTA_ASSENTE' | 'SPECIALIZZAZIONE_DOPPIA';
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
    activeCount: number;     // adding mod + DLC
    reports: ModReport[];    // solo mod con messaggi o scartate
  };
  groups: MessageGroup[];
  conflicts: ConflictHint[];
}
```

### 3.2 Endpoint

| Metodo e percorso | Input | Risposta OK | Errori | Requisiti |
|---|---|---|---|---|
| `POST /api/login` | `{ username: string; password: string }` | `204` + `Set-Cookie` | `401 INVALID_CREDENTIALS`, `429 TOO_MANY_ATTEMPTS` | R-01 |
| `POST /api/logout` | — | `204`, cookie cancellato | — | R-03 |
| `GET /api/session` | — | `200 { user: string; expiresAt: string }` | `401` | R-02 |
| `GET /api/status` | — | `200 StatusResponse` | `401`, `500 INTERNAL` | R-10…R-13, R-20 |
| `GET /api/mods` | — | `200 ModsResponse` | `401`, `502 FEED_UNAVAILABLE` | R-30 |
| `GET /api/map` | — | `200 image/jpeg` | `401`, `502` | R-12 |
| `POST /api/log/analyze` | — | `200 LogAnalysis` | `401`, `429 COOLDOWN`, `502 FTP_UNAVAILABLE`, `504 TIMEOUT` | R-14, R-31…R-33, R-40…R-43 |

Note:
- `/api/status` risponde sempre 200 quando la sessione è valida: anche "Irraggiungibile" è uno stato valido, non un errore [R-10].
- `/api/mods` è separato da `/api/status` perché l'elenco delle mod (1007 voci, circa 150 KB) non serve a ogni refresh.
- `/api/log/analyze` è un `POST`, perché non è idempotente (consuma il cooldown).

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
4. Feed risponde, ma senza partita (formato DA VERIFICARE, V-1)
     → FTP: LIST della radice, prendo il log_*.txt più recente
     ├─ log modificato da < 3 min e senza "Entered Gameplay" → IN_AVVIO (+ avanzamento)
     └─ altrimenti → FERMA
```

- Il passo 4 è l'unico che usa l'FTP. Il risultato FTP si tiene nella memoria della funzione per 120 s (best effort) e il client, in questi stati, rallenta il refresh a 120 s: così si limitano le connessioni FTP [P-02, R-04].
- Per sapere se c'è `Entered Gameplay` scarico il file solo se pesa meno di 3 MB. Durante l'avvio è sempre sotto 1 MB: il campione interrotto pesa 543 KB. Se pesa di più, la partita è già entrata in gioco da tempo, quindi lo stato è FERMA.
- La regola "modificato da < 3 min" è un'ipotesi da validare con V-1 e V-2.

### 4.2 Avanzamento dell'avvio [R-10]

Calcolato sui marcatori osservati nel log completo (tempi dal nome del file):

| Marcatore | Fase | Tempo tipico | % mostrata |
|---|---|---|---|
| (file creato) | PROCESSO | 0:00 | 5 |
| `Starting multiplayer server game` / `Started network game` | RETE | +1:34 | 15 |
| `Info: Loading map:` | MAPPA | +2:03 | 20 → 90, interpolato sul tempo (circa 9 min tipici) |
| `Info: Entered Gameplay` | — | +10:51 | 100 → lo stato passa a IN_ATTESA o IN_GIOCO al refresh successivo |

### 4.3 Dati di contorno [R-11]

| Dato | Fonte nel caso normale | Nota |
|---|---|---|
| Acceso da | nome del log in corso, solo se l'FTP è già stato letto (passo 4 o analisi) | altrimenti "—, disponibile dopo l'analisi del log" |
| Ultimo salvataggio | analisi del log | con l'ora dell'analisi |
| Ping | TCP; se fallisce, tempo di risposta del feed (`method: 'feed'`) | [R-13] |
| Ultimo controllo | `checkedAt` | [R-05] |

### 4.4 Errori

| Situazione | Comportamento |
|---|---|
| Timeout del feed | stato IRRAGGIUNGIBILE; ping comunque riportato se TCP risponde (nota: "la macchina risponde, l'interfaccia web no") |
| XML del feed non valido | `500 INTERNAL` con messaggio generico; il client mostra l'ultimo dato e il badge "non aggiornato" [R-05] |
| FTP non raggiungibile al passo 4 | stato FERMA, con la nota "avvio non verificabile: FTP non raggiungibile" |
| Env mancanti | `500 INTERNAL`, con il nome della variabile mancante solo nei log di Vercel, mai nella risposta [P-04] |

---

## 5. Analisi del log

### 5.1 Pipeline (`core/log/analyze.ts`)

```
download in streaming (FTP) → righe → tokenize → rumore → regole → attribuzione → aggregazione
                                          └→ inventario mod → conflitti
```

1. **Download**: `basic-ftp` scarica in streaming dal file più recente `log_*.txt` della radice (V-2). Le righe si analizzano man mano, senza tenere in memoria i 10 MB [R-40].
2. **Tokenize**: riconosce
   - `AAAA-MM-GG HH:mm:ss.SSS` all'inizio, che è opzionale (l'intestazione ne è senza);
   - il livello, con le forme `Error:`, `Warning:`, `Warning (…):`, `Error (…):`, `Info:`, `file.lua:N: Warning:` e `[TAG]`;
   - le righe rientrate `=file.lua:N funzione` dopo `LUA call stack:`, che vengono unite al messaggio precedente [R-41].
3. **Rumore**: una riga senza livello che si ripete più di 1000 volte con lo stesso testo normalizzato (numeri → `N`) è rumore. Si conta, non si mostra. La probabile origine è la mod caricata o citata più vicina alla prima occorrenza [R-41].
4. **Regole**: lista ordinata `{ id, pattern: RegExp, title, explanation, action, impact }`. Vince la prima che corrisponde; senza corrispondenza il messaggio va in "non classificato" [R-41].
5. **Attribuzione**: vedi §5.2 [R-42].
6. **Aggregazione**: raggruppa per `(mod, regola, livello)` e conserva al massimo 3 esempi per gruppo, così la risposta resta sotto qualche centinaio di KB [R-43].

### 5.2 Attribuzione alla mod [R-42]

| Ordine | Metodo | Pattern | Certezza |
|---|---|---|---|
| 1 | percorso | `/mods/([^/]+)/` (anche `Z:/data/mods/…`) | certa |
| 2 | citazione | nome di una mod presente; anche `'NOME.tipo'`, `in mod "NOME"`, `mod NOME` | certa |
| 3 | tag | `^\[([A-Z0-9_]+)\]` confrontato con i nomi delle mod (senza distinguere maiuscole e minuscole e ignorando `FS25_`) | certa |
| 4 | load-mod | ultima riga `Load mod: NOME` precedente, solo durante la fase di caricamento delle mod | probabile |
| 5 | vicinanza | messaggio attribuito con lo stesso timestamp (±1 ms) | probabile |
| 6 | stack | prima voce `/mods/NOME/` nel call stack | probabile |

- I nomi validi sono quelli dell'inventario (`Available mod`): si evitano falsi positivi su parole qualsiasi.
- Le mod `pdlc_*` e quelle di GIANTS si mostrano come DLC.

### 5.3 Regole iniziali (`core/log/rules.ts`)

Nel primo task si ricavano dai campioni le regole che coprono i messaggi più frequenti. Esempi già osservati:

| ID | Pattern (semplificato) | Titolo | Impatto |
|---|---|---|---|
| `missing-title` | `Missing title in mod` | Mod senza titolo: non caricata | alto |
| `resource-not-found` | `Can't load resource '…'` | File mancante nella mod | alto |
| `unknown-specialization` | `unknown specialization` / `Could not find specialization` | Funzione del veicolo non trovata | alto |
| `spec-already-exists` | `Specialization '…' already exists` | Funzione registrata due volte | medio |
| `missing-l10n` | `No l10n file(s) found` | Traduzioni mancanti | basso |
| `perf-warning` | `Warning (performance)` | Avviso di prestazioni | basso |

- L'obiettivo della v1 è almeno l'80% dei messaggi (Error e Warning) classificati sui campioni. Il resto finisce in "non classificati".

### 5.4 Inventario e mod scartate [R-30, R-32]

- **Presenti**: le righe `Available mod: (Hash: H) (Version: V) NOME`. La versione può contenere spazi, quindi il nome è l'ultimo token.
- **Attive**: le righe `adding mod Titolo;versione;autore;NOME HASH`, più i DLC.
- **Scartate**: presenti ma non attive, con motivo da `Error: Missing title in mod NOME` o da altre regole marcate `discards: true`.

### 5.5 Conflitti [R-33, D-09]

| Tipo | Regola | Affidabilità |
|---|---|---|
| DUPLICATO | stesso hash con nomi diversi → alta; stesso titolo e autore con nomi diversi → media | alta / media |
| FS22 | nome che inizia con `FS22_` | media |
| STACK_ALTRA_MOD | errore attribuito a A con percorso nel call stack di B ≠ A | media |
| RICHIESTA_ASSENTE | `careerSavegame` `required="true"` non presente in `Available mod` (serve leggere F-SAVE via FTP durante l'analisi) | alta |
| SPECIALIZZAZIONE_DOPPIA | `Specialization 'X' already exists for vehicle type 'A.tipo'` | bassa |

---

## 6. Sicurezza

### 6.1 Autenticazione [R-01, R-02, R-03, P-05, D-03]

- **Hash della password**: `scrypt` di `node:crypto`, quindi nessuna dipendenza in più. Il formato in `AUTH_PASSWORD_HASH` è `scrypt$N$r$p$salt$hash`, e si genera con `npm run hash-password`.
- **Confronto**: lo username si confronta con `crypto.timingSafeEqual`, per non rivelare informazioni dai tempi di risposta.
- **Cookie di sessione**: `fs25_session`, con valore `base64url(payload).firma`, firma HMAC-SHA256 con `SESSION_SECRET` e payload `{ u, exp }`. È `HttpOnly; Secure; SameSite=Lax; Path=/` e dura 30 giorni.
- **Uscita**: il logout cancella il cookie. Non c'è revoca lato server: per invalidare tutte le sessioni si cambia `SESSION_SECRET`.

### 6.2 Limiti di frequenza

Senza storage condiviso [D-08] un contatore lato server non è affidabile. Per questo:

| Cosa | Meccanismo | Limite |
|---|---|---|
| Login | ritardo fisso di 1 s su ogni tentativo fallito, più un contatore in memoria per IP (best effort, 5 tentativi ogni 15 min). Opzionale: regola di rate limiting nel Firewall di Vercel, se inclusa nel piano Hobby (DA VERIFICARE) | [R-01] |
| Analizza log | cookie firmato `fs25_cooldown` con l'ora dell'ultima analisi: il server rifiuta con `429` e `retryAfterSec` se sono passati meno di 60 s. Il client mostra il conto alla rovescia | [R-40, D-07] |
| Status | il client non chiama più spesso di 60 s; nessun blocco lato server | [R-04] |

- Il cooldown vale per browser: chi cancella i cookie può aggirarlo. È accettabile per un sito tra amici, e lo registro come decisione (D-18).

### 6.3 Altro

- Header: `Content-Security-Policy` (`default-src 'self'`, immagini `self` e `data:`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`.
- I messaggi di errore e i log di Vercel non includono mai URL del feed, token o credenziali: un helper `redact()` li rimuove [P-04].
- Il download dell'FTP usa sempre FTPS esplicito, con `secure: true` [P-04].

---

## 7. Cache

| Livello | Cosa | Durata | Note |
|---|---|---|---|
| Browser (HTTP) | `/api/map` | `private, max-age=300` | [R-12] |
| Browser (memoria, signals) | ultimo `StatusResponse` | fino al refresh successivo | usato per "non aggiornato" [R-05] |
| Browser (`sessionStorage`) | ultima `LogAnalysis` | finché la scheda resta aperta | evita di rifare l'analisi cambiando pagina [R-14] |
| Funzione (memoria) | risultato FTP del passo 4; immagine della mappa | 120 s / 300 s | best effort: Vercel può riusare l'istanza oppure no |
| Condivisa tra utenti | — | — | esclusa nella v1 [D-08] |

---

## 8. Configurazione (variabili d'ambiente)

| Variabile | Esempio (in `.env.example`, senza valori reali) |
|---|---|
| `FEED_BASE_URL` | `http://host:8080` |
| `FEED_TOKEN` | — |
| `FTP_HOST`, `FTP_PORT`, `FTP_USER`, `FTP_PASSWORD` | — |
| `GAME_HOST`, `GAME_PORT` | per il ping |
| `SAVEGAME_DIR` | `savegame2` |
| `AUTH_USER`, `AUTH_PASSWORD_HASH`, `SESSION_SECRET` | — |
| `SERVER_TIMEZONE` | `Europe/Berlin` (orari del log) |

`server/config.ts` le valida tutte all'avvio della funzione con un piccolo schema scritto a mano, senza librerie [D-12, P-04].

---

## 9. Frontend

### 9.1 Pagine e routing [R-06]

| Rotta | Pagina | Dati |
|---|---|---|
| `/login` | Login | `POST /api/login` |
| `/` | Home (dashboard, §9.6) | `status`, `map`, analisi in `sessionStorage` |
| `/utenti` | Utenti online | `status` |
| `/mod` | Mod | `mods` + analisi |
| `/log` | Log | analisi (con filtro da query string, es. `/log?mod=FS25_Crai2`) |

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
| `ServerSummary` | pannello "Partita": nome, mappa, versione, anello degli slot, immagine della mappa | R-12 |
| `PingBadge` | ms e metodo | R-13 |
| `FreshnessBadge` | "aggiornato alle HH:mm" / "non aggiornato" | R-05 |
| `ChartCanvas` | disegna un grafico Chart.js a partire da una configurazione (§9.7) | R-14 |
| `LogSummaryPanel` | totali per impatto (grafico), 3 mod peggiori (grafico), pulsante di analisi | R-14 |
| `AnalyzeButton` | cooldown, conto alla rovescia, avanzamento | R-40 |
| `PlayerList` | nome, badge Admin, "connesso da X min" | R-20 |
| `ModTable` | tabella HTML con ricerca e filtri attive / non attive | R-30 |
| `ModIssues`, `ModDiscarded`, `ModConflicts` | liste ordinate per impatto o affidabilità | R-31…R-33 |
| `LogFilters`, `LogGroupList` | filtri; gruppi espandibili con `<details>`, esempi e call stack | R-41…R-43 |
| `Toast` | avvisi temporanei (es. errore di rete), con `role="status"` | R-05 |
| `Icon` | icona SVG inline scelta per nome | — |

### 9.3 Stato

- `StatusStore` è un servizio con signals: `status`, `lastError`, `isStale`. Fa polling ogni 60 s (120 s negli stati FERMA e IN_AVVIO) solo con `document.visibilityState === 'visible'`, e richiama subito l'API quando la scheda torna visibile [R-04].
- `AnalysisStore` gestisce `analysis`, `cooldownUntil` e `loading`, e salva l'analisi in `sessionStorage` [R-14, R-40].
- Non serve una libreria di stato: signals e servizi bastano per 5 pagine. Il concetto è vicino a un service con `$scope` condiviso in AngularJS, ma reattivo [D-28].

### 9.4 Stato del server: primo indicatore della riga [D-31]

`StatusKpi` è il primo indicatore della riga della Home (§9.6). Mostra:
- icona ed etichetta dello stato: "In gioco", "In attesa di giocatori", "In avvio", "Partita ferma", "Irraggiungibile";
- un punto e un bordo del colore dello stato (`--status-*`, §9.5);
- una riga di supporto, per esempio "5 giocatori connessi su 10" o "Il server risponde, ma la partita non è avviata";
- "Acceso da …" e "Salvato alle …" quando il dato è noto [R-11].

Durante l'avvio compare sotto la riga lo `StartupPanel`, a tutta larghezza: barra di avanzamento determinata (un `<div role="progressbar">` con `aria-valuenow`), fase, percentuale, tempo trascorso e "avvio tipico 11 min" [R-10]. È l'unico resto del vecchio "ciclo di vita" (variante B).

| Stato | Colore | Icona |
|---|---|---|
| `IN_GIOCO` | `--status-playing` | play |
| `IN_ATTESA` | `--status-waiting` | pausa |
| `IN_AVVIO` | `--status-starting` | sincronizzazione |
| `FERMA` | `--status-stopped` | stop |
| `IRRAGGIUNGIBILE` | `--status-unreachable` | antenna barrata |

Il colore non è mai l'unico indicatore: ogni stato ha anche icona ed etichetta [P-08].

### 9.5 Stile [D-29, D-32, D-11]

- **CSS puro** [D-29]: un file `*.component.css` per componente (incapsulamento predefinito di Angular), più `src/styles/tokens.css` (variabili) e `src/styles/base.css` (reset, tipografia, classi comuni `.card`, `.badge`, `.btn`). Niente SCSS, niente Tailwind, niente libreria di componenti.
- **Tema** [D-11, D-32]: i valori scuri sono la base in `:root`; sotto `@media (prefers-color-scheme: light)` si ridefiniscono quelli chiari, con `color-scheme: dark light`. Nessun interruttore manuale. Nei componenti non si scrive mai un colore: solo `var(--…)`.
- **Aspetto** [D-32]: card con bordo di 1 px e senza ombre pesanti, densità media, accento verde campagna. L'ispirazione sono dashboard come Vercel, Linear e Grafana, senza copiarne il disegno.
- **Spazi e forme**: scala `--space-1…6` (4, 8, 12, 16, 24, 32 px); `--radius` 10 px per card e pannelli, 6 px per badge e pulsanti.
- **Tipografia**: font di sistema (`system-ui`), quindi nessun file da scaricare; numeri degli indicatori con `font-variant-numeric: tabular-nums`.
- **Icone**: una quindicina di SVG inline scritti da noi nel componente `Icon`; niente font di icone né librerie.
- **Layout**: mobile-first con CSS Grid, media query e container query; il CDK di Angular non serve.

Token di colore. I valori sono indicativi e si rifiniscono in T-31; i contrasti sono già calcolati: ogni colore di testo e di stato ha almeno 4,5:1 su `--bg`, `--surface` e `--surface-raised` in entrambi i temi (P-08), da riverificare in T-29.

| Token | Scuro | Chiaro | Uso |
|---|---|---|---|
| `--bg` | `#0d1210` | `#f4f7f5` | sfondo della pagina |
| `--surface` | `#141b17` | `#ffffff` | card e pannelli |
| `--surface-raised` | `#1b2520` | `#eef2ef` | hover, intestazioni di tabella |
| `--border` | `#2a3730` | `#d5ded8` | bordi decorativi di 1 px |
| `--text` | `#e8efe9` | `#14201a` | testo |
| `--text-muted` | `#9fb0a5` | `#4f6057` | testo secondario e bordi dei campi di input |
| `--accent` | `#4ade80` | `#166534` | voce attiva, pulsante principale |
| `--accent-on` | `#052e16` | `#ffffff` | testo sul colore d'accento |
| `--status-playing` | `#4ade80` | `#166534` | In gioco |
| `--status-waiting` | `#60a5fa` | `#1d4ed8` | In attesa |
| `--status-starting` | `#fbbf24` | `#9a5b00` | In avvio |
| `--status-stopped` | `#9fb0a5` | `#4f6057` | Partita ferma |
| `--status-unreachable` | `#f87171` | `#b91c1c` | Irraggiungibile |
| `--impact-high` | = `--status-unreachable` | = `--status-unreachable` | impatto alto |
| `--impact-medium` | = `--status-starting` | = `--status-starting` | impatto medio |
| `--impact-low` | = `--status-waiting` | = `--status-waiting` | impatto basso |

Al posto dei componenti di Material si usa HTML nativo, che è già accessibile:

| Prima (Material) | Ora |
|---|---|
| `mat-sidenav`, `mat-toolbar` | `Sidebar` e `Topbar` nostre; su telefono `<dialog>` |
| `mat-card`, `mat-chip`, `mat-list` | classi `.card`, `.badge` e liste `<ul>` |
| `mat-table` | `<table>` con CSS; sui telefoni scorre dentro il suo riquadro |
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
│   Utenti │ │In gioco│ │ 5 / 10 │ │ 23 ms  │ │ 1007   │ │log: 212│  KPI   │
│   Mod    │ └────────┘ └────────┘ └────────┘ └────────┘ └────────┘        │
│   Log    │ ┌─ Avvio del server (solo in IN_AVVIO) ───────────────────┐   │
│          │ │ [▓▓▓▓▓▓▓░░░] Caricamento mappa · 7 min                  │   │
│          │ └─────────────────────────────────────────────────────────┘   │
│          │ ┌─ Giocatori online ─┐ ┌─ Partita ──────┐ ┌─ Ultimo log ───┐  │
│          │ │ T Tommaso   59 min │ │ [mappa]        │ │ (ciambella per │  │
│          │ │ L LoCapocchio 43   │ │ Illschwang     │ │  impatto)      │  │
│          │ │ C CarloSchar10 31  │ │ (ciambella     │ │ (barre delle   │  │
│          │ │ ...                │ │  degli slot)   │ │  3 mod)        │  │
│          │ │                    │ │                │ │ [Analizza log] │  │
│          │ └────────────────────┘ └────────────────┘ └────────────────┘  │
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
│ │ 5 / 10   │ │ 23 ms    │  │
│ └──────────┘ └──────────┘  │
│ ┌──────────┐ ┌──────────┐  │
│ │ Mod      │ │ Errori   │  │
│ └──────────┘ └──────────┘  │
│ ┌─ Giocatori online ─────┐ │
│ ┌─ Partita ──────────────┐ │
│ ┌─ Ultimo log ───────────┐ │
└────────────────────────────┘
```

Regole:
- **Sidebar**: larga 232 px, fissa a sinistra. Sotto i 900 px sparisce e il pulsante ☰ della topbar apre un `<dialog>` modale con le stesse voci: l'elemento nativo gestisce già focus e tasto Esc. Il menu si chiude quando si sceglie una voce.
- **Topbar**: sempre visibile in alto; contiene l'ultimo controllo (R-05), "Aggiorna ora" ed "Esci" (R-03), quindi questi tre controlli sono raggiungibili da ogni pagina.
- **Area dei contenuti**: larghezza massima 1280 px, margine di 24 px (16 su telefono). Nessuno scroll orizzontale a 360 px [R-06].
- **Riga degli indicatori**: CSS Grid `repeat(auto-fit, minmax(180px, 1fr))`; su telefono l'indicatore dello stato occupa tutta la riga.
- **Pannelli**: CSS Grid `repeat(auto-fit, minmax(320px, 1fr))`, quindi 3 colonne su desktop e una su telefono senza breakpoint a mano.
- **Altre pagine**: stesso guscio. Utenti online = un pannello con l'elenco. Mod = tre indicatori (presenti, attive, scartate), tabella e liste di problemi e conflitti. Log = filtri e gruppi espandibili.

Indicatori della Home:

| Indicatore | Valore | Riga di supporto | Fonte |
|---|---|---|---|
| Stato | etichetta dello stato (§9.4) | "Acceso da …" o la nota dello stato | `status` |
| Giocatori | `5 / 10` | "Nessun giocatore connesso" se zero | `status` |
| Ping | `23 ms` | "dal server del sito" e metodo (`tcp` o `feed`) [R-13] | `status.ping` |
| Mod attive | `1007` | — | `status.activeModCount` |
| Errori nel log | numero di messaggi ad alto impatto, oppure "—" | "Analizzato alle 21:10" oppure "Nessuna analisi: usa Analizza log" | analisi in `sessionStorage` |

### 9.7 Grafici con Chart.js [D-33]

- Si usa il pacchetto `chart.js` direttamente, senza wrapper come `ng2-charts`: per 3 grafici basta il componente `ChartCanvas` e c'è una dipendenza in meno.
- **Registrazione selettiva**: solo `DoughnutController`, `BarController`, `ArcElement`, `BarElement`, `CategoryScale`, `LinearScale` e `Tooltip`, per tenere il bundle piccolo. La legenda è in HTML, non quella di Chart.js.
- **Caricamento**: `ChartCanvas` importa `chart.js` con `import()` dinamico, quindi la pagina di login non lo scarica.

| Grafico | Dove | Tipo | Dati |
|---|---|---|---|
| Slot occupati | pannello Partita | ciambella (usati / liberi) | `server.slotsUsed`, `server.slotsTotal` |
| Messaggi per impatto | pannello Ultimo log | ciambella (alto / medio / basso) | `LogAnalysis.totals` |
| Mod con più problemi | pannello Ultimo log | barre orizzontali impilate per impatto, prime 3 | `LogAnalysis.mods.reports[].counts` |

- **Solo istantanee**: nessun grafico nel tempo, perché richiederebbe uno storico, escluso dalla v1 [D-08, P-02].
- **Tema**: i colori si leggono dalle variabili CSS con `getComputedStyle` alla creazione e si rileggono quando cambia `prefers-color-scheme` (listener `matchMedia`); nel grafico non c'è nessun colore scritto a mano.
- **Accessibilità**: un `<canvas>` non è leggibile da uno screen reader, quindi accanto a ogni grafico c'è una legenda HTML con etichette e numeri (es. "Alto 212 · Medio 148 · Basso 390") e il canvas ha `role="img"` con un `aria-label` riassuntivo. Il colore non è l'unico indicatore [P-08, P-09].
- **Test**: la configurazione di ogni grafico esce da una funzione pura (es. `buildImpactChart(totals)`), che si prova con Vitest senza canvas [P-07]; il disegno si controlla a mano.
- **CSP**: Chart.js disegna su canvas e non dovrebbe richiedere script o stili esterni. DA VERIFICARE con la CSP attiva (V-9).

---

## 10. Strategia di test [P-07, D-14, D-15]

| Livello | Cosa | Come |
|---|---|---|
| Unità `core/` | parser del feed, del salvataggio e del log; `derive-status`; regole; attribuzione; conflitti | Vitest con i fixture in `tests/fixtures/`, test a tabella sui casi di stato |
| Integrazione `server/` + `api/` | handler con feed, FTP e TCP finti (mock) | Vitest; verifica di codici HTTP, cookie e assenza di segreti nelle risposte |
| Componenti Angular | `StatusKpi` (tutti gli stati), `AnalyzeButton` (cooldown), filtri del Log | Vitest con Angular Testing Library o TestBed |
| Configurazione dei grafici | funzioni pure che producono dati e opzioni di ogni grafico (§9.7) | Vitest, senza canvas |
| Sicurezza | nessun token negli output: test che serializza ogni risposta e cerca il token finto | Vitest |
| Manuale | smoke test sulla Preview Vercel prima di ogni merge su `main`; verifiche V-6, V-7, V-8 al primo deploy | checklist in `03-task.md` |

**Fixture**: `scripts/make-fixtures.ts` legge `samples/` e produce file ridotti e anonimizzati:
- nomi dei giocatori sostituiti con `Giocatore1…N`, anche nelle righe `joined the game`;
- rumore ridotto a 200 righe;
- log tagliato alle sezioni utili, sotto 1 MB.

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
| R-40…R-43 | §5, §6.2, §9.2 |

---

## 12. Decisioni nate dal design (approvate il 2026-10-27, registrate in `decisioni.md`)

| ID | Decisione | Alternative | Motivo |
|---|---|---|---|
| D-17 | Il log analizzato è il `log_*.txt` più recente nella **radice** dell'FTP | file in `logs/` | Verificato: la radice contiene la sessione completa, `logs/` file troncati |
| D-18 | Cooldown dell'analisi con un cookie firmato, per browser | contatore lato server | Senza storage è l'unico limite affidabile; per un sito tra amici basta |
| D-19 | Hash della password con `scrypt` di `node:crypto` | bcrypt, argon2 | Nessuna dipendenza nativa da compilare su Vercel |
| D-20 | Un solo `package.json`, con `core/` puro separato da `server/` e `api/` | monorepo con workspace | Più semplice da gestire per un progetto piccolo |
| D-21 | Il rumore ripetitivo del log viene escluso dai conteggi | conteggio grezzo | Il 95% delle righe è rumore e falserebbe i totali |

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
- Un branch per task: `task/T-xx` (es. `task/T-04`), che si unisce a `dev` con una PR; da `dev` a `main` si rilascia a fine milestone [D-06].
- Messaggi di commit generici, in italiano, di una riga, che spiegano brevemente il lavoro fatto. Esempi: "Aggiungo il parser del feed", "Correggo il timeout del ping", "Scrivo i test dello stato del server". Niente prefissi tipo `feat:` o `fix:`.
- Commit piccoli: uno per passo logico del task, non uno solo alla fine.

### 13.4 Stile Angular e TypeScript
- Guida di stile ufficiale di Angular: nomi dei file `nome.component.ts`, `nome.service.ts`, selettori con prefisso `app-`, una classe per file.
- Componenti `standalone`; niente `NgModule`.
- Stato con `signal`, `computed` ed `effect` (§9.3); `ChangeDetectionStrategy.OnPush` su ogni componente.
- Template con la sintassi `@if`, `@for` e `@switch`, non con `*ngIf` e `*ngFor`.
- Dipendenze con `inject()`.
- Niente `any` (nemmeno esplicito): si usa `unknown` più un controllo del tipo; niente `!` (non-null assertion) senza un commento che spieghi perché è sicuro.
- Tipi condivisi solo da `shared/api-types.ts`; `core/` non importa mai da `server/`, `api/` o `src/`.
- Funzioni sotto le 40 righe; se crescono, si spezzano.
- Un commento di una riga, in italiano, sul **perché** di ogni scelta non ovvia (non su cosa fa il codice).
- Nessun segreto, token o URL del feed nel codice o nei log [P-04].

### 13.5 Integrazione continua (GitHub Actions)
GitHub Actions è il servizio di GitHub che esegue dei comandi in automatico ogni volta che si apre o si aggiorna una PR. Il file è `.github/workflows/ci.yml`.
- Si attiva su ogni PR verso `dev` e `main`.
- Passi: `npm ci`, poi `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`.
- Una PR si unisce solo con la CI verde.
- Nessun segreto nella CI: i test non usano la rete né variabili d'ambiente reali.

