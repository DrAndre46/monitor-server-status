# 03 — Task

Regole:
- Ogni task dura al massimo mezza giornata.
- Ogni task si chiude solo con `npm run typecheck` e `npm test` verdi [P-07]; dopo T-30 con `npm run check` e CI verde.
- Commit e codice seguono le convenzioni di `02-design.md` §13.
- Ogni task si sviluppa sul suo branch `task/T-xx` e si unisce a `dev` con una PR; un rilascio su `main` avviene a fine milestone [D-06].
- Spunta `[x]` quando Andrea conferma il task.
- 🔒 = il task contatta il server di gioco, il feed o l'FTP: serve il permesso esplicito di Andrea prima di eseguirlo [P-03].
- 👤 = il task richiede un'azione di Andrea (account, impostazioni, segreti).

---

## M0 · Fondamenta

- [ ] **T-01 · Inizializzare il progetto**
  - Requisiti: P-07, R-06, D-04/D-22, D-14, D-20
  - File: `package.json`, `angular.json`, `tsconfig*.json`, `vitest.config.ts`, `src/` (app vuota con tema M3 chiaro e scuro), `.env.example`, `vercel.json` (regione `fra1`), `.gitignore`
  - Completato quando: `npm run build`, `npm run typecheck` e `npm test` passano; la pagina vuota mostra il tema M3 e segue il tema del sistema.
  - Test: un test di esempio in `core/` e uno di un componente Angular, per provare che Vitest funziona su entrambi (verifica di D-14).
  - Dipende da: —

- [ ] **T-30 · Lint, Prettier e CI**
  - Requisiti: P-07, D-24, D-26, D-27, D-28
  - File: `eslint.config.js`, `.prettierrc`, `.prettierignore`, `package.json` (script `lint`, `format`, `format:check`, `check`), `.github/workflows/ci.yml`
  - Completato quando: `npm run check` passa in locale; la CI parte su una PR di prova verso `dev` e risulta verde; una violazione voluta (es. un `any`) la fa diventare rossa.
  - Test: nessun test nuovo; la verifica è la PR di prova, poi rimossa.
  - Dipende da: T-01
  - Nota: il file in `.github/workflows/` può richiedere un permesso aggiuntivo del token GitHub 👤: se il push viene rifiutato, ci si ferma e si chiede ad Andrea di creare il file.

- [ ] **T-02 · Collegare Vercel** 👤
  - Requisiti: D-01, D-06, D-13, P-04
  - File: nessuno (configurazione su Vercel), al massimo `vercel.json`
  - Completato quando: il repo è importato su Vercel, `main` va in produzione, `dev` genera le Preview, le Environment Variables sono inserite da Andrea (mai da Claude).
  - Test: manuale, verificando che un push su `dev` crei una Preview e non tocchi la produzione.
  - Dipende da: T-01

- [ ] **T-03 · Fixture anonimizzate**
  - Requisiti: P-06, D-15
  - File: `scripts/make-fixtures.ts`, `tests/fixtures/*`
  - Completato quando: i fixture (feed, savegame, log ridotto sotto 1 MB) sono in git, senza nomi reali né token.
  - Test: test che verifica che nessun nome presente in `samples/` compaia nei fixture (si salta se `samples/` manca).
  - Dipende da: T-01

## M1 · Online: stato del server e giocatori (prima versione usabile)

- [ ] **T-04 · Configurazione e utilità HTTP**
  - Requisiti: P-04, R-05, D-12
  - File: `server/config.ts`, `server/http.ts` (risposte JSON, `ApiError`, `redact()`, header di sicurezza), `shared/api-types.ts`
  - Completato quando: le env mancanti generano un errore senza mostrarne i valori; `redact()` rimuove token e credenziali da qualsiasi testo.
  - Test: unità su validazione della config e su `redact()`.
  - Dipende da: T-01

- [ ] **T-05 · Hash della password e sessione firmata**
  - Requisiti: R-01, R-02, D-03, D-19
  - File: `server/auth/password.ts`, `server/auth/session.ts`, `scripts/hash-password.ts`
  - Completato quando: `npm run hash-password` genera l'hash; il cookie si firma, si verifica e scade; una firma alterata viene rifiutata.
  - Test: unità su hash/verify, firma, scadenza e manomissione.
  - Dipende da: T-04

