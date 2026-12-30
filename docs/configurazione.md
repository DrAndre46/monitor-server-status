# Configurazione e rilascio

Cosa serve per far girare il sistema intero: il server di gioco, un progetto Vercel e le variabili d'ambiente. **Nessun valore reale** va mai scritto nel repository, nei commit, nelle issue o nelle schermate: i segreti stanno solo nelle variabili d'ambiente.

## 1. Cosa serve sul server di gioco

Il sito legge e comanda un server dedicato di Farming Simulator 25 attraverso la sua **interfaccia web GIANTS**. Servono:

- l'interfaccia web raggiungibile da Internet in HTTP (di solito su una porta non standard), da cui il sito prende feed, mappa, salvataggio, log e pagine di controllo;
- il **feed** (`dedicated-server-stats.xml`) attivo e protetto da un **codice**; conviene impostare l'intervallo della Web API del server a 60 s, perché il sito interroga il feed una volta al minuto;
- un **account admin** dell'interfaccia web: il sito lo usa per leggere i log e dare i comandi;
- la **porta di gioco** aperta, per il ping. È facoltativa: se non accetta connessioni TCP, il sito mostra il tempo di risposta del feed e lo dice.

Le funzioni di Vercel sono nella regione `fra1` (Francoforte). La regione è fissata in `vercel.json`: va bene se il server di gioco è in Europa centrale e va rivista altrove.

## 2. Variabili d'ambiente

Sono validate a ogni invocazione da `server/config.ts` con uno schema scritto a mano. Se ne manca una o ha un valore non valido, le API rispondono `500` e il nome della variabile compare **solo nei log** di Vercel, mai nella risposta.

| Variabile | Obbligatoria | Contenuto | Note |
|---|---|---|---|
| `GIANTS_BASE_URL` | sì | Indirizzo dell'interfaccia web: `http://host:porta` | Solo protocollo, host e porta; niente percorso, credenziali o parametri |
| `FEED_TOKEN` | sì | Codice del feed | Usato per feed, mappa e salvataggio |
| `GIANTS_WEB_USER` | sì | Utente admin dell'interfaccia web | |
| `GIANTS_WEB_PASSWORD` | sì | Password admin dell'interfaccia web | |
| `GAME_HOST` | sì | Nome host o IPv4 di gioco | Senza porta né `http://` |
| `GAME_PORT` | sì | Porta di gioco | Intero da 1 a 65535 |
| `AUTH_USER` | sì | Nome utente per entrare nel sito | |
| `AUTH_PASSWORD` | sì | Password per entrare nel sito | Almeno 8 caratteri; si confronta in tempo costante |
| `SESSION_SECRET` | sì | Segreto con cui si firma il cookie di sessione | Almeno 32 caratteri casuali; cambiarlo chiude tutte le sessioni |
| `SERVER_TIMEZONE` | sì | Fuso con cui il log è scritto, nome IANA | `UTC` per i log osservati; il browser mostra poi gli orari nel fuso dell'utente |
| `BLOB_READ_WRITE_TOKEN` | no | Token dello store Vercel Blob | Serve solo a caricare uno zip dal sito; lo crea Vercel quando si collega lo store al progetto |
| `VERCEL_ENV` | (la imposta Vercel) | `production`, `preview` o `development` | I comandi di scrittura funzionano solo con `production` |

`.env.example` in radice elenca i nomi (senza valori). In locale si copia in `.env`, che è escluso da git.

> Per generare un `SESSION_SECRET`: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

## 3. Il progetto Vercel

Il progetto è su **Vercel Hobby** (gratuito, uso personale non commerciale), con il preset Angular:

| Impostazione | Valore |
|---|---|
| Framework | Angular (rilevato da Vercel; la cartella di output la trova da sola) |
| Node.js | 24.x (viene da `engines.node` in `package.json`) |
| Regione delle funzioni | `fra1` (`vercel.json`) |
| Production Branch | `main` |
| Variabili | tutte le obbligatorie, per Production **e** Preview, marcate «Sensitive» |
| Storage | uno store **Blob privato** collegato al progetto, solo se si vuole caricare zip dal sito |

