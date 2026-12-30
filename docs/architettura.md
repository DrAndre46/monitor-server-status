# Architettura

Questo documento spiega come è fatto FS25 Monitor: i pezzi, come parlano tra loro, cosa succede a ogni richiesta e perché le scelte principali sono quelle.

## 1. Il sistema in breve

FS25 Monitor è una **applicazione web a pagina singola** (Angular) più un piccolo insieme di **funzioni serverless** (Node.js) che parlano con il server di gioco. Non ha database e nessun processo resta acceso: ogni chiamata a `/api` nasce, risponde in pochi secondi e muore.

```mermaid
flowchart TB
    B["Browser<br/>app Angular"]

    subgraph V["Vercel · regione fra1"]
        S["File statici<br/>HTML, JS, CSS"]
        F["Funzioni /api<br/>Node.js 24"]
        BL[("Blob privato<br/>solo per gli zip")]
    end

    G["Interfaccia web GIANTS<br/>del server dedicato"]
    P["Porta di gioco"]

    B -- "pagine" --> S
    B -- "chiamate /api<br/>cookie di sessione" --> F
    B -. "zip a pezzi" .-> BL
    F -. "legge e cancella lo zip" .-> BL
    F -- "HTTP: feed, mappa, salvataggio,<br/>log, comandi" --> G
    F -- "TCP: ping" --> P
```

Cosa non c'è, di proposito: FTP o SFTP verso il server, cron, worker, WebSocket, database, cache condivisa. Il browser non contatta mai il server di gioco: tutto passa dalle funzioni `/api`, che sono l'unico punto in cui stanno i segreti.

## 2. Perché questa forma

| Vincolo o scelta | Conseguenza |
|---|---|
| Costo zero: Vercel Hobby (decisione D-01, principio P-01) | Funzioni serverless, niente servizi a pagamento. Hobby ammette 12 funzioni per deploy: `api/` ne ha esattamente 12 e un test (`tests/api/function-limit.test.ts`) fallisce se diventano di più. Per questo tutte le rotte di gestione delle mod stanno in un solo file, `api/mods/[action].ts`. |
| Nessun processo sempre acceso (P-02) | Il browser interroga le API ogni 60 s, solo mentre la scheda è visibile. Niente raccolta dati in background, quindi nessuno storico. |
| Nessuno storage condiviso (D-08) | I limiti di frequenza non possono stare in memoria condivisa: il cooldown dei comandi è un cookie firmato per browser e il limite dei login è in memoria della singola funzione (best effort). Vedi [sicurezza](sicurezza.md). |
| Un solo server di gioco, un solo utente (D-12, D-35) | La configurazione sta in variabili d'ambiente, niente multi-server né gestione utenti. |
| Il server di gioco espone solo la sua interfaccia web GIANTS | È l'unica fonte di dati e di comandi: feed XML, immagine della mappa, salvataggio, pagina dei log, pannello di controllo. |

## 3. Struttura del repository

Un solo `package.json`, senza monorepo (D-20). Il codice è diviso per **cosa può fare**, non per tecnologia:

```
api/       Funzioni Vercel: un file = un endpoint. Sottili: controllano la sessione e chiamano server/ e core/.
server/    Tutto ciò che fa I/O: rete verso il server di gioco, cookie, configurazione, protezioni dei comandi.
core/      Logica pura, senza I/O: parser del feed, derivazione dello stato, analisi del log. È la parte più testata.
shared/    Tipi e regole comuni a browser e backend (contratti delle API, tabella dei comandi ammessi).
src/       App Angular: pagine, componenti, store, stile.
public/    Icone e manifest dell'app installabile.
docs/      Questa documentazione.
```

Dipendenze consentite tra le cartelle: `api` → `server` → `core`; `core` e `shared` non importano nulla di Node. `shared/api-types.ts` è l'unica fonte dei tipi delle API: frontend e backend lo importano entrambi, quindi non possono divergere (principio P-07: TypeScript `strict`, niente `any`).

### Le funzioni di `api/`

| File | Endpoint | Cosa fa |
|---|---|---|
| `login.ts`, `logout.ts`, `session.ts` | `/api/login`, `/api/logout`, `/api/session` | Accesso e uscita |
| `status.ts` | `/api/status` | Stato del server, giocatori, ping |
| `mods.ts` | `/api/mods` | Mod attive della partita |
| `map.ts` | `/api/map` | Immagine della mappa (proxy con cache) |
| `log/analyze.ts` | `/api/log/analyze` | Legge e analizza il log |
| `server/stop.ts`, `restart.ts`, `start.ts`, `start-settings.ts` | `/api/server/…` | Ferma, riavvia, avvia la partita |
| `mods/[action].ts` | `/api/mods/installed`, `activate`, `deactivate`, `delete`, `upload-token`, `upload-forward` | Gestione delle mod e caricamento di uno zip |

