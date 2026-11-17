# FS25 Monitor — istruzioni per chi apre `main`

Sito (Vercel Hobby, Angular + TypeScript) che mostra stato, giocatori, mappa, mod e analisi del log del server dedicato Farming Simulator 25 di Davide. Un solo utente, tutto dietro login.

## Cosa è questo branch
- `main` è la **produzione**: Vercel pubblica ogni suo aggiornamento.
- Ci si arriva **solo** con la PR di rilascio `release/…` → `main`, che apre Andrea quando vuole e unisce lui da GitHub con «Create a merge commit» (mai squash né rebase).
- **Mai un commit o un push diretto su `main`**: dopo il rilascio `dev` registra `main` con `git merge -s ours origin/main`, e quel merge scarterebbe le modifiche fatte a mano su `main`.
- Qui c'è solo ciò che serve alla produzione. Specifiche, decisioni, task, regole di lavoro, test (`tests/`), script (`scripts/`) e CI (`.github/`) stanno solo su `dev` e **qui non ci sono**. Per lavorare parti da `origin/dev` e leggi il suo `CLAUDE.md`.

## Avvio in locale
Servono Node 24.x (`engines` in `package.json`) e npm. Comandi provati:
- `npm ci` — installa le dipendenze.
- `.env` creato da `.env.example`, con valori tuoi: il file resta fuori da git.
- `npm run typecheck`, `npm run lint`, `npm run format:check` — controlli statici.
- `npm start` — solo il frontend Angular: le API di `/api` non partono.
- `npm run build` — build di produzione in `dist/`.

Su `main` **non funzionano** `npm test`, `npm run check` e `npm run make-fixtures`: le cartelle dei test e degli script stanno su `dev`. Il controllo completo si fa lì.

DA PROVARE: `vercel dev` fa girare anche le API, ma richiede `vercel login` e `vercel link`, e con le env vere contatta il server di gioco e l'interfaccia GIANTS (serve il permesso di Andrea).

## Variabili d'ambiente
Solo i nomi; i valori stanno nelle Environment Variables di Vercel e nel `.env` locale.
`GIANTS_BASE_URL`, `FEED_TOKEN`, `GIANTS_WEB_USER`, `GIANTS_WEB_PASSWORD`, `GAME_HOST`, `GAME_PORT`, `AUTH_USER`, `AUTH_PASSWORD`, `SESSION_SECRET`, `SERVER_TIMEZONE`.

## Regole che non si toccano
- **Segreti (P-04)**: mai nel codice, nei log, nei commit, nelle PR o in chat. Il browser non chiama mai il feed né l'interfaccia GIANTS: tutto passa da `/api`. Indirizzo e porte del server non vanno scritti da nessuna parte. Unica eccezione: `AUTH_USER` nel campo `user` di `GET /api/session`, dato solo a chi ha una sessione valida.
- **Fonti (P-03)**: solo il feed e l'interfaccia web GIANTS (con il login admin per la pagina dei log) e la porta di gioco per il ping. Nessun contatto con il server senza il permesso di Andrea.
- **Sola lettura (P-12)**: il sito non cancella i log, non avvia, non ferma e non configura il server.
- **Header e CSP**: `vercel.json` manda la CSP e gli header di sicurezza sulle pagine statiche (le API hanno i propri, in `server/http.ts`). Gli script sono ammessi solo dal sito, senza `unsafe-eval`, e `angular.json` tiene spento il CSS critico inline della build di produzione: con quello acceso la pagina resta senza stile. Non allentare né l'una né l'altro senza provarli prima in un browser.

## Rilascio
- Rilascio 1 (milestone M1): 2026-11-10. Contiene stato del server, giocatori online con i loro dati, immagine della mappa e login (T-01…T-14, T-30…T-33, T-36…T-39).
- Rilascio 2 (v1): 2026-11-17. Aggiunge l'analisi del log dall'interfaccia GIANTS (pulsante «Analizza log», pannello «Ultimo log», pagina Log), la pagina Mod con problemi, mod non aggiunte e possibili conflitti, e la CSP con gli header di sicurezza (T-16…T-27, T-29, T-34).
- Non c'è ancora T-28: gli stati «In avvio» e «Partita ferma» sono provvisori. Un feed senza partita dà «Partita ferma» e non c'è la fase dell'avvio, perché manca un campione del feed a partita ferma.
