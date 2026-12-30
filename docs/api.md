# API

Le API sono le funzioni serverless in `api/`. Le usa solo l'app Angular dello stesso sito: non sono pensate come API pubblica. I tipi di richieste e risposte sono in [`shared/api-types.ts`](../shared/api-types.ts), l'unica fonte condivisa tra frontend e backend.

## Regole comuni

- Tutte le risposte sono JSON (tranne `/api/map`, che è un'immagine) con `Cache-Control: no-store`.
- Tutte le API tranne `login` e `logout` richiedono una **sessione valida**: il cookie `fs25_session` (vedi [sicurezza](sicurezza.md)). Senza, la risposta è `401` con `{ "error": "UNAUTHENTICATED" }`. La sessione si controlla **prima** di contattare il server di gioco.
- Un metodo HTTP non previsto riceve `405`.
- Ogni risposta d'errore ha la forma `{ "error": "<CODICE>", "message": "<testo in italiano>", "retryAfterSec"?: <numero> }`. Il messaggio non contiene mai indirizzi, credenziali o token.
- Su ogni risposta delle API ci sono gli header `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e `X-Frame-Options: DENY`.

## Accesso

| Metodo e percorso | Corpo | Risposta | Errori |
|---|---|---|---|
| `POST /api/login` | `{ "username": string, "password": string }` (al massimo 4096 caratteri in tutto) | `204` + `Set-Cookie` della sessione | `401 INVALID_CREDENTIALS`, `429 TOO_MANY_ATTEMPTS` |
| `POST /api/logout` | — | `204` + cookie cancellato. Funziona anche con la sessione scaduta | — |
| `GET /api/session` | — | `200 { "user": string, "expiresAt": ISO }` | `401` |

## Lettura dei dati

| Metodo e percorso | Cosa restituisce | Errori oltre al `401` |
|---|---|---|
| `GET /api/status` | `StatusResponse`: stato del server, dati della partita, giocatori, ping, `commandsEnabled` | `500 INTERNAL` (feed non leggibile), `502 FEED_UNAVAILABLE` |
| `GET /api/mods` | `ModsResponse`: le mod attive della partita (nome tecnico, titolo, autore, versione, DLC sì/no). A partita ferma, solo in Production, l'elenco viene dalla pagina Mod di GIANTS | `500`, `502 FEED_UNAVAILABLE`; a partita ferma anche `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT` |
| `GET /api/map` | `image/jpeg` della mappa, `Cache-Control: private, max-age=300` | `502 FEED_UNAVAILABLE` |
| `POST /api/log/analyze` | `LogAnalysis`: totali per impatto, gruppi di messaggi spiegati, rapporto per mod, indizi di conflitto, informazioni di sessione | `429 COOLDOWN`, `502 GIANTS_LOGIN_FAILED`, `502 LOG_UNAVAILABLE`, `504 TIMEOUT` |

`/api/log/analyze` è un `POST` perché non è idempotente: consuma il cooldown di 60 s. Se il salvataggio non si riesce a leggere, l'analisi esce lo stesso con `savegameRead: false` e senza i due indizi che lo richiedono.

`StatusResponse` in sintesi:

```ts
{
  state: 'IN_GIOCO' | 'IN_ATTESA' | 'IN_AVVIO' | 'FERMA' | 'IRRAGGIUNGIBILE';
  checkedAt: string;                       // ISO
  server: { name; mapName; version; slotsUsed; slotsTotal } | null;
  players: { name; isAdmin; connectedMinutes; vehicle: {...} | null }[];  // mai le coordinate
  activeModCount: number | null;
  ping: { ms: number; method: 'tcp' | 'feed' } | null;
  startup: StartupProgress | null;         // oggi sempre null
  runningSince: string | null;             // oggi sempre null
  notes: string[];
  commandsEnabled: boolean;                // false fuori da Production
}
```

Con la sessione valida `/api/status` risponde `200` anche quando il feed non risponde: `IRRAGGIUNGIBILE` è uno stato valido, non un errore.

## Comandi del server

Solo in **Production**, con sessione valida, `POST`, header `Origin` dello stesso sito e al massimo un comando al minuto. Rispondono `204`. Per Ferma e Avvia il `204` arriva solo dopo che il sito ha riletto la pagina GIANTS e visto lo stato cambiato (GIANTS risponde `303` anche a un comando ignorato); Riavvia usa lo stesso invio ma non ha la verifica sulla pagina.

| Metodo e percorso | Quando è ammesso | Note |
|---|---|---|
| `POST /api/server/stop` | Stato `IN_GIOCO` o `IN_ATTESA` | Disconnette i giocatori |
| `POST /api/server/restart` | Stato `IN_GIOCO` o `IN_ATTESA` | Disconnette i giocatori |
| `POST /api/server/start` | Stato `FERMA` | Rimanda le impostazioni lette dalla pagina GIANTS; rifiuta se mancano campi attesi |
| `GET /api/server/start-settings` | Production, stato `FERMA` | Sola lettura: restituisce le impostazioni che Avvia manderebbe (slot, mappa, partita nuova sì/no, lingua, minuti del salvataggio automatico, pausa se vuota, crossplay). Non invia nulla a GIANTS |

Errori dei comandi, oltre a `401`: `403 FORBIDDEN_ORIGIN`, `403 COMMANDS_DISABLED`, `409 STATE_CONFLICT`, `429 COOLDOWN`, `502 FEED_UNAVAILABLE`, `502 GIANTS_LOGIN_FAILED`, `502 COMMAND_FAILED`, `504 TIMEOUT`.

## Gestione delle mod

Tutte le rotte stanno in un'unica funzione, `api/mods/[action].ts` (limite di 12 funzioni di Vercel Hobby). Sono ammesse solo in Production; le azioni che scrivono richiedono anche **partita ferma**, sessione, `Origin` e un'attesa di 60 s (un cookie diverso da quello dei comandi del server).

| Metodo e percorso | Corpo | Risposta |
|---|---|---|
| `GET /api/mods/installed` | — | `InstalledModsResponse`: tutte le mod del server (attive e no), con titolo, versione, autore, peso, quali mod attive le richiedono, e i nomi delle mod richieste dal salvataggio (`null` se il salvataggio non si legge). Sola lettura, nessuna attesa |
| `POST /api/mods/activate` | `{ "files": string[] }` (da 1 a 5 nomi `.zip`) | `ModsActionResponse`: l'elenco riletto da GIANTS |
| `POST /api/mods/deactivate` | `{ "files": string[] }` (da 1 a 5) | `ModsActionResponse` |
| `POST /api/mods/delete` | `{ "file": string }` | `ModsActionResponse` |
| `POST /api/mods/upload-token` | corpo di `handleUpload` di `@vercel/blob` (solo l'evento `blob.generate-client-token`) | `{ type, clientToken }` per caricare sul Blob privato. Non contatta GIANTS e non ha attesa |
| `POST /api/mods/upload-forward` | `{ "pathname": string }` (il percorso del Blob caricato) | `ModsActionResponse` con l'elenco riletto |

Il corpo è al massimo di 2048 caratteri; quello di attiva, disattiva ed elimina ha una sola chiave. I nomi dei file devono rispettare `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,115}\.zip$` (niente `/`, niente `..`). Un'azione non ammessa dallo stato dà `409 STATE_CONFLICT`; un corpo fuori forma dà `400 INVALID_REQUEST`; senza `BLOB_READ_WRITE_TOKEN` le due rotte dello zip danno `503 UPLOAD_NOT_CONFIGURED`.

## Codici di errore

| Codice | HTTP | Significato |
|---|---|---|
| `UNAUTHENTICATED` | 401 | Nessuna sessione valida (mancante, alterata o scaduta: non si dice quale) |
| `INVALID_CREDENTIALS` | 401 | Utente o password errati (non si dice quale) |
| `TOO_MANY_ATTEMPTS` | 429 | Troppi login falliti da questo indirizzo; `retryAfterSec` dice quando riprovare |
| `COOLDOWN` | 429 | Attesa di 60 s non ancora trascorsa; `retryAfterSec` |
| `FORBIDDEN_ORIGIN` | 403 | Comando partito da un indirizzo diverso da quello del sito |
| `COMMANDS_DISABLED` | 403 | Comandi disattivati fuori da Production |
| `STATE_CONFLICT` | 409 | Il comando non è ammesso nello stato riletto del server |
| `INVALID_REQUEST` | 400 | Corpo mancante o fuori forma |
| `FEED_UNAVAILABLE` | 502 | Il feed non risponde o non è utilizzabile |
| `GIANTS_LOGIN_FAILED` | 502 | L'interfaccia GIANTS ha rifiutato il login admin |
| `LOG_UNAVAILABLE` | 502 | Log non raggiungibile o pagina inattesa |
| `COMMAND_FAILED` | 502 | GIANTS non ha confermato il comando: lo stato va controllato prima di riprovare |
| `TIMEOUT` | 504 | Il server di gioco non ha risposto in tempo (un comando potrebbe essere partito lo stesso) |
| `UPLOAD_NOT_CONFIGURED` | 503 | Manca la variabile del Blob: il caricamento degli zip è spento |
| `INTERNAL` | 500 | Errore del sito (per esempio variabile d'ambiente mancante); il dettaglio è solo nei log di Vercel |

## Timeout e limiti

| Cosa | Valore |
|---|---|
| Feed e immagine della mappa | 5 s; risposta fino a 8 MB (mappa 4 MB) |
| Ping TCP | 2 s |
| Richieste all'interfaccia GIANTS (login, log, pagina iniziale) | 8 s e 8 MB; nessun reindirizzamento seguito |
| Pagina Mod di GIANTS (circa 5 MB) | 25 s e 16 MB |
| Inoltro di uno zip a GIANTS | fino a 260 s (funzione con `maxDuration` 300 s, solo `api/mods/[action].ts`) |
| Zip dal sito | fino a 1 GiB |
| Login | 5 tentativi falliti ogni 15 minuti per indirizzo; ritardo di 1 s su ogni errore |