- [ ] **T-06 · API di accesso**
  - Requisiti: R-01, R-02, R-03
  - File: `api/login.ts`, `api/logout.ts`, `api/session.ts`, `server/auth/require-session.ts`, `server/auth/login-limit.ts`
  - Completato quando: login corretto → 204 e cookie; login errato → 401 dopo 1 s; 5 errori in 15 min → 429 (best effort); logout cancella il cookie; senza cookie → 401.
  - Test: integrazione degli handler con richieste finte.
  - Dipende da: T-05

- [ ] **T-07 · Login, guard e shell dell'app**
  - Requisiti: R-01…R-03, R-06, D-22
  - File: `src/app/login/*`, `src/app/core/auth.guard.ts`, `src/app/core/auth.interceptor.ts`, `src/app/shell/app-shell.*`, `src/app/app.routes.ts`
  - Completato quando: senza sessione si vede solo il login; dopo il login appare la shell M3 con navigation rail su desktop e barra in basso su telefono; un `401` riporta al login.
  - Test: componente login (errore mostrato), guard, interceptor.
  - Dipende da: T-06

- [ ] **T-08 · Parser del feed**
  - Requisiti: R-12, R-20, R-30
  - File: `core/feed/parse-feed.ts`
  - Completato quando: dal fixture si ottengono server, slot, giocatori (con `uptime` in minuti) e mod attive; un XML non valido genera un errore tipizzato.
  - Test: unità sul fixture del feed acceso e su XML malformato.
  - Dipende da: T-03

- [ ] **T-09 · Lettura del feed e ping**
  - Requisiti: R-10, R-13, P-04
  - File: `server/sources/feed.ts`, `server/sources/ping.ts`
  - Completato quando: il feed ha un timeout di 5 s e il ping TCP di 2 s; gli errori sono tipizzati e l'URL con il token non compare mai negli errori.
  - Test: integrazione con `fetch` e socket finti (successo, timeout, errore).
  - Dipende da: T-04

- [ ] **T-10 · Stato del server (base) e API status**
  - Requisiti: R-10, R-11, R-12, R-13, R-20
  - File: `core/status/derive-status.ts`, `api/status.ts`
  - Completato quando: `/api/status` restituisce IN_GIOCO, IN_ATTESA o IRRAGGIUNGIBILE; se il feed risponde senza partita restituisce FERMA in modo provvisorio, in attesa di T-28.
  - Test: test a tabella sugli stati; integrazione dell'handler.
  - Dipende da: T-06, T-08, T-09

- [ ] **T-11 · StatusStore e freschezza dei dati**
  - Requisiti: R-04, R-05
  - File: `src/app/core/status.store.ts`, `src/app/shared/freshness-badge.*`
  - Completato quando: polling ogni 60 s solo con la scheda visibile; refresh immediato al ritorno sulla scheda; in caso di errore resta l'ultimo dato, segnato "non aggiornato".
  - Test: store con timer finti e `visibilitychange` simulato.
  - Dipende da: T-07, T-10

- [ ] **T-12 · Card di stato (variante A) e riepilogo nella Home**
  - Requisiti: R-10, R-11, R-12, R-13, D-23
  - File: `src/app/home/*`, `src/app/shared/server-status-card.*`, `src/app/shared/ping-badge.*`
  - Completato quando: la Home mostra la card tonale M3 per ogni stato (colore, icona, etichetta, chip) e il riepilogo della partita, anche su uno schermo di 360 px.
  - Test: componente con tutti e 5 gli stati.
  - Dipende da: T-11

- [ ] **T-13 · Pagina Utenti online**
  - Requisiti: R-20
  - File: `src/app/players/*`
  - Completato quando: elenco con nome, badge Admin e "connesso da X min"; con zero giocatori compare un messaggio vuoto.
  - Test: componente con lista piena e lista vuota.
  - Dipende da: T-11

