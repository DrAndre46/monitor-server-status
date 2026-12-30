# Sviluppo

Come si lavora sul codice: strumenti, comandi, test, convenzioni e metodo.

> Tutto ciò che segue vale per il ramo **`dev`**. Il ramo `main` è la produzione: contiene solo ciò che serve a Vercel, più il README e questa cartella `docs/`. Le cartelle `specs/`, `tests/`, `scripts/` e `.github/` e i comandi di test, lint e formato si trovano e funzionano solo su `dev`.

## 1. Requisiti

- **Node.js 24.x** (da 24.15 in su). Lo fissa `engines.node` in `package.json`, lo usa Vercel e lo usa la CI. Il TypeScript delle funzioni e degli script gira anche direttamente con Node 24.
- **npm** (un solo `package.json`, niente monorepo).

```bash
git clone https://github.com/DrAndre46/monitor-server-status.git
cd monitor-server-status
git checkout dev
npm ci
```

## 2. Comandi

| Comando | Cosa fa |
|---|---|
| `npm start` | Avvia il solo frontend Angular su `http://localhost:4200` (vedi sotto per le API) |
| `npm run build` | Build di produzione dell'app Angular |
| `npm run typecheck` | `tsc --noEmit` su app, test dei componenti e codice Node |
| `npm run lint` | ESLint (`angular-eslint` e `typescript-eslint`) |
| `npm run format:check` / `npm run format` | Controlla / applica Prettier |
| `npm test` | Tutti i test: `test:node` (Vitest, Node) e `test:app` (Angular + Vitest + jsdom) |
| `npm run check` | `typecheck` + `lint` + `format:check` + `test`: lo stesso controllo della CI |
| `npm run make-fixtures` | Rigenera i campioni anonimizzati da `samples/` (cartella non presente nel repository) |

`npm run check` è il comando da lanciare prima di ogni commit. A dicembre 2026 passa su `dev`: più di 2.700 test, tra codice del server e componenti.

## 3. Provare il sistema in locale

`npm start` serve solo l'interfaccia: **il repository non contiene un server locale per le funzioni di `api/`**, quindi senza un'altra soluzione le chiamate a `/api` non rispondono e l'accesso non funziona. Per provare le API vere servono le variabili d'ambiente di [configurazione.md](configurazione.md) (in un file `.env`, escluso da git) e un modo di eseguire le funzioni di `api/`, per esempio la CLI di Vercel (`vercel dev`), che non è stata verificata in questo progetto.

Il modo più veloce per sperimentare senza un server di gioco è lavorare sui test: le API e il frontend si provano con `fetch`, socket e orologio finti, e con fixture anonimizzate dei file veri del server.

## 4. I test

Due esecuzioni di Vitest sotto `npm test`:

| Dove | Cosa | Ambiente |
|---|---|---|
| `tests/**/*.test.ts` | `core/`, `server/`, `api/` e controlli trasversali | Node |
| `src/**/*.spec.ts` | Componenti, store e servizi Angular | jsdom, via `ng test` |

Regole che i test impongono:

- **Nessun test contatta il server di gioco o la rete**: `fetch`, socket e orologio sono finti. Gli indirizzi nei test usano domini riservati (`.invalid`, `.example`).
- Le **fixture** in `tests/fixtures/` sono copie anonimizzate di log, feed e salvataggi veri; gli originali (con i nomi dei giocatori) non sono nel repository.
- Controlli trasversali notevoli: nessun segreto nelle risposte (`no-secrets.test.ts`), lista chiusa di richieste verso GIANTS (`giants-readonly.test.ts`, `giants-control.test.ts`), limite delle 12 funzioni (`api/function-limit.test.ts`), header e CSP (`vercel-headers.test.ts`), contrasto dei colori (`styles/tokens.test.ts`), manifest dell'app (`pwa-manifest.test.ts`).

## 5. Convenzioni

