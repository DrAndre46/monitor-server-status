# Registro delle decisioni — FS25 Monitor

Formato: ID · data · decisione · alternative scartate · motivo.

| ID | Data | Decisione | Alternative scartate | Motivo |
|---|---|---|---|---|
| D-01 | 2026-10-27 | Hosting su Vercel Hobby, regione `fra1`, frontend statico + funzioni serverless Node in `/api` | Render free, Firebase, Supabase Edge Functions | Gratuito; Render si spegne dopo 15 min; Firebase richiede il piano Blaze; FTP non verificato su Deno |
| D-02 | 2026-10-27 | Tutto il sito è protetto da login | Home e Mod pubbliche; solo Log riservati | Un solo controllo; nessun dato dei giocatori esposto |
| D-03 | 2026-10-27 | Login classico con un solo utente; credenziali in `AUTH_USER` e `AUTH_PASSWORD_HASH` (hash), sessione con cookie HttpOnly firmato | Credenziali scritte nel codice; più utenti; login Discord; password protection di Vercel Pro | Nessun segreto in git (regola 7); niente database; gratis; Vercel Pro costa 20 $/mese |
| D-04 | 2026-10-27 | ~~Frontend in Angular moderno (standalone, signals) con CSS scritto a mano~~ (sostituita da D-22) | Angular + Angular Material; AngularJS | Concetti vicini ad AngularJS, TypeScript strict nativo; Material appesantisce il bundle; AngularJS non è più supportato |
| D-05 | 2026-10-27 | Repository `DrAndre46/monitor-server-status`, privato, npm | Repository pubblico; pnpm | Contiene host e struttura del server; npm evita strumenti in più |
| D-06 | 2026-10-27 | Deploy: `main` = produzione, `dev` e branch dei task = Preview; si rilascia con una PR su `main` | Deploy manuale con `vercel --prod` | Nessun rilascio a ogni push, senza strumenti aggiuntivi |
| D-07 | 2026-10-27 | Dati leggeri aggiornati ogni 60 s; attesa minima di 60 s tra due clic su "Aggiorna log" | 30 s / 120 s | Non ha senso aggiornare più spesso del Web API Interval (da portare a 60 s) |
| D-08 | 2026-10-27 | Nessuna cache condivisa nella v1 | Storage gratuito (es. Upstash Redis) | Pochi utenti; si evita una dipendenza esterna. Da rivalutare nella v2 |
| D-09 | 2026-10-27 | Conflitti: tutti e 4 gli indizi (duplicati, prefisso `FS22_`, errore nel codice di un'altra mod, mod richieste ma assenti), ognuno con un grado di affidabilità | Solo indizi forti | Visione completa, distinguendo gli indizi forti da quelli deboli |
| D-10 | 2026-10-27 | Le mod con soli avvisi a basso impatto sono sempre visibili | Nascoste dietro un filtro; escluse | Preferenza di Andrea |
| D-11 | 2026-10-27 | Tema chiaro e scuro, scelto in automatico dal sistema (`prefers-color-scheme`) | Solo scuro; solo chiaro | Costo basso con variabili CSS; si adatta al telefono |
| D-12 | 2026-10-27 | Un solo server; host, porte e salvataggio nelle variabili d'ambiente | Multi-server con selettore | Nessun valore scritto nel codice; il multi-server oggi non serve |
| D-13 | 2026-10-27 | Dominio `*.vercel.app` | Dominio personale | Gratis, HTTPS incluso; un dominio si può aggiungere dopo |
| D-14 | 2026-10-27 | Vitest per backend e frontend (supporto Angular DA VERIFICARE all'inizializzazione) | Vitest + runner predefinito di Angular | Un solo strumento, nativo per TypeScript |
| D-15 | 2026-10-27 | Test con campioni reali anonimizzati in `tests/fixtures/` (in git); originali in `samples/` (fuori da git) | Solo dati scritti a mano | Test su dati veri senza esporre i nomi dei giocatori |
| D-16 | 2026-10-27 | I campioni li scarica Andrea e li carica nel progetto | Download fatto da Claude | Rispetta la regola 8; i segreti non escono dalle env di Andrea |
| D-22 | 2026-10-27 | Frontend in Angular moderno con **Angular Material (Material Design 3)**, tema chiaro e scuro automatico | CSS a mano in stile M3; CSS a mano libero (D-04) | Andrea vuole seguire Material Design; la libreria ufficiale offre componenti accessibili e meno codice da mantenere |
| D-23 | 2026-10-27 | Stato del server nella Home: **variante A**, card di stato tonale M3 con icona, etichetta, chip informativi e barra di avanzamento durante l'avvio | B (ciclo di vita), C (card con mappa) | Scelta di Andrea sui mockup M3 |
| D-17 | 2026-10-27 | Il log analizzato è il `log_*.txt` più recente nella **radice** dell'FTP | File in `logs/` | Verificato: la radice contiene la sessione completa, `logs/` file troncati |
| D-18 | 2026-10-27 | Cooldown dell'analisi del log tramite cookie firmato, per browser | Contatore lato server | Senza storage è l'unico limite affidabile; per un sito tra amici basta |
| D-19 | 2026-10-27 | Hash della password con `scrypt` di `node:crypto` | bcrypt, argon2 | Nessuna dipendenza nativa da compilare su Vercel |
| D-20 | 2026-10-27 | Un solo `package.json`, con `core/` puro separato da `server/` e `api/` | Monorepo con workspace | Più semplice da gestire per un progetto piccolo |
| D-21 | 2026-10-27 | Il rumore ripetitivo del log è escluso dai conteggi | Conteggio grezzo | Il 95% delle righe è rumore e falserebbe i totali |
| D-24 | 2026-10-28 | Lint con ESLint (`angular-eslint` + `typescript-eslint`) e formattazione con Prettier; `npm run lint` e `npm run format:check` controllati in CI, senza hook locali | Hook `pre-commit` (husky); solo Prettier | Nessuno strumento che blocca i commit sul computer; Prettier sistema lo stile al posto di chi scrive |
| D-25 | 2026-10-28 | Nomi di variabili, funzioni, file e tipi in inglese; commenti e messaggi di commit in italiano | Tutto in italiano; tutto in inglese | L'inglese nei nomi è lo standard di Angular e delle librerie; i commenti nella lingua di Andrea spiegano meglio il perché |
| D-26 | 2026-10-28 | Messaggi di commit generici in italiano, una riga che spiega brevemente il lavoro svolto (es. "Aggiungo il parser del feed"), senza prefissi Conventional Commits | Conventional Commits | Preferenza di Andrea: messaggi semplici che raccontano il processo |
| D-27 | 2026-10-28 | CI con GitHub Actions su ogni PR verso `dev` e `main`: `typecheck`, `lint`, `format:check`, `test` | Nessuna CI | Andrea vuole provarla; dà un "verde o rosso" prima del merge ed è gratis per i repo privati entro i limiti del piano |
| D-28 | 2026-10-28 | Stile del codice: guida di stile ufficiale di Angular, più componenti standalone, `signals`, `ChangeDetectionStrategy.OnPush`, sintassi `@if`/`@for`, niente `any`, funzioni sotto le 40 righe, commento di una riga sul perché di ogni scelta non ovvia | Solo guida ufficiale; altro | Stile moderno e leggibile; i commenti aiutano chi arriva da AngularJS |
