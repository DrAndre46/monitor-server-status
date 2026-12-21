# 03 — Task

Regole:
- Ogni task dura al massimo mezza giornata.
- Ogni task si chiude solo con `npm run typecheck` e `npm test` verdi [P-07]; dopo T-30 con `npm run check` e CI verde.
- Commit e codice seguono le convenzioni di `02-design.md` §13.
- Ogni task si sviluppa direttamente su `dev` [D-44]; il branch `task/T-xx` con una PR verso `dev` si usa solo se Andrea lo chiede per quel task. Il push lo decide sempre Andrea. Un rilascio su `main` avviene a fine milestone [D-06].
- Spunta `[x]`, in un commit a parte, quando Andrea conferma il task.
- 🔒 = il task contatta il server di gioco, il feed o l'interfaccia GIANTS: serve il permesso esplicito di Andrea prima di eseguirlo [P-03].
- 👤 = il task richiede un'azione di Andrea (account, impostazioni, segreti).

---

## M0 · Fondamenta

- [x] **T-01 · Inizializzare il progetto**
  - Requisiti: P-07, D-29, D-14, D-20
  - File: `package.json`, `angular.json`, `tsconfig*.json`, `vitest.config.ts`, `src/` (app Angular vuota), `.env.example`, `vercel.json` (regione `fra1`), `.gitignore`
  - Completato quando: `npm run build`, `npm run typecheck` e `npm test` passano; l'app vuota si apre in locale. Colori e tema si aggiungono in T-31.
  - Test: un test di esempio in `core/` e uno di un componente Angular, per provare che Vitest funziona su entrambi (verifica di D-14).
  - Dipende da: —

- [x] **T-30 · Lint, Prettier e CI**
  - Requisiti: P-07, D-24, D-26, D-27, D-28
  - File: `eslint.config.js`, `.prettierrc`, `.prettierignore`, `package.json` (script `lint`, `format`, `format:check`, `check`), `.github/workflows/ci.yml`
  - Completato quando: `npm run check` passa in locale; la CI parte su una PR di prova verso `dev` e risulta verde; una violazione voluta (es. un `any`) la fa diventare rossa.
  - Test: nessun test nuovo; la verifica è la PR di prova, poi rimossa.
  - Dipende da: T-01
  - Nota: il file in `.github/workflows/` può richiedere un permesso aggiuntivo del token GitHub 👤: se il push viene rifiutato, ci si ferma e si chiede ad Andrea di creare il file.