- **Lingue**: nomi di file, funzioni, variabili e tipi in inglese; commenti, messaggi di commit e testi dell'interfaccia in italiano.
- **Commit**: piccoli, di una riga che racconta cosa è stato fatto, senza prefissi tipo `feat:`.
- **TypeScript** `strict`, niente `any`, funzioni sotto le 40 righe, un commento di una riga sul perché di ogni scelta non ovvia.
- **`core/` non fa I/O**: tutto ciò che tocca rete, orologio o variabili d'ambiente sta in `server/` e viene passato come argomento. È ciò che rende `core/` testabile con i soli fixture.
- **Angular**: guida di stile del 2025 (`nome.ts`, `nome.html`, `nome.css`, `nome.spec.ts`, classi senza suffisso `Component`), componenti standalone, `signals`, `OnPush`, `@if` / `@for`.
- **CSS**: un file per componente, solo variabili CSS (`var(--…)`): niente colori, spazi o misure del testo scritti a mano nei componenti.
- **Segreti**: mai nel codice, nei commit o nei log; solo variabili d'ambiente.

## 6. Metodo di lavoro: Spec-Driven Development

Il progetto è stato costruito spec → design → task → codice, e ogni fase è stata approvata prima della successiva. Le specifiche stanno nel ramo `dev`, nella cartella [`specs/`](https://github.com/DrAndre46/monitor-server-status/tree/dev/specs):

| File | Contenuto |
|---|---|
| `00-principi.md` | Vincoli non negoziabili (costo zero, nessun processo sempre acceso, segreti solo lato server…) |
| `01-requisiti.md` | Cosa deve fare il sito, in forma verificabile, e da quale fonte |
| `02-design.md` | Architettura, contratti delle API, algoritmi, convenzioni |
| `03-task.md` | I task con le loro dipendenze |
| `decisioni.md` | Registro numerato delle decisioni, con le alternative scartate e il motivo |

Se una specifica si rivela sbagliata durante l'implementazione, si corregge prima la specifica, poi il codice. Ciò che non è verificato su un campione reale resta segnato «DA VERIFICARE».

## 7. Come si aggiunge una cosa

### Una regola del log

1. In `core/log/rules.ts` aggiungi un oggetto a `RULES` con `id`, `pattern` (espressione regolare), `title`, `explanation` (in parole semplici, per chi gestisce il server ma non scrive mod), `action` e `impact` (`alto`, `medio` o `basso`). Vince la **prima** regola che corrisponde, quindi l'ordine conta.
2. In `tests/core/rules.test.ts` aggiungi almeno una riga d'esempio nella tabella `CASES`: un test fallisce se una regola non ha il suo caso.
3. Lancia `npm run check`.

I messaggi che nessuna regola riconosce finiscono in «Non classificati» nella pagina Log: è da lì che si capisce quali regole mancano.

### Un endpoint

1. Controlla di non superare le 12 funzioni di Vercel Hobby: una rotta nuova per le mod va in `api/mods/[action].ts`, non in un file nuovo.
2. L'handler esporta `GET` o `POST` e usa le API web standard (`Request` → `Response`). Parte sempre da `loadConfig()` e `requireSession()`; per le scritture usa `guardCommand()` di `server/guards.ts`.
3. Gli errori escono con `errorResponse()` (testo fisso in italiano); il dettaglio tecnico va in `console.error(redact(…))`.
4. Aggiungi il tipo della risposta in `shared/api-types.ts` e i test in `tests/api/`.

### Una richiesta verso GIANTS

Non si aggiunge una funzione generica. Si aggiunge un **modello fisso** alla lista chiusa di `giants-web.ts` (lettura) o `giants-control.ts` (scrittura), con i suoi test. Una scrittura richiede anche una voce nella tabella degli stati ammessi in `shared/commands.ts`.

## 8. Integrazione continua

`.github/workflows/ci.yml` esegue `npm ci`, `typecheck`, `lint`, `format:check` e `test` con Node 24.x su ogni PR verso `dev` o `main` e su ogni push su `dev`. Non ha segreti e non tocca la rete.