- [ ] **T-14 · Immagine della mappa**
  - Requisiti: R-12, P-04
  - File: `api/map.ts`, aggiornamento di `server-status-card` o del riepilogo
  - Completato quando: `/api/map` fa da proxy al JPG con `Cache-Control: private, max-age=300`; se fallisce compare un segnaposto.
  - Test: integrazione dell'handler con risposta finta.
  - Dipende da: T-09, T-12

- [ ] **T-15 · Primo rilascio e verifiche** 🔒 👤
  - Requisiti: P-11, V-7, V-8
  - File: nessuno (PR `dev` → `main`), checklist in questo file
  - Completato quando: la produzione mostra stato e giocatori reali; il ping TCP funziona oppure si usa il fallback (V-7); il peso della mappa è annotato (V-8).
  - Test: smoke test manuale su Preview e produzione.
  - Dipende da: T-02, T-12, T-13, T-14

## M2 · Analisi del log

- [ ] **T-16 · Prova FTPS da Vercel** 🔒
  - Requisiti: R-40, P-11, V-6, D-17
  - File: `server/sources/ftp.ts` (connessione, elenco della radice, file `log_*.txt` più recente)
  - Completato quando: da una Preview Vercel la connessione FTPS riesce e restituisce nome e dimensione del log in corso. Se fallisce, ci si ferma e si propone una modifica alle spec.
  - Test: integrazione con client FTP finto; prova reale una tantum, con permesso.
  - Dipende da: T-15

- [ ] **T-17 · Tokenizer del log**
  - Requisiti: R-41
  - File: `core/log/tokenize.ts`
  - Completato quando: righe con e senza timestamp, tutti i livelli osservati, tag `[X]` e call stack uniti al messaggio.
  - Test: unità sul fixture del log, con conteggi attesi per livello.
  - Dipende da: T-03

- [ ] **T-18 · Rumore ripetitivo**
  - Requisiti: R-41, D-21
  - File: `core/log/noise.ts`
  - Completato quando: `Current located pallets` + numero viene riconosciuto come rumore e contato, ma non mostrato.
  - Test: unità sul fixture.
  - Dipende da: T-17

- [ ] **T-19 · Inventario delle mod**
  - Requisiti: R-30, R-32
  - File: `core/log/inventory.ts`
  - Completato quando: presenti = 1000, attive = 1006 + DLC, scartate = 2 con il motivo, e le versioni con spazi vengono lette correttamente (valori del campione).
  - Test: unità sul fixture.
  - Dipende da: T-17

- [ ] **T-20 · Regole e spiegazioni in italiano**
  - Requisiti: R-41
  - File: `core/log/rules.ts`
  - Completato quando: almeno l'80% dei messaggi Error e Warning del fixture è classificato; il resto finisce in "non classificati".
  - Test: unità sulla copertura e su ogni regola.
  - Dipende da: T-17

- [ ] **T-21 · Attribuzione alla mod**
  - Requisiti: R-42
  - File: `core/log/attribute.ts`
  - Completato quando: i 6 metodi funzionano nell'ordine previsto, con certezza "certa" o "probabile".
  - Test: un caso per metodo, più il caso "Gioco / sconosciuta".
  - Dipende da: T-19, T-20

- [ ] **T-22 · Analisi completa e API**
  - Requisiti: R-14, R-40, R-43, D-18
  - File: `core/log/analyze.ts`, `api/log/analyze.ts`, `server/auth/cooldown.ts`
  - Completato quando: `POST /api/log/analyze` scarica in streaming il log e restituisce `LogAnalysis` (max 3 esempi per gruppo); un secondo clic entro 60 s → 429 con `retryAfterSec`.
  - Test: `analyze` sul fixture, handler con FTP finto, cooldown.
  - Dipende da: T-16, T-18, T-21

- [ ] **T-23 · Pulsante di analisi e riepilogo nella Home**
  - Requisiti: R-14, R-40
  - File: `src/app/core/analysis.store.ts`, `src/app/shared/analyze-button.*`, `src/app/home/log-summary-card.*`
  - Completato quando: il pulsante mostra avanzamento e conto alla rovescia; il riepilogo mostra i totali per impatto e le 3 mod peggiori; l'analisi resta in `sessionStorage`.
  - Test: componente (cooldown) e store.
  - Dipende da: T-22, T-12