- [x] **T-31 · Token CSS, stile di base e icone**
  - Requisiti: P-08, R-06, D-11, D-29, D-32
  - File: `src/styles/tokens.css`, `src/styles/base.css` (reset, tipografia, classi `.card`, `.badge`, `.btn`), `src/app/shared/icon.*` (componente `Icon` con le icone SVG di §9.5)
  - Completato quando: la pagina vuota usa i token di `02-design.md` §9.5 e segue il tema del sistema (scuro come base, chiaro con `prefers-color-scheme: light`); nei componenti non c'è nessun colore scritto a mano; il contrasto di testo e colori di stato è almeno 4,5:1 in entrambi i temi.
  - Test: componente `Icon` (mostra l'SVG giusto per nome e ignora un nome sconosciuto); colori e contrasti si controllano a mano nei due temi.
  - Dipende da: T-01

- [x] **T-02 · Collegare Vercel** 👤
  - Requisiti: D-01, D-06, D-13, P-04
  - File: nessuno (configurazione su Vercel), al massimo `vercel.json`
  - Completato quando: il repo è importato su Vercel, `main` va in produzione, `dev` genera le Preview, le Environment Variables di `02-design.md` §8 (account admin GIANTS compreso) sono inserite da Andrea (mai da Claude).
  - Test: manuale, verificando che un push su `dev` crei una Preview e non tocchi la produzione.
  - Dipende da: T-01

- [x] **T-03 · Fixture anonimizzate**
  - Requisiti: P-06, D-15
  - File: `scripts/make-fixtures.ts`, `tests/fixtures/*`
  - Completato quando: i fixture (feed e savegame con BOM, i due log di Bisect ridotti sotto 1 MB, la pagina `logs-page.html` ricostruita) sono in git, senza nomi reali né token.
  - Test: test che verifica che nessun nome presente in `samples/` compaia nei fixture, anche nelle righe `joined the game`, `left the game` e `lost connection to the game` (si salta se `samples/` manca).
  - Dipende da: T-01

- [x] **T-35 · Campioni dello stesso momento** 👤
  - Requisiti: V-3, V-4, V-5, V-12
  - File: `samples/` (fuori da git), aggiornamento di `samples/LEGGIMI.md`
  - Completato quando: con il server acceso e almeno due giocatori connessi, entro 5 minuti sono scaricati `feed-2.xml` (feed), `careerSavegame-2.xml` (salvataggio) e la pagina LOG FILES salvata come HTML; i codici e le credenziali non sono comparsi in chat.
  - Test: nessuno; Claude confronta uptime, conteggio delle mod e giocatori, e aggiorna V-3, V-4 e V-5.
  - Esito (2026-11-10): in `samples/` ci sono `feed-2.xml`, `careerSavegame-2.xml` e `careerSavegame-3.xml` (prima e dopo l'autosave delle 19:01), `logs-2.html` e `logs-3.html`, con 4 giocatori connessi. V-3, V-4, V-12 e V-13 chiuse (log in UTC), V-5 in parte (D-70). Confermato da Andrea il 2026-11-10.
  - Dipende da: — (non urgente: serve prima di T-25)
  - 👤 Lo fa Andrea. Se serve, un secondo campione con la partita ferma (V-1) si prende con Davide, per T-28.

## M1 · Online: stato del server e giocatori (prima versione usabile)

- [x] **T-04 · Configurazione e utilità HTTP**
  - Requisiti: P-04, R-05, D-12
  - File: `server/config.ts`, `server/http.ts` (risposte JSON, `ApiError`, `redact()`, header di sicurezza), `shared/api-types.ts`
  - Completato quando: le env mancanti generano un errore senza mostrarne i valori; `redact()` rimuove token e credenziali da qualsiasi testo.
  - Test: unità su validazione della config e su `redact()`.
  - Dipende da: T-01

- [x] **T-05 · Hash della password e sessione firmata**
  - Requisiti: R-01, R-02, D-03, D-19
  - File: `server/auth/password.ts`, `server/auth/session.ts`, `scripts/hash-password.ts`
  - Completato quando: `npm run hash-password` genera l'hash; il cookie si firma, si verifica e scade; una firma alterata viene rifiutata.
  - Test: unità su hash/verify, firma, scadenza e manomissione.
  - Nota (D-66): la parte sull'hash (`password.ts`, `hash-password.ts`) è sostituita da T-36; resta la sessione firmata.
  - Dipende da: T-04

- [x] **T-06 · API di accesso**
  - Requisiti: R-01, R-02, R-03
  - File: `api/login.ts`, `api/logout.ts`, `api/session.ts`, `server/auth/require-session.ts`, `server/auth/login-limit.ts`
  - Completato quando: login corretto → 204 e cookie; login errato → 401 dopo 1 s; 5 errori in 15 min → 429 (best effort); logout cancella il cookie; senza cookie → 401.
  - Test: integrazione degli handler con richieste finte.
  - Dipende da: T-05

- [x] **T-07 · Login, guard e interceptor**
  - Requisiti: R-01…R-03, D-29
  - File: `src/app/login/*`, `src/app/core/auth.ts` (servizio `Auth`), `src/app/core/auth-guard.ts`, `src/app/core/auth-interceptor.ts`, `src/app/app.routes.ts`, `src/app/home/*` (Home provvisoria, vuota fino a T-12) (nomi: D-49)
  - Completato quando: senza sessione si vede solo il login (campi con etichetta, errore in italiano); dopo il login si arriva alla Home, per ora vuota; un `401` riporta al login.
  - Test: componente login (errore mostrato), guard, interceptor.
  - Dipende da: T-06, T-31

- [x] **T-32 · Shell della dashboard: sidebar, topbar e menu mobile**
  - Requisiti: R-03, R-06, D-30, D-32
  - File: `src/app/shell/app-shell.*`, `src/app/shell/sidebar.*`, `src/app/shell/topbar.*`, `src/app/app.routes.ts` (pagine protette dentro la shell), `src/app/home/home.html` (titolo e `<main>` passano alla shell)
  - Completato quando: dopo il login appaiono la sidebar (4 voci con icona, voce attiva evidenziata) e la topbar con titolo della pagina ed "Esci"; sotto i 900 px la sidebar sparisce e il pulsante ☰ apre un `<dialog>` con le stesse voci, che si chiude con Esc, con ✕ o scegliendo una voce (D-50); nessuno scroll orizzontale a 360 px.
  - Test: componente shell (voce attiva, apertura e chiusura del menu mobile, "Esci" chiama il logout).
  - Dipende da: T-07, T-31

- [x] **T-08 · Parser del feed**
  - Requisiti: R-12, R-20, R-30
  - File: `core/feed/parse-feed.ts`
  - Completato quando: dal fixture si ottengono server, slot (8), giocatori (con `uptime` in minuti) e mod attive (1001, di cui 9 DLC); il BOM iniziale e le entità XML nei titoli (`&amp;`) non danno problemi; un XML non valido genera un errore tipizzato.
  - Test: unità sul fixture del feed acceso e su XML malformato.
  - Dipende da: T-03

- [x] **T-09 · Lettura del feed e ping**
  - Requisiti: R-10, R-13, P-04
  - File: `server/sources/feed.ts`, `server/sources/ping.ts`
  - Completato quando: il feed ha un timeout di 5 s e il ping TCP di 2 s; gli errori sono tipizzati e l'URL con il token non compare mai negli errori.
  - Test: integrazione con `fetch` e socket finti (successo, timeout, errore).
  - Dipende da: T-04

- [x] **T-10 · Stato del server (base) e API status**
  - Requisiti: R-10, R-11, R-12, R-13, R-20
  - File: `core/status/derive-status.ts`, `api/status.ts`
  - Completato quando: `/api/status` restituisce IN_GIOCO, IN_ATTESA o IRRAGGIUNGIBILE; se il feed risponde senza partita restituisce FERMA in modo provvisorio, in attesa di T-28.
  - Test: test a tabella sugli stati; integrazione dell'handler.
  - Dipende da: T-06, T-08, T-09

- [x] **T-11 · StatusStore e freschezza dei dati**
  - Requisiti: R-04, R-05
  - File: `src/app/core/status-store.ts` (nome: D-55), `src/app/shared/freshness-badge.*`, `src/app/shared/toast.*`, aggiornamento di `topbar` (ultimo controllo e "Aggiorna ora")
  - Completato quando: polling ogni 60 s solo con la scheda visibile; refresh immediato al ritorno sulla scheda; la topbar mostra "aggiornato alle HH:mm" e il pulsante "Aggiorna ora"; in caso di errore resta l'ultimo dato, segnato "non aggiornato", e compare un avviso in italiano.
  - Test: store con timer finti e `visibilitychange` simulato; componente `Toast`.
  - Dipende da: T-32, T-10

- [x] **T-12 · Riga di indicatori e pannelli nella Home**
  - Requisiti: R-10, R-11, R-12, R-13, R-14, D-30, D-31
  - File: `src/app/home/*`, `src/app/shared/kpi-card.*`, `src/app/shared/status-kpi.*`, `src/app/shared/panel.*`, `src/app/shared/ping-badge.*`, `src/app/shared/server-summary.*`
  - Completato quando: la Home mostra la riga di indicatori (Stato, Giocatori, Ping, Mod attive, Errori nel log, con "—" se non c'è un'analisi), l'`StartupPanel` solo in avvio (con dati di prova: quelli reali arrivano con T-28) e il pannello Partita; lo Stato ha colore, icona ed etichetta per tutti e 5 gli stati; il layout regge uno schermo di 360 px.
  - Test: componente `StatusKpi` con tutti e 5 gli stati.
  - Dipende da: T-11

- [x] **T-33 · Grafici con Chart.js e anello degli slot**
  - Requisiti: R-12, R-14, P-08, D-33
  - File: `package.json` (dipendenza `chart.js`), `src/app/shared/chart-canvas.*`, `src/app/shared/charts/*.ts` (funzioni pure di configurazione), aggiornamento del pannello Partita
  - Completato quando: `ChartCanvas` carica Chart.js con `import()`, registra solo i componenti di `02-design.md` §9.7, legge i colori dalle variabili CSS e si aggiorna al cambio di tema; il pannello Partita mostra la ciambella degli slot con legenda HTML e `aria-label`.
  - Test: unità sulla funzione di configurazione degli slot; il disegno si controlla a mano nei due temi.
  - Dipende da: T-12

- [x] **T-13 · Pagina Utenti online**
  - Requisiti: R-20
  - File: `src/app/players/*`, aggiornamento della Home (pannello "Giocatori online")
  - Completato quando: elenco con nome, badge Admin e "connesso da X min", nella pagina e nel pannello della Home; con zero giocatori compare un messaggio vuoto.
  - Test: componente con lista piena e lista vuota.
  - Dipende da: T-12

- [x] **T-14 · Immagine della mappa**
  - Requisiti: R-12, P-04
  - File: `api/map.ts`, aggiornamento del pannello Partita (`server-summary`)
  - Completato quando: `/api/map` fa da proxy al JPG con `Cache-Control: private, max-age=300`; se fallisce compare un segnaposto.
  - Test: integrazione dell'handler con risposta finta.
  - Dipende da: T-09, T-12

- [x] **T-36 · Password in chiaro nelle env** 👤
  - Requisiti: R-01, P-04, P-05, D-66
  - File: `server/config.ts` (`AUTH_PASSWORD` al posto di `AUTH_PASSWORD_HASH`, minimo 8 caratteri; il valore entra in `sensitiveValues()`), `api/login.ts` (confronto a tempo costante), `.env.example`, `package.json` (via lo script `hash-password`); tolti `server/auth/password.ts`, `scripts/hash-password.ts` e i loro test
  - Completato quando: il login funziona con `AUTH_PASSWORD`; password o utente sbagliati danno `401` dopo 1 s; con meno di 8 caratteri `loadConfig` segnala la variabile senza mostrarne il valore; `AUTH_PASSWORD_HASH` e `scrypt` non compaiono più nel codice; la password non compare in log né errori; `npm run check` verde.
  - Test: config (mancante, troppo corta, valida), login (corretta, password sbagliata, utente sbagliato, richieste in parallelo), `redact()` con la password.
  - Dipende da: T-06
  - 👤 Andrea mette `AUTH_PASSWORD` su Vercel al posto di `AUTH_PASSWORD_HASH` (Production + Preview, Sensitive) e rifà il Redeploy.

> Modifiche chieste da Andrea il 5/11 prima di `release/m1` (D-67, D-68): T-12, T-13 e T-33 restano chiusi; il lavoro nuovo sta in T-37, T-38 e T-39.

- [x] **T-37 · Home: pannello Mappa, via «Giocatori online» e anello degli slot, riga dello Stato**
  - Requisiti: R-10, R-12, D-67
  - File: `src/app/home/home.html` e `home.css`, `src/app/shared/server-summary.*`, `src/app/shared/status-kpi.ts`; tolti `src/app/shared/charts/slots-chart.ts` e il suo test (`ChartCanvas`, `chart-setup` e `chart.js` restano per T-23)
  - Completato quando: la Home non mostra più «Giocatori online»; il pannello si chiama «Mappa», l'immagine riempie la larghezza e sotto c'è il sottotitolo «Partita» con Nome, Mappa e Versione; l'anello degli slot e il suo segnaposto non ci sono più; da 900 px la Mappa sta nella colonna di destra e quella di sinistra è vuota, sotto i 900 px c'è una sola colonna; in gioco la riga di supporto dello Stato dice solo «Acceso alle HH:mm» (nessuna riga se `runningSince` è `null`, come in M1), mentre gli altri stati restano come in D-57 (in attesa con la nota della pausa); nessuno scroll orizzontale a 360 px; i tre testi del pannello («—», «Mappa non disponibile», «Nessuna partita attiva») restano; `npm run check` verde.
  - Test: `StatusKpi` (in gioco con e senza `runningSince`, in attesa con la nota, gli altri stati invariati), `ServerSummary` (titolo, sottotitolo, nessun anello), Home (nessun elenco dei giocatori).
  - Dipende da: T-14, T-33

- [x] **T-38 · Dati completi dei giocatori: veicolo nel feed e nel contratto**
  - Requisiti: R-20, D-68
  - File: `core/feed/parse-feed.ts` (abbinamento di `Vehicle@controller` al nome del giocatore), `shared/api-types.ts` (`PlayerVehicle`, `Player.vehicle`), i test che costruiscono un `Player` (`tests/core/parse-feed.test.ts`, `tests/api/status.test.ts`, `tests/make-fixtures.test.ts`, `src/app/players/player-list.spec.ts`)
  - Completato quando: `parseFeed` dà `vehicle` ai giocatori che guidano (nome, categoria, tipo, livelli, AI) e `null` agli altri; senza `fillTypes` o `fillLevels`, o con liste di lunghezza diversa, `levels` è vuoto; se manca `isAIActive` il valore è `null`; con `feed-acceso.xml` Giocatore2, Giocatore3 e Giocatore5 hanno il veicolo e gli altri `null`; nel risultato e in `/api/status` non compare nessuna coordinata; `npm run check` verde.
  - Test: parser sul fixture (a piedi, in veicolo, senza livelli, AI mancante); un test che serializza il risultato e non trova i valori `x/y/z` del fixture; `/api/status` con il feed finto.
  - Dipende da: T-08, T-10

- [x] **T-39 · Pagina Utenti online con tutti i dati**
  - Requisiti: R-20, D-68
  - File: `src/app/players/player-list.*`, `src/app/players/players.*`
  - Completato quando: ogni giocatore mostra nome, badge Admin, «connesso da N min» e, se guida, «Veicolo alla guida» (nome e `categoria · tipo`), «Livelli» (per esempio «DIESEL 308,97 · AIR 3096,56») e «Aiuto automatico (AI) attivo» sì/no («—» se il feed non lo dice); se non guida, «Veicolo alla guida: nessuno»; l'intestazione dice «Giocatori online · N su M slot» e in fondo c'è «N slot liberi su M»; restano i tre testi vuoti di D-59; a 360 px i dati vanno a capo senza scroll orizzontale; nessuna coordinata; `npm run check` verde.
  - Test: componente con giocatore a piedi, giocatore in veicolo, livelli vuoti, AI sconosciuta, lista vuota e «Nessuna partita attiva».
  - Dipende da: T-38, T-13

- [x] **T-15 · Primo rilascio e verifiche** 🔒 👤
  - Requisiti: P-11, V-6, V-7, V-8, D-64, D-65, D-67, D-68, D-73
  - File: `api/tsconfig.json` (D-65), branch `release/m1` con la PR verso `main` (D-64, D-73: senza `specs/`, `tests/`, `scripts/` e `.github/`), checklist in questo file
  - Completato quando: la produzione mostra lo stato reale con il numero di giocatori e, in Utenti online, i giocatori reali, quindi il feed è raggiungibile da Vercel (V-6); il ping TCP funziona oppure si usa il fallback (V-7); il peso della mappa è annotato (V-8).
  - Test: smoke test manuale su Preview e produzione.
  - Dipende da: T-02, T-12, T-13, T-14, T-33, T-36, T-37, T-39

## M2 · Analisi del log

- [x] **T-34 · Parser della pagina dei log**
  - Requisiti: R-40, R-41, D-36
  - File: `core/log/parse-log-page.ts`
  - Completato quando: dalla pagina `logs.html` si ottengono nome del file (`logFile`), `logActive` e testo del log, con entità HTML decodificate e righe divise sia su LF sia su CRLF; una pagina di accesso al posto dei log genera un errore tipizzato; una pagina senza `log_textarea` genera un errore tipizzato.
  - Test: unità su `logs-page.html` (fixture di T-03), su una pagina di accesso finta e su una pagina malformata.
  - Dipende da: T-03

- [x] **T-16 · Client dell'interfaccia GIANTS: login e pagina dei log** 🔒 👤
  - Esito (2026-11-12): verificato con `npm run check` verde (641 test Node e 194 Angular) e con la prova reale da una Preview di `task/T-16` (D-80). Il login è `GET /index.html?login=true&username=…&password=…` (D-78): il `POST` iniziale non apriva la sessione. Da `fra1` il login dura circa 650 ms e la pagina dei log restituisce nome, dimensione e `logActive` del log più recente. La sessione `SessionID` si riusa a istanza calda ma non dopo qualche minuto, e gli accessi del sito non disturbano il pannello. Il rifiuto dell'11/11 sera resta non spiegato. La prova temporanea `api/giants-check.ts` è tolta.
  - Requisiti: R-40, P-11, P-12, D-36, V-2, V-6, V-11
  - File: `server/sources/giants-web.ts`, `tests/giants-readonly.test.ts`
  - Completato quando: il client espone solo `login` e `logsPage` (`02-design.md` §6.4) e rifiuta qualsiasi altra richiesta prima di aprire la connessione; il codice di produzione non contiene `delete_log`; con permesso esplicito di Andrea, da una Preview Vercel il login riesce e la pagina restituisce nome, dimensione e `logActive` del log più recente. Si annotano metodo e percorso del login, durata della sessione e se l'accesso disconnette Davide dal pannello (V-11). Se qualcosa fallisce, ci si ferma e si propone una modifica alle spec.
  - Test: integrazione con `fetch` finto (lista chiusa, nessun reindirizzamento verso un altro host, password assente da errori e log); prova reale una tantum, con permesso.
  - Dipende da: T-15, T-34
  - 👤 Andrea inserisce utente e password admin nelle env di Vercel.

- [x] **T-17 · Tokenizer del log**
  - Requisiti: R-41
  - File: `core/log/tokenize.ts`
  - Completato quando: righe con e senza timestamp, tutti i livelli osservati, tag `[X]` e call stack uniti al messaggio; le righe di evento (`joined the game`, `left the game`, `lost connection to the game`, `Game saved successfully`) sono separate dai messaggi; LF e CRLF danno lo stesso risultato.
  - Test: unità sul fixture del log, con conteggi attesi per livello.
  - Dipende da: T-03

- [x] **T-18 · Rumore ripetitivo**
  - Requisiti: R-41, D-21
  - File: `core/log/noise.ts`
  - Completato quando: `Current located pallets` + numero viene riconosciuto come rumore e contato, ma non mostrato; nei log di Bisect nessuna riga supera la soglia.
  - Test: unità su righe sintetiche `Current located pallets` + numero (i log di Bisect non hanno questo rumore) e sui due log.
  - Dipende da: T-17

- [x] **T-19 · Inventario delle mod**
  - Requisiti: R-30, R-32
  - File: `core/log/inventory.ts`
  - Completato quando: sul log delle 23:54 presenti = 995, DLC disponibili = 11, aggiunte = 990 (981 mod + 9 DLC), non aggiunte = 14 (2 scartate con `Missing title`, 12 non caricate); le versioni con spazi vengono lette bene e `Load mod: Screenshot` non è contata come mod.
  - Test: unità sul fixture.
  - Dipende da: T-17

- [x] **T-20 · Regole e spiegazioni in italiano**
  - Requisiti: R-41
  - File: `core/log/rules.ts`
  - Completato quando: almeno l'80% dei messaggi Error e Warning del fixture è classificato; il resto finisce in "non classificati".
  - Test: unità sulla copertura e su ogni regola.
  - Esito (2026-11-11): 24 regole (D-74), copertura di Error e Warning 93,6% nel log delle 23:54 e 93,5% in quello delle 22:19, ricontrollata con grep; `Missing title` sta solo in `rules.ts` e l'inventario di T-19 non cambia. Corrette tre spiegazioni che i campioni non sostenevano (`spec-already-exists`, `l10n-params`, `distance-textures`). Confermato da Andrea il 2026-11-11.
  - Dipende da: T-17

- [x] **T-21 · Attribuzione alla mod**
  - Esito (2026-11-11): verificato con `npm run check` verde e ricalcolo a parte sui due log: «Gioco / sconosciuta» 541 / 563 su 1109 / 1125 messaggi da spiegare, percorso 488 / 489, citazione 48 / 48, tag 0 / 0, load-mod 5 / 5, vicinanza 23 / 16, stack 4 / 4; load-mod e vicinanza non contraddicono mai i metodi certi (23 e 421 / 420 confronti) e nessun messaggio cita due mod diverse. Stack e «not available anymore» come in D-75.
  - Requisiti: R-42, D-75
  - File: `core/log/attribute.ts` (anche la probabile origine del rumore, D-75), `shared/api-types.ts` (tipo `Attribution` a due forme)
  - Completato quando: i 6 metodi funzionano nell'ordine previsto, con certezza "certa" o "probabile".
  - Test: un caso per metodo, più il caso "Gioco / sconosciuta"; sui due log, conteggi per metodo e nessun disaccordo fra i metodi 4–5 e quelli certi.
  - Dipende da: T-19, T-20

- [x] **T-22 · Analisi completa e API**
  - Esito (2026-11-12): verificato con `npm run check` verde (778 test Node, più 2 saltati che servono `samples/`, e 194 Angular). `POST /api/log/analyze` chiede prima la sessione (401), poi il cooldown e solo dopo contatta GIANTS; ogni analisi rifà il login (D-81). Un secondo clic entro 60 s dà `429 COOLDOWN` con `retryAfterSec` arrotondato per eccesso (mai oltre 60, più `Retry-After`) e senza contattare GIANTS; il cooldown si rinnova anche se l'analisi fallisce. Errori a testo fisso: login rifiutato o pagina di accesso `502 GIANTS_LOGIN_FAILED`, timeout `504 TIMEOUT`, rete, stato HTTP, reindirizzamento, risposta troppo grande o pagina inattesa `502 LOG_UNAVAILABLE`, imprevisto `500 INTERNAL`. `LogAnalysis` ha al massimo 3 esempi diversi per gruppo, orari in ISO con `SERVER_TIMEZONE`, i non classificati raggruppati per testo normalizzato e `version` in `ModReport` (mostrata nella tabella delle mod). Test con `fetch` finto su indirizzi `.invalid`: password, cookie e indirizzi GIANTS non compaiono né nei corpi né negli header né nei log di errore. Nessun contatto con feed, server di gioco o GIANTS.
  - Requisiti: R-14, R-40, R-43, D-18
  - File: `core/log/analyze.ts`, `api/log/analyze.ts`, `server/auth/cooldown.ts`
  - Completato quando: `POST /api/log/analyze` legge il log dall'interfaccia GIANTS e restituisce `LogAnalysis` (max 3 esempi per gruppo); login rifiutato → `502 GIANTS_LOGIN_FAILED`, interfaccia non raggiungibile → `502 LOG_UNAVAILABLE`; un secondo clic entro 60 s → 429 con `retryAfterSec`.
  - Test: `analyze` sul fixture, handler con interfaccia GIANTS finta, cooldown.
  - Approvato da Andrea il 2026-11-12 (D-81, proposta di D-77): `version` in `ModReport`, letta da `Available mod`; la tabella delle mod (T-25) la mostra al posto di «—» (`mod-table.ts` e il suo spec).
  - Dipende da: T-16, T-18, T-21

- [x] **T-23 · Pulsante di analisi e pannello Ultimo log nella Home**
  - Esito (2026-11-12): verificato con `npm run check` verde (778 test Node, più 2 saltati che servono `samples/`, e 301 Angular) e con la build di produzione. Provato in un browser con un'API finta in locale e l'analisi calcolata dal fixture del log delle 23:54 (1038 messaggi: alto 13, medio 639, basso 386): il pulsante mostra «Analisi in corso…» e poi il conto alla rovescia da 60 s; il pannello ha riga dell'analisi con ultimo salvataggio, ciambella, barre delle 3 mod peggiori con legenda HTML, 3 problemi più frequenti e link «Apri il Log»; «Errori nel log» dice 13 con «Analizzato alle HH:mm»; lo Stato dice «Acceso alle 23:54 · da analisi delle 21:57». A 360 px, nel tema chiaro e in quello scuro, nessuno scroll orizzontale, anche con l'avviso d'errore sopra l'analisi. `GIANTS_LOGIN_FAILED` e `LOG_UNAVAILABLE` hanno testi italiani e lasciano visibile l'analisi precedente; un `429` riparte dai secondi del server senza errore. L'analisi resta ricaricando la pagina, la pagina Mod mostra Non caricate 12 e Scartate 2, e uscendo `sessionStorage` si svuota. I colori sono solo variabili di `tokens.css`. Nessun contatto con feed, server di gioco o GIANTS.
  - Requisiti: R-11, R-14, R-40, D-33, D-69
  - File: `src/app/core/analysis-store.ts` (nome: D-82), `src/app/shared/analyze-button.*`, `src/app/home/log-summary-panel.*` (colonna di sinistra, accanto alla Mappa), `src/app/home/home.html`, `src/app/shared/charts/*.ts` (configurazioni dei due grafici del log), `src/app/shared/chart-canvas.*` (variante a barre), indicatore «Errori nel log» della riga, `src/app/shared/status-kpi.ts` e `src/app/shell/app-shell.ts` (D-82), `src/app/mods/mods.*` e `mod-table.ts` (D-77, D-82)
  - Completato quando: il pulsante mostra avanzamento e conto alla rovescia; il pannello «Ultimo log» (D-69) mostra, in ordine, la riga «Analizzato alle HH:mm · file · dimensione» con l'ultimo salvataggio se noto, la ciambella dei messaggi per impatto, le barre delle 3 mod peggiori e i 3 «Problemi più frequenti» (impatto, poi numero di messaggi; titolo, ×conteggio, mod, spiegazione su al più due righe), con legenda HTML, e il link «Apri il Log»; prima dell'analisi dice «Nessuna analisi: usa «Analizza log»»; l'indicatore «Errori nel log» mostra i messaggi ad alto impatto con «Analizzato alle HH:mm» e al posto del testo di D-58 torna «Nessuna analisi: usa Analizza log»; l'analisi resta in `sessionStorage`.
  - Deciso da Andrea il 2026-11-12 (D-82): «Acceso alle HH:mm» dell'indicatore Stato si prende anche da `session.startedAt` dell'analisi (in M1 `runningSince` è `null`, D-67 punto 4), solo se l'API non lo dà e a server acceso, con la dicitura «· da analisi delle HH:mm»; la pagina Mod legge l'analisi dallo store; uscendo, l'analisi si cancella da `sessionStorage`.
  - Test: componente (cooldown, pannello con e senza analisi, ordine dei 3 problemi più frequenti), store e funzioni di configurazione dei due grafici.
  - Dipende da: T-22, T-37, T-33

- [x] **T-24 · Pagina Log**
  - Esito (2026-11-13): verificato con `npm run check` verde (778 test Node, più 2 saltati che servono `samples/`, e 377 Angular). Provato in un browser con un'API finta in locale e l'analisi calcolata dal fixture del log delle 23:54, con in più una mod dal nome tecnico lunghissimo e senza spazi, un percorso lunghissimo con 12 righe di call stack e un messaggio senza testo né orario (2346 messaggi in 169 gruppi e 84 sezioni). A 360 px, nel tema chiaro e in quello scuro, nessuno scroll orizzontale, nemmeno con tutte le sezioni, i gruppi, gli esempi e gli stack aperti; contrasto dei testi almeno 6,7 nel chiaro e 7,7 nello scuro; da 600 px di pannello i due menu stanno affiancati. Il menu della mod aggiorna `?mod=` senza aggiungere voci alla cronologia, un ricaricamento con `?mod=NOME` lo mantiene e apre la sola sezione, «Log» nella sidebar lo azzera, una mod senza messaggi dice «Nessun messaggio per «NOME» nell'ultimo log» e `?mod=Gioco / sconosciuta` funziona. Impatto (con «Non classificati»), livello e ricerca (senza maiuscole né accenti, anche nel call stack) si combinano e «Azzera i filtri» li toglie. Senza analisi la pagina rimanda alla Home. I colori sono solo variabili di `tokens.css`. Nessun contatto con feed, server di gioco o GIANTS, nessun segreto né indirizzo nel diff. Il punto (8) di D-83 (giorno e mese davanti agli orari dei messaggi quando non sono quelli dell'analisi) è confermato da Andrea il 2026-11-13.
  - Requisiti: R-41, R-42, R-43
  - File: `src/app/log/*`, `src/app/app.routes.ts` (rotta `/log` dentro la shell, D-50) e i commenti di `src/app/shell/sidebar.ts` e `app.routes.spec.ts` che dicono «/log arriva con T-24»
  - Completato quando: filtri per mod, impatto e livello, ricerca testuale, gruppi espandibili con esempi e call stack, e filtro da query string (`?mod=`); 360 px senza scroll orizzontale, tema chiaro e scuro, colori solo da variabili CSS; stato vuoto chiaro se non c'è ancora un'analisi.
  - Deciso da Andrea il 2026-11-13 (D-83): messaggi non classificati sotto la loro mod, con la voce «Non classificati» nel filtro Impatto; `?mod=` allineato al menu della mod; stato vuoto con il link alla Home, come la pagina Mod.
  - Test: componente dei filtri e del raggruppamento, logica di `log-view.ts` e pagina (`?mod=`, stato vuoto).
  - Dipende da: T-23

## M3 · Mod e conflitti

- [x] **T-25 · API mod e tabella delle mod**
  - Esito (2026-11-11): verificato con `npm run check` verde (584 test Node e 194 Angular). `GET /api/mods` chiede prima la sessione (401 senza cookie, e il feed non viene contattato), poi dà 502 `FEED_UNAVAILABLE` per ogni errore del feed e 500 `INTERNAL` per XML non valido, come in D-77. Provato in un browser con un'API finta in locale e il fixture del feed (1001 mod più 2 inventate): a 360 px, nel tema chiaro e in quello scuro, nessuno scroll orizzontale, anche con un nome tecnico lunghissimo senza spazi; da 600 px di pannello si vedono le quattro colonne (a 900 px di finestra il pannello è 620 px). Ricerca per titolo e nome tecnico e filtro Attive funzionano; «Non caricate» e «Scartate» dicono «Nessuna analisi del log» finché manca T-22. I colori sono solo variabili di `tokens.css`, definite per entrambi i temi. Nessun contatto con feed, server di gioco o GIANTS, nessun segreto né indirizzo nel diff.
  - Requisiti: R-30
  - File: `api/mods.ts`, `src/app/mods/mod-table.*`
  - Completato quando: la tabella mostra le mod attive, con ricerca e filtro per stato attive / non caricate / scartate (le ultime due arrivano dall'analisi del log).
  - Test: handler e componente.
  - Dipende da: T-10, T-19, T-35

- [x] **T-26 · Salvataggio e indizi di conflitto** 🔒
  - Esito (2026-11-13): verificato con `npm run check` verde (877 test Node, più 2 saltati che servono `samples/`, e 378 Angular), con il diff contro `origin/dev` e con la lettura dei file nuovi. Il salvataggio si legge con BOM e CRLF; i 6 indizi hanno il loro grado e un test per tipo sui fixture del 28/10 (DUPLICATO 0 per hash e 8 gruppi per titolo e autore, FS22 1, STACK_ALTRA_MOD 1, RICHIESTA_ASSENTE 0, NON_CARICATA_NEL_SALVATAGGIO 12, SPECIALIZZAZIONE_DOPPIA 4 mod); `inSavegame` è vero o falso per ogni mod se il salvataggio è letto e `savegameRead` dice se lo è; se non si legge l'analisi esce lo stesso. Il lettore XML condiviso è identico a quello di prima, salvo l'`export` e il tipo di errore, e i test di `parseFeed` non sono cambiati. Nessun contatto con feed, server di gioco o GIANTS, nessun segreto né indirizzo nel diff. **V-10**: Andrea ha provato nel browser l'indirizzo del salvataggio (`/feed/dedicated-server-savegame.html?code=…&file=careerSavegame`) il 2026-11-13 e risponde con il `careerSavegame`; una analisi dalla Preview di Vercel (branch `dev`) ha poi dato `savegameRead: true`, quindi V-10 è chiusa. Andrea ha deciso di spuntare T-26 senza aspettare la prova (D-85).
  - Requisiti: R-32, R-33, D-09, V-10
  - File: `core/savegame/parse-savegame.ts`, `core/log/conflicts.ts`, `server/sources/feed.ts` (lettura del salvataggio dal feed web), aggiornamento di `api/log/analyze.ts`
  - Completato quando: il salvataggio si legge dal feed web (con BOM) e i 6 tipi di indizio sono rilevati con il loro grado di affidabilità; `inSavegame` è valorizzato per le mod non caricate. La richiesta esatta del salvataggio si verifica una tantum, con permesso (V-10).
  - Test: unità per tipo, sui fixture.
  - Dipende da: T-22

- [x] **T-27 · Pagina Mod: problemi, scartate e conflitti**
  - Requisiti: R-31, R-32, R-33, D-10
  - File: `src/app/mods/*`
  - Completato quando: le liste sono ordinate per impatto o affidabilità, includono anche le mod con soli avvisi bassi e portano al Log filtrato; le mod non aggiunte sono divise in scartate (con motivo) e non caricate, con l'avviso se il salvataggio le richiede (R-32).
  - Test: componente.
  - Dipende da: T-25, T-26, T-24

## M4 · Stati completi e rifinitura

- [x] ~~**T-28 · Stati "In avvio" e "Partita ferma"**~~ 🔒 (chiuso senza farlo, D-105)
  - Esito (2026-12-03): chiuso da Andrea senza lavoro, perché il server non si spegne mai e va in attesa di giocatori. Il codice resta come in D-54; V-1 non si cerca più.
  - Requisiti: R-10, R-11, V-1, V-2
  - File: `core/status/derive-status.ts`, `core/status/startup-progress.ts`, `api/status.ts`
  - Completato quando: con il campione del feed a partita ferma (V-1) lo stato è riconosciuto; l'avvio mostra fase e percentuale (circa 3 minuti tipici, `02-design.md` §4.2); il refresh resta a 60 s in avvio e rallenta a 120 s in FERMA.
  - Test: test a tabella con i nuovi fixture.
  - Dipende da: campione `feed-fermo.xml`, T-16, T-12
  - ~~Bloccato finché manca V-1.~~

- [x] **T-29 · Sicurezza e accessibilità finali** 👤
  - Esito (2026-11-17): verificato con `npm run check` verde (954 test Node, più 2 saltati che servono `samples/`, e 418 Angular) e, il 2026-11-16, con una prova in browser sulla build di produzione: server locale con la CSP vera di `vercel.json` (più un header gemello solo-segnalazione), gli handler veri di `api/*` e `fetch` finto sui fixture, indirizzi `.invalid`. Accesso, Home, «Analizza log» con ciambella, barre e tooltip, poi Utenti, Mod e Log caricati a pagina intera: 0 violazioni; uno script inline e una richiesta verso un altro sito sono bloccati e segnalati. Ciambella e barre si disegnano anche nel tema chiaro a 360 px; il menu ☰ tiene il focus nel dialog e con Esc lo restituisce a ☰. `tests/no-secrets.test.ts` (68 test) diventa rosso con due fughe finte messe in `api/status.ts` (token in un header, indirizzo nel log): 8 scenari falliti, poi annullate. Il controllo di contrasto e tastiera è quello di D-89. Nessun contatto con feed, server di gioco o GIANTS. Resta a T-40 la prova sulla Preview di Vercel (V-9), la PR di rilascio e lo smoke test in produzione (D-90). Approvato da Andrea il 2026-11-17 (D-90).
  - Requisiti: P-04, P-05, P-08, R-06, V-9 (prova in locale; la Preview passa a T-40, D-90)
  - File: `vercel.json` (header CSP e gli altri tre di §6.3, D-87), `angular.json` (senza CSS critico inline, D-87), `tests/vercel-headers.test.ts` (D-87), `tests/no-secrets.test.ts`
  - Completato quando: la CSP è attiva e i grafici Chart.js funzionano con la build di produzione, senza violazioni (V-9 in locale); un test serializza ogni risposta delle API e verifica che il token finto non compaia mai; c'è stato un controllo manuale di contrasto e tastiera, compresi menu mobile e grafici. La PR di rilascio verso `main` (D-64), lo smoke test in produzione e la chiusura di V-9 sulla Preview passano a T-40 (D-90).
  - Test: test anti-segreti e test degli header.
  - Dipende da: tutti i task precedenti tranne T-28 (D-87 punto 9, D-90)

- [x] **T-41 · Rifinitura grafica: Material Design 3 e animazioni**
  - Esito (2026-12-03): colori, forme, testi di Material 3 e animazioni A–K (D-94), con le correzioni di D-96, D-97 e D-102. Verificato con `npm run check` verde e prove in browser; confermato da Andrea il 2026-12-03 (D-106).
  - Requisiti: P-08, D-11, R-06, R-40, D-94
  - File: `src/styles/*`, `src/app/**` (stili, `core/press-effects`, `shared/count-up`, `shared/tractor`, `shared/status-details`, topbar, sidebar, shell, Home), `src/index.html`, `public/*`, `tests/styles/*`
  - Completato quando: colori, forme e testi sono quelli di D-94 in entrambi i temi, con i contrasti verificati dai test; le animazioni A–K funzionano nella build di produzione e restano ferme con «Riduci movimento»; nessuno scorrimento orizzontale a 360 px su nessuna pagina; la CSP non cambia.
  - Test: contrasti dei token, effetti sui pulsanti, numeri che salgono, scheda dei dettagli, barra di avanzamento, grafico.
  - Dipende da: T-29
  - Corretto dopo la prova su iPhone (D-102): il menu del telefono si chiude toccando il velo e all'apertura il ✕ non resta cerchiato.

- [x] **T-42 · Gerarchia dei testi secondo uno standard**
  - Esito (2026-12-03): scala dei testi di Material 3, filtri a chip e «Letto alle HH:mm» (D-99, D-100). Verificato con `npm run check` verde e prove in browser; confermato da Andrea il 2026-12-03 (D-106).
  - Requisiti: P-08, R-06, D-94, D-99
  - File: `src/styles/tokens.css`, `src/styles/base.css`, i CSS dei componenti di tutte le pagine, `02-design.md` §9.5
  - Completato quando: una scala dei testi con nomi (titolo di pagina, titolo di sezione, nome di un elemento, testo, etichetta, secondario, nota), presa dallo standard scelto, sta in token; in tutte le pagine i titoli di sezione si distinguono chiaramente da etichette e testi; i campi di testo restano almeno 16 px (su iPhone un campo più piccolo ingrandisce la pagina); nessuno scorrimento orizzontale a 360 px.
  - Test: controllo che i componenti non scrivano misure dei testi a mano; prova nel browser a 360 e 1280 px, chiaro e scuro.
  - Dipende da: T-41
  - Deciso (D-99): scala di Material Design 3; filtri a chip; «Letto alle HH:mm» sotto il titolo «Elenco delle mod».

- [x] **T-43 · I numeri dei filtri seguono la ricerca**
  - Esito (2026-12-03): i numeri dei filtri di Mod e Log seguono la ricerca (D-99, D-100). Verificato con `npm run check` verde e prove in browser; confermato da Andrea il 2026-12-03 (D-106).
  - Requisiti: R-30, R-41, R-42, R-43, D-95, D-99
  - File: `src/app/mods/mod-table.*`, `src/app/log/log-view.ts`, `src/app/log/log.ts`, `src/app/log/log-filters.*`
  - Completato quando: nella pagina Mod i numeri di «Attive», «Non caricate» e «Scartate» contano solo le mod che corrispondono alla ricerca; nella pagina Log i numeri del filtro «Impatto» seguono ricerca, mod e livello; i riepiloghi restano coerenti; senza ricerca né filtri i numeri sono quelli di oggi.
  - Test: componenti (Mod e Log).
  - Dipende da: T-41
  - Nota: la pagina Log ha lo stesso difetto, trovato aprendo questo task.
  - Deciso (D-100): anche i numeri del menu «Mod» del Log seguono ricerca, impatto e livello.

- [x] **T-44 · «Mod con problemi»: ricerca, filtri e sezione che si trova**
  - Esito (2026-12-03): schede nella pagina Mod, con ricerca e filtro «Impatto» (D-99…D-101). Verificato con `npm run check` verde e prove in browser; confermato da Andrea il 2026-12-03 (D-106).
  - Requisiti: R-31, R-32, R-33, D-10, D-86, D-99
  - File: `src/app/mods/*`
  - Completato quando: «Mod con problemi» ha una ricerca per titolo o nome tecnico e i filtri scelti, con numeri che seguono la ricerca; la sezione si raggiunge senza cercarla scorrendo; l'elenco resta completo (D-10); i titoli seguono T-42; nessuno scorrimento orizzontale a 360 px.
  - Test: componente.
  - Dipende da: T-42, T-43
  - Deciso (D-99): schede; ricerca e filtro «Impatto»; ricerca anche in «Possibili conflitti» e «Mod non aggiunte».
  - Deciso (D-100): niente frase sull'ordine in «Mod con problemi»; la scheda aperta sta nell'indirizzo.
  - Deciso (D-101): sotto i 600 px nome sopra e numero sotto, con «Escluse» al posto di «Non aggiunte»; da 600 px nome e numero nel pallino sulla stessa riga.

- [x] **T-45 · Campi di testo di Material 3 con l'etichetta che sale**
  - Esito (2026-12-03): campi di testo e menu a contorno di Material 3, alti 44 px (D-95, D-100). Verificato con `npm run check` verde e prove in browser; confermato da Andrea il 2026-12-03 (D-106).
  - Requisiti: P-08, R-01, R-06, R-30, R-43, D-95, D-100
  - File: `src/styles/tokens.css`, `src/styles/base.css`, `src/app/login/login.*`, `src/app/shared/search-field.*`, `src/app/log/log-filters.*`, `02-design.md` §9.5
  - Completato quando: login, ricerche della pagina Mod, ricerca e menu del Log hanno il campo a contorno di Material 3; l'etichetta sta dentro il campo vuoto e sale sul bordo con il focus o con un valore (anche con il riempimento automatico del browser); i campi sono alti 44 px con testo di 16 px; il nome del campo resta per gli screen reader; a 360 px nessuna etichetta è tagliata e non c'è scorrimento orizzontale.
  - Test: componenti; prova nel browser a 360 e 1280 px, chiaro e scuro.
  - Dipende da: T-42

- [x] **T-46 · Scorrimento tra le schede della pagina Mod**
  - Esito (2026-12-03): le schede della pagina Mod scorrono affiancate, anche col dito, con la barra elastica (D-103). Verificato con `npm run check` verde e prove in browser; confermato da Andrea il 2026-12-03 (D-106).
  - Requisiti: R-06, R-30…R-33, P-08, D-99, D-100, D-101, D-103
  - File: `src/app/mods/*`, `02-design.md` §9.2, §9.6, §9.8
  - Completato quando: cambiando scheda le due sezioni scorrono affiancate e la barra sotto la scheda è elastica; col dito il contenuto segue il tocco e la scheda cambia con un colpo veloce o oltre un terzo della larghezza, altrimenti torna com'era; col mouse non si trascina; lo scorrimento verticale resta com'è; la scheda nuova si legge dall'inizio e sta nell'indirizzo; ricerche e filtri restano; con «Riduci movimento» cambia subito; a 360 px nessuno scorrimento orizzontale.
  - Test: componenti; prova nel browser con tocco e mouse a 360 e 1280 px e su Safari di iPhone (simulatore).
  - Dipende da: T-44

- [x] **T-40 · Rilascio v1: V-9 sulla Preview, PR verso `main` e smoke test** 🔒 👤
  - Esito (2026-11-17): V-9 provata da Andrea sulla Preview di `dev` e chiusa (la CSP è attiva, i grafici si disegnano, in Console solo il blocco della barra `vercel.live`, che esiste solo sulle Preview). Il branch `release/v1` (`dbcb3c2`: `dev` a `f617a8b` più un commit che toglie `specs/`, `tests/`, `scripts/` e `.github/` e aggiorna il `CLAUDE.md` di pubblicazione, D-64, D-73) è stato pushato dopo il via di Andrea; provato su una copia estratta (`typecheck`, `lint`, `format:check`, `build`). La PR `release/v1` → `main` l'ha aperta e unita Andrea con un merge commit: **`main` = `9664060`** (genitori `e36f9b8` e `dbcb3c2`, albero uguale a `release/v1`). Smoke test in produzione fatto da Andrea (deploy pronto, accesso, Home con «Analizza log», Utenti online, Mod, Log, «Esci», header CSP e Console): tutti i punti passati. Su `dev` `main` è registrato con `git merge -s ours origin/main` (`1bf20a0`, nessun file cambiato). Rilascio senza T-28 (D-91): gli stati «In avvio» e «Partita ferma» restano provvisori. Confermato da Andrea il 2026-11-17.
  - Requisiti: P-11, V-9, D-64, D-73, D-87, D-90
  - File: branch `release/…` con la PR verso `main` (D-64, D-73: senza `specs/`, `tests/`, `scripts/` e `.github/`), checklist in questo file, esito di V-9 in `01-requisiti.md`
  - Completato quando: la Preview di Vercel di `dev` manda gli header di D-87 sulle pagine statiche e non sulle API, e ciambella e barre si disegnano senza violazioni (V-9 chiusa); la PR `release/…` → `main` è aperta quando Andrea lo chiede e la unisce Andrea da GitHub con un merge commit; in produzione lo smoke test passa (accesso, Home con «Analizza log», Utenti online, Mod, Log, uscita, header e grafici con la CSP); dopo il rilascio `dev` registra `main` con `git merge -s ours origin/main` (D-45, D-64).
  - Test: smoke test manuale su Preview e produzione.
  - Dipende da: T-29 (T-28 non serve: il rilascio non lo aspetta, D-91)
  - 🔒 Provare V-9 sulla Preview e «Analizza log» in produzione contatta il feed e l'interfaccia GIANTS: serve il permesso di Andrea (P-03). 👤 Il push su `dev` e il merge della PR li decide e li fa Andrea.

- [x] **T-47 · Rilascio dopo la v1: PR verso `main` e smoke test** 🔒 👤
  - Esito (2026-12-03): `npm audit` senza vulnerabilità; `release/v1.1` (`1bcbfcb`: `dev` a `24da6fc` più il commit che lascia solo ciò che serve, D-104) pushato dopo il via di Andrea e provato su una copia estratta (`npm ci`, build identico a quello di `dev`, controllo dei tipi). La PR `release/v1.1` → `main` l'ha unita Andrea con un merge commit: **`main` = `5152707`**, albero uguale a `release/v1.1`. Su `dev` `main` è registrato con `git merge -s ours origin/main` (`71eb239`, nessun file cambiato). Prova in produzione fatta e confermata da Andrea il 2026-12-03.
  - Requisiti: P-11, D-64, D-93, D-104, D-106
  - File: `package-lock.json` (librerie di sviluppo, D-106), branch `release/v1.1` con la PR verso `main` (D-104), questo file
  - Completato quando: `npm audit` non segnala vulnerabilità; una copia estratta del branch di rilascio passa `npm ci`, build e controllo dei tipi e contiene solo i file di D-104; la PR `release/v1.1` → `main` è aperta quando Andrea lo chiede e la unisce Andrea da GitHub con un merge commit; in produzione lo smoke test passa (accesso, Home con «Analizza log», Utenti online, Mod con le schede e lo scorrimento, Log, installazione sul telefono, uscita, header e grafici con la CSP); dopo il rilascio `dev` registra `main` con `git merge -s ours origin/main`.
  - Test: smoke test manuale su Preview e produzione.
  - Dipende da: T-48
  - 🔒 «Analizza log» sulla Preview e in produzione contatta il feed e l'interfaccia GIANTS: serve il permesso di Andrea (P-03). 👤 I push e il merge della PR li decide e li fa Andrea.

- [x] **T-48 · Home: indicatori ordinati fra 900 e 1224 px**
  - Esito (2026-12-03): fra 900 e 1227 px lo Stato occupa la prima riga e gli altri quattro stanno sotto, con la soglia sulla larghezza del blocco (D-107). Verificato con `npm run check` verde e prove in Chrome; confermato da Andrea il 2026-12-03.
  - Requisiti: R-06, P-08, D-57, D-98, D-106, D-107
  - File: `src/app/home/home.css`, `02-design.md` §9.6
  - Completato quando: da 900 px in su la griglia non ha posti vuoti: finché i cinque non ci stanno affiancati, lo Stato è su tutta la riga e gli altri quattro sotto; da 948 px di blocco sono cinque colonne uguali; sotto i 900 px non cambia nulla; nessuno scorrimento orizzontale.
  - Test: prova nel browser a 900, 960, 1036, 1100, 1224, 1228 e 1280 px, chiaro e scuro, anche con una barra di scorrimento che toglie spazio.
  - Dipende da: T-46
  - Deciso (D-107): disposizione A.

---

## M5 · Comandi del server (D-108…D-113)

Tutti i task con 🔒 scrivono sul server di gioco: si provano solo in produzione, a partita ferma e senza giocatori, con l'ok di Andrea e di Davide. Prima di scrivere il codice dell'aspetto di pulsanti e dialoghi si prepara l'artefatto con le proposte (D-98).

- [x] **T-49 · Modulo `giants-control.ts`, protezioni e comandi Ferma e Riavvia** 🔒
  - Requisiti: P-12, R-44, D-108, D-112
  - File: `server/sources/giants-control.ts`, `server/guards.ts`, `api/server/stop.ts`, `api/server/restart.ts`, `server/command-handler.ts`, `shared/commands.ts`, `src/app/core/command-store.ts`, pulsanti e dialogo nella schermata «Stato del server» (`src/app/shared/server-commands.*`, D-114), `tests/giants-control.test.ts`, `tests/server/guards.test.ts`, `02-design.md` §6.5
  - Completato quando: la lista di §6.5 è implementata e testata (solo `POST`, corpi fissi, nomi validati); `Origin`, solo Production, stato riletto, cooldown di 60 s e nessun retry sono verificati dai test; Preview e locale rifiutano i comandi e i pulsanti sono disattivati; Ferma e Riavvia seguono la tabella di R-44 e il dialogo mostra giocatori e ultimo salvataggio; nessun segreto nei log né in `delete_log`/`save_settings` nel codice di produzione.
  - Test: unitari con `fetch` finto e di componente; nessuna richiesta reale.
  - Dipende da: T-16, T-48
  - 🔒 La prova reale (partita ferma, senza giocatori) contatta l'interfaccia GIANTS: serve il permesso di Andrea (P-03). 👤 Vedi T-54. Push su `dev` solo su via di Andrea.

- [x] **T-50 · Comando Avvia** 🔒
  - Requisiti: R-44, V-14, D-108, D-115
  - File: `server/sources/giants-control.ts` (`startServer`), `server/sources/giants-web.ts` (`homePage`), `core/giants/` (lettura del form), `api/server/start.ts`, `api/server/start-settings.ts`, pannello «Stato del server», test
  - Completato quando: Avvia legge i campi correnti del form e li rimanda invariati; se mancano non invia nulla e mostra l'errore; dopo l'azione compare «In avvio» con l'avanzamento (R-10); prima prova reale con la partita ferma chiude V-14 (campi nome partita e password).
  - Test: unitari con `fetch` finto sui campioni a partita ferma; prova reale manuale.
  - Dipende da: T-49
  - 🔒 La prova reale avvia la partita: serve il permesso di Andrea e di Davide. 👤 Vedi T-54.

- [x] **T-51 · Mod: attiva, disattiva, elimina** 🔒
  - Requisiti: R-45, D-109, D-111, D-119
  - File: `core/giants/parse-mods-page.ts`, `server/sources/giants-control.ts` e `giants-web.ts` (`modsPage`), `server/mod-handler.ts`, `api/mods/[action].ts` (una sola funzione per tutte le rotte delle mod: limite di 12 di Hobby, D-119), `src/app/core/mod-manage-store.ts`, `src/app/mods/` (`ModManage`, `ModManageDialog`), test
  - Completato quando: le tre azioni funzionano a partita ferma (max 5 per volta per attiva e disattiva), il dialogo mette in evidenza le mod usate dal salvataggio, il rifiuto di GIANTS per dipendenze è mostrato con il motivo, l'elenco si rilegge a fine azione.
  - Test: unitari con `fetch` finto sui campioni delle Mod; prova reale con una mod di poco conto.
  - **Stato (2026-12-11)**: codice e test pronti su `dev`; pushato su `origin/dev` il 2026-12-14 (`bfbd115`); scelte tecniche di D-119 confermate da Andrea; prova reale del 2026-12-14 (Andrea, Production): Disattiva, Attiva ed Elimina funzionano (V-19 chiusa).
  - Dipende da: T-49, T-27
  - 🔒 👤 Prova reale con il permesso di Andrea e di Davide (T-54).

- [x] ~~**T-52 · Mod: installa da ModHub**~~ 🔒 (chiuso senza farlo, D-127)
  - **Esito (2026-12-18)**: chiuso senza farlo (D-127). Dal 16/12 la sezione «New Mods» della pagina Mod di GIANTS è vuota («No new mods are available at the moment»), la compone il server di gioco e la causa non si è trovata. Pulsante, catalogo, dialogo, rotte `catalog` e `install`, parser e comando `startmoddownload` sono stati tolti; V-16 e V-20 non si faranno.
  - Resta fatto l'Elenco a partita ferma letto da GIANTS, con mod e DLC attivi (D-124), provato dal vivo il 16/12 (Elenco 1041): `api/mods.ts`, `server/mod-handler.ts` (`activeModsFromGiants`), `core/giants/parse-mods-page.ts` (DLC), `shared/api-types.ts` (`ModInfo.hash` può essere `null`), `src/app/mods/mods.ts` (tempo massimo di 45 s).
  - Dipende da: T-51

- [ ] **T-53 · Zip sotto 1 GB con Vercel Blob privato** 🔒 👤
  - Requisiti: R-46, V-17, D-110, D-128, D-129
  - File: `package.json` (`@vercel/blob`), `server/sources/form-fetch.ts` (`formUpload`) e `giants-control.ts` (`uploadMod`), le rotte `upload-token` e `upload-forward` dentro `server/mod-handler.ts` e `api/mods/[action].ts` (non file nuovi: limite di 12 funzioni, D-119), `shared/api-types.ts` (`UPLOAD_NOT_CONFIGURED`), `server/config.ts` e `.env.example` (`BLOB_READ_WRITE_TOKEN`, solo il nome, facoltativa), `vercel.json` (`maxDuration` 300 e `connect-src`), componente `ModUploadDialog` e `ModManageStore` (D-129), test
  - Completato quando: lo zip arriva a GIANTS e il Blob si cancella a fine inoltro, anche in caso di errore; sopra 1 GB il sito dice di caricare da GIANTS; nome duplicato rifiutato (nel browser e sul server); un solo file per volta; dialogo aperto fino all'esito con le due fasi (D-129); avanzamento ed errori mostrati; V-17 chiusa (inoltro entro 260 s, MB/s misurati, limite reale deciso, quote reali).
  - Test: unitari con `@vercel/blob` e GIANTS finti; `formUpload` su un socket locale (byte, boundary, `Content-Length`, ordine dei campi); protezioni (`Origin`, Production, attesa solo su `upload-forward`); pulizia del Blob in `finally`; componenti del dialogo; prova reale con uno zip da 50-100 MB, poi uno più grande.
  - Dipende da: T-51, T-55 (T-52 è stato chiuso senza farlo, D-127: l'attesa con riletture del dialogo di T-52 è stata tolta e, se serve, si rifà qui)
  - 🔒 La prova reale scrive sul server: permesso di Andrea e di Davide (T-54). Le quote Blob Hobby si controllano dopo la prova.

- [x] **T-54 · Andrea: ok di Davide e finestra di prova** 👤
  - Requisiti: P-03, D-108
  - File: nessuno
  - Completato quando: Andrea ha l'ok di Davide per le prove reali dei comandi e ha scelto un momento a partita ferma e senza giocatori (D-108); ha cambiato le password admin e di accesso se i campioni con credenziali sono girati fuori dal progetto.
  - Test: nessuno.
  - Dipende da: nessuno (serve prima delle prove reali di T-49…T-53)

- [ ] **T-55 · Andrea: store Vercel Blob privato e token** 👤
  - Requisiti: D-110, P-04
  - File: nessuno nel repo (impostazioni di Vercel)
  - Completato quando: su Vercel esiste uno store Blob **privato** e la variabile `BLOB_READ_WRITE_TOKEN` è nelle env di Production (mai nel repo né in chat); Andrea ha accettato la deroga a P-01 e D-08 e le quote Hobby (1 GB di storage, 10 GB al mese).
  - Test: nessuno.
  - Dipende da: nessuno (serve prima di T-53)

- [x] **T-56 · Rilascio v1.2: comandi Ferma, Avvia e Riavvia in produzione** 🔒 👤
  - Esito (2026-12-11): `npm audit fix` (`css-what` 8.1.0, libreria di sviluppo), `npm run check` verde (1407 test node e 646 di componenti). `release/v1.2` (`ac4d684`: `dev` a `2a42300` più il commit che lascia solo ciò che serve, D-104) pushato dopo il via di Andrea («Procedi con il rilascio su main») e provato su una copia estratta (`npm ci`, build identico a quello di `dev`, tipi di app, node e API puliti, `npm audit` a zero). Rispetto a `main` cambiano 31 file, tutti di produzione, nessuno tolto. La PR #15 `release/v1.2` → `main` l'ha unita Andrea con un merge commit: **`main` = `acf1265`**, albero uguale a `release/v1.2`. Su `dev` `main` è registrato con `git merge -s ours origin/main` (`5811ea1`, nessun file cambiato). Nessuna env nuova: i comandi dipendono solo da `VERCEL_ENV=production`. Il deploy di produzione di `acf1265` (da `main`) è Ready e attivo su Vercel. Prova in produzione fatta da Andrea il 2026-12-11 («testato, funziona»); il dettaglio dei comandi provati non è registrato e Riavvia non risulta provato dal vivo. Confermato da Andrea il 2026-12-11.
  - Requisiti: P-12, R-44, D-104, D-108…D-118
  - File: `package-lock.json`, branch `release/v1.2` con la PR #15 verso `main`, questo file
  - Completato quando: una copia estratta del branch di rilascio passa `npm ci`, build e controllo dei tipi e contiene solo i file di D-104; la PR `release/v1.2` → `main` è unita da Andrea con un merge commit; in produzione lo smoke test passa (accesso, Home, Utenti online, Mod, Log, uscita, header e grafici con la CSP) e `/api/status` ha `commandsEnabled: true`, quindi i pulsanti della schermata «Stato del server» sono accesi; dopo il rilascio `dev` registra `main` con `git merge -s ours origin/main`.
  - Test: smoke test manuale in produzione. Ferma, Avvia e Riavvia solo a partita ferma, senza giocatori, con l'ok di Andrea e di Davide; Riavvia non è mai stato provato dal vivo.
  - Dipende da: T-49, T-50, T-54
  - 🔒 La prova dei comandi contatta l'interfaccia GIANTS: serve il permesso di Andrea (P-03). 👤 I push e il merge della PR li decide e li fa Andrea.

---

## Dipendenze (sintesi)

```
Fondamenta   T-01 → T-02, T-03, T-04, T-30, T-31;  T-35 (👤, senza dipendenze) → T-25
Accesso      T-04 → T-05 → T-06 → T-07 (anche T-31) → T-32 (anche T-31);  T-06 → T-36
Stato        T-03 → T-08 ┐
             T-04 → T-09 ┴→ T-10 (anche T-06) → T-11 (anche T-32) → T-12 → T-13, T-14 (anche T-09), T-33
Home 5/11    T-14 + T-33 → T-37;  T-08 + T-10 → T-38;  T-38 + T-13 → T-39
Rilascio M1  T-02 + T-12 + T-13 + T-14 + T-33 + T-36 + T-37 + T-39 → T-15
Log (core)   T-03 → T-17 → T-18, T-19, T-20;  T-19 + T-20 → T-21;  T-03 → T-34
Log (API)    T-15 + T-34 → T-16;  T-16 + T-18 + T-21 → T-22
Log (UI)     T-22 + T-37 + T-33 → T-23 → T-24
Mod          T-10 + T-19 → T-25;  T-22 → T-26;  T-25 + T-26 + T-24 → T-27
Avvio        T-28 chiuso senza farlo (D-105)
Chiusura     tutti tranne T-28 → T-29 (sicurezza e accessibilità);  T-29 → T-40 (rilascio v1, D-90, D-91)
Rifinitura   T-29 → T-41 (D-94);  T-41 → T-42, T-43;  T-42 + T-43 → T-44;  T-42 → T-45 (D-100);  T-44 → T-46 (D-103);  T-46 → T-48 → T-47 (rilascio, D-104, D-106)
Comandi      T-16 + T-48 → T-49 → T-50;  T-49 + T-27 → T-51 → T-52 (chiuso senza farlo, D-127);  T-51 + T-55 (👤) → T-53;  T-54 (👤) prima di ogni prova reale (D-108…D-113)
Rilascio v1.2  T-49 + T-50 + T-54 → T-56 (comandi in produzione, D-104)
```

## Checklist del primo deploy (T-15, T-16)
- [x] Web API Interval portato a 60 s nell'interfaccia GIANTS 👤 (10/11: letto 360 da Andrea; 17/11: impostato a 60 s da Andrea, che lo ha scritto in chat)
- [x] V-6: l'interfaccia GIANTS (feed) è raggiungibile da Vercel `fra1` (Preview, 5/11: stato «In attesa di giocatori»; regione `fra1` dai log; produzione, 10/11: la Home mostra lo stato reale, non «Irraggiungibile», e l'header `x-vercel-id` dice `fra1::fra1`)
- [x] V-7: la porta di gioco accetta connessioni TCP (Preview, 5/11: il ping mostra «feed», quindi vale il fallback di R-13; `GAME_PORT` da controllare come porta pubblica su Bisect 👤; produzione, 10/11: ancora «feed»)
- [x] V-8: peso dell'immagine della mappa (Preview, 5/11: 20,2 KB; produzione, 10/11: 20,2 KB)
- [x] V-11: login GIANTS (metodo, sessione, effetto sul pannello di Davide) 🔒 👤 (Preview di `task/T-16`, 11–12/11: `GET` con `login=true`, cookie `SessionID` senza scadenza, riuso a istanza calda, nessun disturbo al pannello; esiti in D-80)
- [x] Su Vercel `AUTH_PASSWORD` (almeno 8 caratteri) al posto di `AUTH_PASSWORD_HASH`, Production + Preview, Sensitive, poi Redeploy 👤 (T-36, D-66; fatto da Andrea il 5/11, login riuscito sul deploy `6c54a8d`)
- [x] Password admin e codice del feed solo nelle env di Vercel; nessun valore nel repository 👤 (17/11: confermato da Andrea; controllo di Claude sul repository: in tutta la storia l'unico file `.env` tracciato è `.env.example`, con i valori vuoti; nei sorgenti, nelle specs e nei test nessun parametro con un valore reale e nessun nome host del server, solo valori finti con `.invalid`; lo smoke test in produzione ha usato le env di Vercel)
- [x] Cambiare la password admin GIANTS e la password di accesso alla partita, incollate in chat il 28/10 👤 (fatto da Andrea il 29/10)