I contratti completi, con errori e codici HTTP, sono in [api.md](api.md).

## 4. Le fonti dei dati

Il sito legge e scrive solo da due porte del server di gioco, entrambe dichiarate nelle variabili d'ambiente:

| Fonte | Come | A cosa serve |
|---|---|---|
| Feed XML dell'interfaccia GIANTS | HTTP `GET`, con il codice del feed | Stato, giocatori, mod attive della partita |
| Immagine della mappa | HTTP `GET`, con il codice del feed | Pannello «Mappa» |
| Salvataggio (`careerSavegame`) | HTTP `GET`, con il codice del feed | Sapere quali mod richiede il salvataggio |
| Pagine dell'interfaccia GIANTS (log, pagina iniziale, pagina Mod) | HTTP, dopo il login admin | Analisi del log; impostazioni di avvio; elenco delle mod |
| Comandi dell'interfaccia GIANTS | HTTP `POST`, dopo il login admin | Avvia, Ferma, Riavvia, attiva/disattiva/elimina mod, carica zip |
| Porta di gioco | TCP, solo apertura e chiusura della connessione | Ping |

Le richieste verso GIANTS sono costruite **solo da modelli fissi** (una lista chiusa), mai da una funzione generica «invia richiesta»; vedi [sicurezza](sicurezza.md#liste-chiuse-di-richieste).

## 5. Lo stato del server

`core/status/derive-status.ts` è una funzione pura: riceve l'esito del feed e del ping e restituisce lo stato. Feed e ping partono **in parallelo**, con timeout di 5 s e 2 s, così una risposta non impiega mai la somma dei due.

| Stato | Quando |
|---|---|
| `IN_GIOCO` | Il feed riporta la partita e almeno uno slot è occupato |
| `IN_ATTESA` | Il feed riporta la partita e nessuno slot è occupato (la partita è in pausa) |
| `FERMA` | Il feed risponde, ma senza partita (nome e mappa vuoti) |
| `IRRAGGIUNGIBILE` | Il feed non risponde entro il timeout |
| `IN_AVVIO` | Previsto nel contratto, ma **oggi non viene mai calcolato**: per riconoscerlo bisognerebbe leggere il log a ogni aggiornamento, e si è scelto di non farlo (D-105). Dopo il comando Avvia, la scheda mostra «Avvio richiesto» finché lo stato cambia. |

Il ping usa una connessione TCP alla porta di gioco; se la porta non accetta connessioni, si usa il tempo di risposta del feed e la risposta lo dice (`method: "feed"`).

Un feed che risponde ma non si può leggere (HTTP non 2xx, XML non valido) non è uno stato del server, è un errore: il client mostra l'ultimo dato valido con l'etichetta «non aggiornato» (principio P-09, onestà dei dati).

```mermaid
sequenceDiagram
    participant UI as Browser (StatusStore)
    participant API as /api/status
    participant G as Server di gioco
    loop ogni 60 s, solo con la scheda visibile
        UI->>API: GET /api/status (cookie di sessione)
        API->>API: verifica la sessione
        par in parallelo
            API->>G: GET feed XML (timeout 5 s)
        and
            API->>G: TCP sulla porta di gioco (timeout 2 s)
        end
        API->>API: parseFeed + deriveStatus
        API-->>UI: StatusResponse
    end
```

## 6. L'analisi del log

Il log di una sessione pesa circa 0,7 MB, con migliaia di righe, ed è quasi illeggibile a occhio. Il sito legge al massimo 8 MB: oltre, l'analisi non è possibile. L'analisi lo trasforma in un elenco di problemi spiegati in italiano e attribuiti alle mod. Parte solo quando l'utente preme «Analizza log», al massimo una volta al minuto.

```mermaid
flowchart LR
    A["Login admin<br/>+ pagina dei log"] --> T["Testo del log"]
    S["Salvataggio dal feed<br/>(in parallelo)"] --> C
    T --> K["Tokenize<br/>righe → messaggi"]
    K --> N["Rumore<br/>righe ripetitive escluse"]
    N --> R["Regole<br/>spiegazione + impatto"]
    R --> AT["Attribuzione<br/>a quale mod"]
    K --> I["Inventario mod<br/>presenti, aggiunte, scartate"]
    AT --> AG["Aggregazione<br/>per mod e regola"]
    I --> C["Indizi di conflitto"]
    AG --> OUT["LogAnalysis"]
    C --> OUT
```

Il codice è in `core/log/` (nessun I/O, testato con log reali anonimizzati):

- **`tokenize.ts`**: riconosce timestamp, livello (`Error`, `Warning`, `Warning (performance)`, `Info`…), righe di continuazione e call stack Lua, fine riga LF e CRLF.
- **`noise.ts`**: una riga identica che si ripete più di 1000 volte è rumore: si conta ma non entra nei totali.
- **`rules.ts`**: dizionario ordinato di regole `{ pattern, titolo, spiegazione, cosa fare, impatto }`. Vince la prima che corrisponde. Ciò che non corrisponde finisce in «Non classificati», così si vede quali regole aggiungere (vedi [sviluppo](sviluppo.md#una-regola-del-log)).
- **`attribute.ts`**: attribuisce ogni messaggio a una mod con sei metodi in ordine di affidabilità. I primi tre (percorso `…/mods/NOME/…`, nome citato nel messaggio, tag `[NOME]`) sono mostrati come **certi**; gli altri tre (ultima riga `Load mod:`, riga vicina, call stack) come **probabili**. Se nessun metodo trova una mod, il messaggio va a «Gioco / sconosciuta».
- **`inventory.ts`**: confronta le mod presenti sul server (`Available mod`) con quelle aggiunte alla partita (`adding mod`) per trovare quelle scartate o non caricate.
- **`conflicts.ts`**: sei tipi di indizio (stessa mod duplicata, prefisso `FS22_`, errore nel codice di un'altra mod, mod richiesta dal salvataggio ma assente, mod nel salvataggio ma non aggiunta, specializzazione registrata due volte), ognuno con un grado di affidabilità. Sono sempre presentati come **possibili** conflitti, mai come certezze.
- **`timestamps.ts`**: i timestamp del log sono in UTC; il backend li converte in ISO e il browser li mostra nel fuso dell'utente.

## 7. Comandi e gestione delle mod

Qui il sito **scrive** sul server di gioco, quindi è la parte più protetta. Il flusso di un comando (Ferma, Riavvia, Avvia) è sempre lo stesso, in `server/command-handler.ts`:

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as /api/server/stop
    participant G as Interfaccia GIANTS
    UI->>API: POST (dopo conferma nel dialogo)
    API->>API: 1 · solo POST, sessione valida, Origin del sito
    API->>API: 2 · solo in Production
    API->>API: 3 · attesa di 60 s dall'ultimo comando (cookie firmato)
    API->>G: 4 · rilegge lo stato dal feed
    API->>API: 5 · lo stato ammette il comando?
    API->>G: 6 · login admin
    API->>G: 7 · POST del comando (modello fisso)
    API->>G: 8 · Ferma e Avvia: rilegge la pagina e verifica che lo stato sia cambiato
    API-->>UI: 204 (con la verifica riuscita) oppure un errore in italiano
```

Due scelte nascono da cose scoperte provando sul server vero:

- **L'interfaccia GIANTS risponde `303` a qualunque `POST`**, eseguito o no. Per questo il sito non si fida della risposta HTTP: dopo il comando rilegge la pagina e dichiara successo solo se lo stato è davvero cambiato.
- **Il server web di GIANTS legge gli header con le maiuscole esatte** (`Content-Length`, non `content-length`), e `fetch` di Node li scrive in minuscolo: il comando veniva accettato ma ignorato. I comandi partono perciò da `server/sources/form-fetch.ts`, che usa `node:http` e scrive gli header come un browser.

La tabella di quali comandi sono ammessi in quale stato è una sola, in `shared/commands.ts`, usata sia dai pulsanti nel browser sia dal controllo nel server, così non possono divergere.

| Stato | Avvia | Ferma | Riavvia | Mod (attiva, disattiva, elimina, zip) |
|---|---|---|---|---|
| Partita ferma | sì | no | no | sì |
| In attesa / In gioco | no | sì | sì | no |
| In avvio / Irraggiungibile | no | no | no | no |

**Avvia** legge dalla pagina GIANTS le impostazioni della partita (slot, mappa, nome, password…) e le rimanda invariate; rifiuta di partire se mancano campi attesi o ne compare uno sconosciuto. Nome e password della partita non escono mai dal server.

### Caricamento di uno zip

Uno zip può pesare fino a 1 GB e le funzioni Vercel non accettano corpi oltre 4,5 MB, quindi il file non passa dalla funzione in ingresso:

```mermaid
sequenceDiagram
    participant UI as Browser
    participant T as /api/mods/upload-token
    participant BL as Vercel Blob (privato)
    participant FW as /api/mods/upload-forward
    participant G as Interfaccia GIANTS
    UI->>T: chiede un token (sessione, Origin, Production)
    T-->>UI: token valido per quel solo percorso
    UI->>BL: carica lo zip a pezzi da 8 MB
    UI->>FW: { pathname }
    FW->>G: login, pagina Mod: partita ferma e nome non presente
    FW->>BL: legge a flusso (controlla l'intestazione PK)
    FW->>G: POST multipart a flusso, al massimo 260 s
    FW->>G: rilegge la pagina Mod: lo zip compare tra le mod?
    FW->>BL: cancella lo zip (anche in caso di errore)
    FW-->>UI: elenco aggiornato
```

Il token del Blob ammette solo `application/zip`, un solo percorso, nessuna sovrascrittura, e il file scade comunque dopo 1 giorno se la funzione si interrompe. Se la variabile `BLOB_READ_WRITE_TOKEN` manca, solo queste due rotte rispondono «caricamento non attivo» e il resto del sito funziona.

## 8. Il frontend

**Stack**: Angular 22 con componenti standalone, `signals`, `ChangeDetectionStrategy.OnPush` e la sintassi `@if` / `@for`; TypeScript `strict`; CSS puro con variabili CSS; Chart.js per i grafici. Nessuna libreria di componenti UI: tabelle, menu, finestre di dialogo e liste usano HTML nativo (`<table>`, `<dialog>`, `<details>`), che è già accessibile.

**Pagine** (tutte caricate al primo uso, `loadComponent`):

| Rotta | Pagina |
|---|---|
| `/login` | Accesso |
| `/` | Home: indicatori (stato, giocatori, ping, mod attive, errori nel log), pannello «Ultimo log», mappa |
| `/utenti` | Utenti online, con veicolo, livelli e stato dell'aiuto automatico |
| `/mod` | Mod, in quattro schede: Elenco, Problemi, Conflitti, Non aggiunte; più «Gestisci» e «Carica zip» |
| `/log` | Log analizzato, con filtri per mod, impatto, livello e ricerca |

Tutte le rotte tranne `/login` stanno dietro un `authGuard`; un interceptor HTTP manda al login su qualunque `401`.

**Stato dell'applicazione**: bastano servizi con `signals`, senza una libreria di stato.

| Store | Cosa tiene |
|---|---|
| `StatusStore` | Ultimo stato valido, errore, polling ogni 60 s solo con la scheda visibile, conto alla rovescia di «Aggiorna ora». Se una richiesta fallisce resta l'ultimo dato, segnato «non aggiornato». |
| `AnalysisStore` | Ultima analisi del log (salvata in `sessionStorage`), cooldown di 60 s, avanzamento |
| `CommandStore` | Dialogo di Avvia, Ferma, Riavvia: conferma → invio → esito |
| `ModManageStore` | Elenco gestibile delle mod, selezione, azioni, caricamento di uno zip |

Gli store sono forniti dalla shell (`AppShell`), quindi vivono quanto la sessione: dopo l'uscita il polling si ferma.

**Stile**: i colori, gli spazi e le dimensioni del testo sono **token** in `src/styles/tokens.css` (ruoli di Material Design 3, tema scuro di base e chiaro automatico con `prefers-color-scheme`); nei componenti non si scrive mai un valore, solo `var(--…)`. Un test controlla che ogni coppia testo/sfondo abbia contrasto almeno 4,5:1 in entrambi i temi (`tests/styles/tokens.test.ts`).

**App installabile**: `public/manifest.webmanifest` e le icone permettono di aggiungere il sito alla schermata Home di un telefono. Non c'è un service worker: l'app non funziona offline.

## 9. Come si prova tutto questo

Il codice è coperto da due insiemi di test (Vitest): quelli di `core/`, `server/` e `api/` in `tests/`, che girano in Node con fixture anonimizzate e con `fetch` e socket finti, e quelli dei componenti Angular accanto al codice, in `src/**/*.spec.ts`. Nessun test contatta il server di gioco. Dettagli in [sviluppo.md](sviluppo.md).
