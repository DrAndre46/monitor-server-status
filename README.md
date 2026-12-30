# FS25 Monitor

> **In English.** A private web dashboard for a Farming Simulator 25 dedicated server: live status, online players, active mods, and a plain-language analysis of the game log that tells you which mod causes which problem. A small set of guarded admin actions (start, stop, restart, manage mods) is built in. Angular 22 + TypeScript on Vercel serverless functions, with no database and no always-on process. The interface and the documentation are in Italian.

Dashboard per il server dedicato di **Farming Simulator 25**: mostra a colpo d'occhio se si può entrare a giocare, chi è collegato e quali mod ci sono, e trasforma il log del server (migliaia di righe quasi illeggibili) in un elenco di problemi spiegati in italiano e attribuiti alla mod che li causa.

Il sito è dietro un login e serve **un solo utente e un solo server**. Il codice è pubblico per mostrare come è fatto.

## Cosa fa

- **Stato del server**: in gioco, in attesa di giocatori, ferma, irraggiungibile; slot occupati, ping, mappa e nome della partita. Si aggiorna da solo ogni 60 s, solo mentre la scheda è visibile.
- **Utenti online**: chi è collegato, da quanto tempo, che veicolo guida, con quali livelli e se l'aiuto automatico è attivo.
- **Mod**: elenco delle mod attive della partita, con ricerca e filtri; quattro schede (Elenco, Problemi, Conflitti, Non aggiunte).
- **Analisi del log**, a richiesta: riconosce i messaggi, li raggruppa, li spiega in parole semplici con «cosa fare», li attribuisce a una mod (indicando se l'attribuzione è certa o solo probabile) e segnala i possibili conflitti tra mod.
- **Comandi dal sito**: Avvia, Ferma e Riavvia la partita, attiva, disattiva ed elimina mod, carica uno zip. Solo in produzione, solo da una lista chiusa di richieste e sempre con conferma.
- **Telefono e computer**: interfaccia responsiva, tema chiaro e scuro in base al sistema, installabile come app sulla schermata Home.

> Nota sulle versioni: la gestione delle mod (attiva, disattiva, elimina, carica zip) è nel ramo `dev` e arriva su `main` con il prossimo rilascio.

## Stack

| Livello | Tecnologie |
|---|---|
| Frontend | Angular 22 (componenti standalone, signals, `OnPush`), TypeScript `strict`, CSS puro con variabili (Material Design 3 applicato a mano), Chart.js |
| Backend | Funzioni serverless Node.js 24 su Vercel, API web standard (`Request` / `Response`), nessun framework, lettore XML scritto a mano |
| Dati | Nessun database: il sito legge il feed e le pagine dell'interfaccia web del server di gioco; solo gli zip delle mod passano da un Vercel Blob privato, per pochi secondi |
| Qualità | Vitest (oltre 2.700 test, con fixture anonimizzate di dati veri), ESLint, Prettier, GitHub Actions |
| Hosting | Vercel Hobby (gratuito), regione `fra1` |

Le dipendenze di produzione sono poche: Angular, RxJS, Chart.js, `@vercel/blob` e tslib (nove pacchetti, cinque dei quali sono Angular).

## Come è fatto

```mermaid
flowchart LR
    B["Browser<br/>app Angular"] -- "HTTPS + cookie di sessione" --> F
    subgraph V["Vercel · fra1"]
        F["Funzioni /api<br/>Node.js 24"]
    end
    F -- "HTTP: feed, log, comandi" --> G["Interfaccia web GIANTS<br/>del server dedicato"]
    F -- "TCP: ping" --> P["Porta di gioco"]
```

Il browser parla solo con `/api`: l'indirizzo del server, il codice del feed e le credenziali admin stanno nelle variabili d'ambiente di Vercel e non arrivano mai al client. Il codice è diviso per cosa può fare: `core/` è logica pura senza I/O (parser, stato, analisi del log), `server/` fa tutto l'I/O, `api/` sono funzioni sottili, `shared/` ha i tipi condivisi, `src/` è l'app Angular.

## Scelte che contano

- **Niente stato, niente processi sempre accesi.** Costo zero su Vercel Hobby: ogni chiamata nasce e muore in pochi secondi. I limiti di frequenza sono cookie firmati, non contatori condivisi.
- **Onestà dei dati.** Se un dato è dedotto, il sito lo dice («probabile»); se un aggiornamento fallisce mostra l'ultimo dato valido con l'etichetta «non aggiornato», non un dato inventato.
- **Lista chiusa di richieste verso il server.** Non esiste una funzione «manda una richiesta»: ogni lettura e ogni scrittura è un modello fisso, e `delete_log` o `save_settings` non compaiono nemmeno nel codice. Un test lo controlla.
- **Non fidarsi della risposta HTTP.** Il pannello del server risponde `303` a qualunque comando, eseguito o no: dopo ogni comando il sito rilegge la pagina e dichiara successo solo se lo stato è davvero cambiato.
- **Segreti solo lato server**, con un test che serializza ogni risposta delle API e verifica che nessun valore sensibile compaia.
- **Spec-Driven Development.** Principi, requisiti, design, task e un registro numerato delle decisioni (con le alternative scartate) stanno nel ramo [`dev`](https://github.com/DrAndre46/monitor-server-status/tree/dev/specs) e precedono il codice.

## Documentazione

| Documento | Contenuto |
|---|---|
| [Architettura](docs/architettura.md) | Pezzi, flussi, stati del server, analisi del log, comandi, frontend |
| [API](docs/api.md) | Endpoint, richieste, risposte, codici di errore, limiti |
| [Sicurezza](docs/sicurezza.md) | Accesso, segreti, liste chiuse, comandi, rischi accettati |
| [Configurazione e rilascio](docs/configurazione.md) | Variabili d'ambiente, progetto Vercel, rami e rilascio |
| [Sviluppo](docs/sviluppo.md) | Comandi, test, convenzioni, metodo, come aggiungere una regola o un endpoint |

## Provarlo

```bash
git checkout dev # il ramo di lavoro: ha test, specifiche e CI
npm ci
npm run check    # typecheck, lint, formattazione e tutti i test
npm start        # solo l'interfaccia, su http://localhost:4200
```

> Il ramo `main` è la produzione e contiene solo ciò che serve a Vercel, più questa documentazione. Specifiche, test, script e CI stanno nel ramo [`dev`](https://github.com/DrAndre46/monitor-server-status/tree/dev): su `main` `npm run check` e `npm test` non funzionano.

Richiede Node.js 24.x. Per far girare il sistema intero servono un progetto Vercel e un server di gioco: vedi [Configurazione e rilascio](docs/configurazione.md) e la nota sull'avvio in locale in [Sviluppo](docs/sviluppo.md#3-provare-il-sistema-in-locale).

## Licenza

Nessuna licenza è stata ancora scelta: finché non viene aggiunta, tutti i diritti restano all'autore.