Cosa fa `vercel.json`:

- `regions: ["fra1"]`;
- `functions`: la sola funzione `api/mods/[action].ts` ha `maxDuration: 300` (serve all'inoltro di uno zip, fino a 260 s);
- `headers`: gli header di sicurezza e la Content-Security-Policy delle pagine statiche (vedi [sicurezza](sicurezza.md)).

Due dettagli tecnici da non perdere:

- `api/tsconfig.json` fa compilare le funzioni in **CommonJS**: in ESM Node non risolve gli import senza estensione.
- `angular.json` imposta `optimization.styles.inlineCritical: false`: il CSS critico inline sarebbe bloccato dalla CSP (`script-src 'self'`). Un test controlla che le due cose restino coerenti.

### Limiti di Vercel Hobby che il progetto rispetta

| Limite | Come |
|---|---|
| 12 funzioni per deploy | `api/` ne ha 12; un test fallisce se aumentano. Le rotte delle mod stanno in una sola funzione |
| Corpo di richiesta e risposta fino a circa 4,5 MB | La mappa è limitata a 4 MB; gli zip non passano dalla funzione in ingresso ma dal Blob |
| Durata massima delle funzioni | 300 s per l'inoltro degli zip; le altre durano pochi secondi |
| Blob: 1 GB di storage, 10 GB di trasferimento, 2.000 operazioni avanzate al mese | Il file dello zip è cancellato a fine inoltro; oltre quota il Blob si blocca per 30 giorni senza addebito |

## 4. Rami e rilascio

| Ramo | Ruolo | Deploy |
|---|---|---|
| `main` | Produzione | Production su Vercel |
| `dev` | Sviluppo | Preview su Vercel (i comandi di scrittura sono spenti) |
| `release/…` | Rilascio | Preview, poi PR verso `main` |

Si lavora direttamente su `dev`. Su `main` si arriva solo con una **PR di rilascio** da un ramo `release/…`, che contiene un commit in più: toglie ciò che alla produzione non serve (specifiche, test, script, CI, file di configurazione di lint e formato) e lascia il README e la cartella `docs/`. La PR si unisce con un **merge commit** (mai squash né rebase) e dopo `dev` registra `main` con `git merge -s ours origin/main`, così contiene la produzione e tiene tutti i suoi file.

La CI (GitHub Actions) esegue su ogni push su `dev` e su ogni PR verso `dev` (sulla PR di rilascio verso `main` non parte, perché `release/…` toglie `.github/`): `typecheck`, `lint`, `format:check` e `test`, con Node 24.x. Non usa segreti: i test non toccano la rete.

## 5. Primo avvio, passo per passo

1. Crea il progetto su Vercel importando il repository; scegli `main` come Production Branch e Node 24.x.
2. Inserisci le variabili d'ambiente della tabella (Production e Preview, «Sensitive»). Inventa tu `AUTH_USER`, `AUTH_PASSWORD` e `SESSION_SECRET`.
3. Fai il primo deploy. Apri il sito: la pagina di accesso deve comparire.
4. Entra: la Home mostra lo stato del server. Se mostra «Irraggiungibile», controlla `GIANTS_BASE_URL`, `FEED_TOKEN` e che l'interfaccia web del server accetti connessioni da Internet.
5. Prova «Analizza log»: se risponde «Accesso al pannello del server rifiutato», `GIANTS_WEB_USER` o `GIANTS_WEB_PASSWORD` non sono corretti.
6. Solo se ti serve caricare zip: crea lo store Blob da Storage e collegalo al progetto, poi rifai il deploy.
7. Dopo aver cambiato una variabile, serve un nuovo deploy perché la funzione la veda.