- [ ] **T-24 · Pagina Log**
  - Requisiti: R-41, R-42, R-43
  - File: `src/app/log/*`
  - Completato quando: filtri per mod, impatto e livello, ricerca testuale, gruppi espandibili con esempi e call stack, e filtro da query string (`?mod=`).
  - Test: componente dei filtri e del raggruppamento.
  - Dipende da: T-23

## M3 · Mod e conflitti

- [ ] **T-25 · API mod e tabella delle mod**
  - Requisiti: R-30
  - File: `api/mods.ts`, `src/app/mods/mod-table.*`
  - Completato quando: la tabella M3 mostra le mod attive, con ricerca e filtro attive / non attive (le non attive arrivano dall'analisi del log).
  - Test: handler e componente.
  - Dipende da: T-10, T-19

- [ ] **T-26 · Salvataggio e indizi di conflitto**
  - Requisiti: R-33, D-09
  - File: `core/savegame/parse-savegame.ts`, `core/log/conflicts.ts`, aggiornamento di `api/log/analyze.ts` (lettura di `careerSavegame.xml` via FTP)
  - Completato quando: i 5 tipi di indizio sono rilevati con il loro grado di affidabilità.
  - Test: unità per tipo, sui fixture.
  - Dipende da: T-22

- [ ] **T-27 · Pagina Mod: problemi, scartate e conflitti**
  - Requisiti: R-31, R-32, R-33, D-10
  - File: `src/app/mods/*`
  - Completato quando: le liste sono ordinate per impatto o affidabilità, includono anche le mod con soli avvisi bassi e portano al Log filtrato.
  - Test: componente.
  - Dipende da: T-25, T-26, T-24

## M4 · Stati completi e rifinitura

- [ ] **T-28 · Stati "In avvio" e "Partita ferma"** 🔒
  - Requisiti: R-10, R-11, V-1, V-2
  - File: `core/status/derive-status.ts`, `core/status/startup-progress.ts`, `api/status.ts`
  - Completato quando: con il campione del feed a partita ferma (V-1) lo stato è riconosciuto; l'avvio mostra fase e percentuale; il refresh rallenta a 120 s.
  - Test: test a tabella con i nuovi fixture.
  - Dipende da: campione `feed-fermo.xml`, T-16, T-12
  - Bloccato finché manca V-1.

- [ ] **T-29 · Sicurezza e accessibilità finali, rilascio v1** 👤
  - Requisiti: P-04, P-05, P-08, R-06
  - File: `vercel.json` (header CSP), `tests/no-secrets.test.ts`
  - Completato quando: la CSP è attiva; un test serializza ogni risposta delle API e verifica che il token finto non compaia mai; c'è stato un controllo manuale di contrasto e tastiera; PR `dev` → `main`.
  - Test: test anti-segreti; smoke test in produzione.
  - Dipende da: tutti i task precedenti

---

## Dipendenze (sintesi)

```
T-01 ─┬─ T-02 ───────────────────────────────┐
      ├─ T-03 ─┬─ T-08 ─┐                     │
      │        ├─ T-17 ─┼─ T-18 ─────────┐    │
      │        │        ├─ T-19 ─┬─ T-21 ┤    │
      │        │        └─ T-20 ─┘       │    │
      └─ T-04 ─┬─ T-05 ─ T-06 ─ T-07 ─┐  │    │
               └─ T-09 ───────────────┤  │    │
                         T-10 ◄───────┘  │    │
                         T-11 ─ T-12 ─┬─ T-13 │
                                      └─ T-14 ┴─ T-15 (rilascio M1)
T-15 ─ T-16 ─┬─ T-22 ─┬─ T-23 ─ T-24 ─┐
             │        └─ T-26 ─────────┼─ T-27
             └─ T-28 (anche V-1)       │
T-10 + T-19 ─ T-25 ────────────────────┘
tutto ─ T-29 (rilascio v1)
```

## Checklist del primo deploy (T-15, T-16)
- [ ] Web API Interval portato a 60 s nell'interfaccia GIANTS 👤
- [ ] V-6: FTPS da Vercel `fra1`
- [ ] V-7: porta 10000 in TCP
- [ ] V-8: peso dell'immagine della mappa
