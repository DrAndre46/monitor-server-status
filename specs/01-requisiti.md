# 01 — Requisiti

Formato dei criteri (EARS):
- "QUANDO <evento>, il sistema DEVE <comportamento>"
- "SE <condizione>, ALLORA il sistema DEVE <comportamento>"
- "Il sistema DEVE <comportamento>" (requisito sempre valido)

Ogni requisito indica la **fonte** del dato e cosa resta **DA VERIFICARE**. I principi di riferimento sono in `00-principi.md`, le decisioni in `decisioni.md`.

---

## 0. Fonti dei dati

| ID | Fonte | Accesso | Campione |
|---|---|---|---|
| F-FEED | XML `dedicated-server-stats.xml` | HTTP, token | `samples/feed-acceso.xml` |
| F-MAP | JPG `dedicated-server-stats-map.jpg` | HTTP, token | — |
| F-SAVE | `careerSavegame` | HTTP (feed) oppure FTPS `savegame2/careerSavegame.xml` | `samples/careerSavegame.xml` |
| F-LOGDIR | elenco dei `log_*.txt` nella radice (e in `logs/`) | FTPS | screenshot |
| F-LOG | `/log_AAAA-MM-GG_HH-mm-ss.txt` nella **radice**: log della sessione in corso | FTPS | `samples/log_2026-10-27_16-15-33.txt` |
| F-CONSOLE | `instance_logs/console.log` | FTPS | `samples/console.log` |
| F-PING | connessione TCP a host e porta di gioco | TCP | — |

### Osservazioni dai campioni (27/10/2026)

**F-FEED, partita accesa**
- `Server`: `name`, `mapName`, `version`, `game`, `mapSize`, `mapOverviewFilename`, `dayTime`.
- `Slots`: `capacity`, `numUsed`. Contiene un elemento `Player` per ogni slot: quelli liberi hanno solo `isUsed="false"`.
- `Player` occupato: `isUsed`, `isAdmin`, `uptime`, `x`, `y`, `z`, con il nome come testo.
- `Mods/Mod`: 1007 voci, cioè le mod attive nella partita (DLC inclusi). Coincidono con le voci `<mod>` di F-SAVE.
- Sezioni non usate (fuori ambito): `Vehicles`, `Fields`, `Farmlands`.
- Il campione non contiene il token.

**F-SAVE**
- Contiene `<mod modName title version required fileHash>`: 1007 voci, di cui 1 con `required="true"`.
- Contiene anche dati economici (`money`), che restano fuori ambito.

**F-LOG**
- L'intestazione contiene 1000 righe `Available mod` e le righe `Available dlc`.
- Ci sono 1006 righe `adding mod` e 1000 righe `Load mod:`.
- Ci sono righe di errore senza timestamp nell'intestazione, per esempio `Error: Missing title in mod NOME`.
- I percorsi delle mod hanno la forma `Z:/data/mods/NOME/…`, non `/mods/NOME/`.
- Ci sono riferimenti alla mod nella forma `'NOME.tipo'`, per esempio `vehicle type 'FS25_Crai2.Crai1000'`.
- Il campione `log_2026-10-27_16-08-30.txt` si ferma alle 16:11:46, durante il caricamento della mappa: è un avvio interrotto, seguito da un riavvio alle 16:15.

**F-LOG, sessione completa** (`log_2026-10-27_16-15-33.txt`, 10,5 MB, 245.717 righe)
- I timestamp sono in ora locale del server (CET, UTC+1), senza fuso orario.
- Marcatori dell'avvio: `Starting multiplayer server game (Dedicated Server)` (+1:34 dal nome del file), `Started network game (10000)`, `Loading map` (+2:03), `Entered Gameplay` (+10:51). La mappa da sola impiega circa 9 minuti.
- `Game saved successfully (savegame2)` ogni 20 minuti, più i salvataggi manuali.
- **Il log registra ingressi e uscite**: `NOME joined the game` e `NOME left the game`. Questo contraddice il contesto iniziale. Lo storico resta fuori ambito, ma il dato serve come verifica (V-3).
- 540 `Error:`, 9 `Error (percorso)`, 354 `Warning (percorso)`, 105 `Warning:`, 42 `Warning (performance):`, 53 `LUA call stack`.
- Il 95% delle righe è "rumore": 116.109 coppie `Current located pallets` + un numero, ogni 50 ms circa, senza nessuna mod citata. È questo rumore a portare il file a 10 MB.
- Ci sono anche righe `Console command: …` e messaggi di mod senza livello, per esempio `FSN_UnloadBalesEarly: …` e `Real Dirt Color successfully applied to …`.
- Verificato: questo file si trova nella **radice** dell'FTP. `logs/` contiene invece 5 file del 27/10, tutti tra 560 e 685 KB (ipotesi: copie troncate o sessioni precedenti).
- DA VERIFICARE: se nella radice c'è sempre e solo il log della sessione in corso, e cosa succede al riavvio (il file passa in `logs/`?).

**F-CONSOLE**
- Contiene una riga `<data> - Server is starting now!` con l'ora locale CET, e l'errore innocuo `XDG_RUNTIME_DIR`.

---

## 1. Accesso

### R-01 · Login
Come amico autorizzato voglio entrare con username e password, così vedo il sito.
- QUANDO l'utente invia credenziali corrette, il sistema DEVE creare una sessione (cookie `HttpOnly`, `Secure`, `SameSite=Lax`, firmato) e mostrare la Home.
- SE le credenziali sono errate, ALLORA il sistema DEVE mostrare "Credenziali non valide", senza dire quale dei due campi è sbagliato.
- SE da uno stesso client arrivano troppi tentativi falliti, ALLORA il sistema DEVE rifiutare i tentativi successivi per un certo tempo. Soglia e tempo si decidono nel design.
- Fonte: env `AUTH_USER`, `AUTH_PASSWORD_HASH`.

### R-02 · Protezione
- SE una richiesta a una pagina o a una API (tranne login e logout) non ha una sessione valida, ALLORA il sistema DEVE rispondere 401 alle API e mandare l'utente al login dalle pagine.
- QUANDO la sessione scade, il sistema DEVE riportare l'utente al login. La durata della sessione si decide nel design.

### R-03 · Logout
- QUANDO l'utente preme "Esci", il sistema DEVE cancellare la sessione e mostrare il login.

---

## 2. Comportamenti comuni

### R-04 · Aggiornamento automatico dei dati leggeri
- Mentre una pagina con dati leggeri (F-FEED, F-PING) è aperta e visibile, il sistema DEVE aggiornarli ogni 60 s (D-07).
- QUANDO la scheda del browser torna visibile e l'ultimo dato ha più di 60 s, il sistema DEVE aggiornarlo subito.
- Mentre la scheda è nascosta, il sistema NON DEVE fare richieste.

### R-05 · Freschezza ed errori
- Il sistema DEVE mostrare in ogni schermata l'ora dell'ultimo controllo riuscito.
- SE una richiesta fallisce, ALLORA il sistema DEVE continuare a mostrare l'ultimo dato valido, segnalarlo come "non aggiornato" e indicare l'errore in italiano.
- Il sistema NON DEVE mai mostrare token, credenziali o URL completi del feed (P-04).

### R-06 · Interfaccia
- Il sistema DEVE essere tutto in italiano, usabile su uno schermo largo 360 px senza scroll orizzontale, con tema chiaro o scuro secondo il sistema operativo (P-08, D-11).
- Il sistema DEVE offrire una navigazione tra Home, Utenti online, Mod e Log.

---

## 3. Home

### R-10 · Stato del server
Come giocatore voglio capire a colpo d'occhio se posso entrare a giocare.
- Il sistema DEVE mostrare uno dei seguenti stati:

| Stato | Condizione (da confermare nel design) | Fonte |
|---|---|---|
| In gioco | F-FEED risponde con la partita e `numUsed ≥ 1` | F-FEED |
| In attesa di giocatori | F-FEED risponde con la partita e `numUsed = 0` | F-FEED |
| In avvio | F-FEED non riporta la partita e il log più recente non contiene ancora `Entered Gameplay` | F-FEED + F-LOGDIR + F-LOG |
| Partita ferma | L'interfaccia web risponde, ma la partita non è attiva | F-FEED |
| Irraggiungibile | Il feed non risponde entro il timeout | F-FEED (+ F-PING) |

- QUANDO lo stato è "In attesa di giocatori", il sistema DEVE indicare che il tempo di gioco è in pausa ("Pause Game If Empty").
- QUANDO lo stato è "In avvio", il sistema DEVE mostrare l'avanzamento in base ai marcatori del log (`Started network game`, `Loading map`, `Entered Gameplay`) e il tempo trascorso dall'avvio.
- DA VERIFICARE:
  - la risposta del feed a partita ferma e durante l'avvio (manca il campione);
  - quale file contiene il log in corso (vedi le osservazioni su F-LOG);
  - quanto costa controllare l'FTP a ogni aggiornamento, da valutare nel design.

### R-11 · Informazioni di contorno sullo stato
- Il sistema DEVE mostrare:
  - "acceso da", cioè l'ora dell'ultimo avvio (fonte F-LOGDIR, dal nome del file più recente, oppure F-CONSOLE);
  - l'ultimo salvataggio (fonte F-LOG, ultima riga `Game saved successfully`);
  - il ping (R-13);
  - l'ora dell'ultimo controllo.
- SE un dato di contorno non è disponibile senza FTP, ALLORA il sistema DEVE mostrarlo solo dopo un'analisi del log (R-40) e segnarlo con l'ora in cui è stato letto.

### R-12 · Riepilogo della partita
- Il sistema DEVE mostrare: nome della partita, mappa, versione del gioco, slot occupati sul totale e immagine della mappa.
- Fonti: F-FEED (`Server@name`, `Server@mapName`, `Server@version`, `Slots@numUsed`, `Slots@capacity`) e F-MAP, passando dal backend (P-04).
- SE l'immagine della mappa non è disponibile, ALLORA il sistema DEVE mostrare un segnaposto.
- DA VERIFICARE: dimensione e peso dell'immagine con `size=512&quality=60`.

### R-13 · Ping
- Il sistema DEVE mostrare la latenza in ms tra il backend e il server, con la dicitura "dal server del sito".
- Fonte: F-PING. SE la porta non accetta connessioni TCP, ALLORA il sistema DEVE usare il tempo di risposta del feed e indicarlo.
- DA VERIFICARE: se la porta 10000 accetta connessioni TCP (P-11).

### R-14 · Riepilogo dell'ultimo log
- Il sistema DEVE mostrare: ora di avvio, ultimo salvataggio, numero di errori e avvisi divisi per impatto (alto, medio, basso) e le 3 mod con più problemi.
- Fonte: F-LOG, tramite l'analisi R-40.
- SE nessuna analisi è ancora stata fatta, ALLORA il sistema DEVE mostrare il pulsante "Analizza log".

---

## 4. Utenti online

### R-20 · Elenco dei giocatori connessi
- Il sistema DEVE elencare i giocatori con `isUsed="true"`, mostrando nome, un'etichetta "Admin" se `isAdmin="true"` e da quanto tempo sono connessi.
- Fonte: F-FEED (`Slots/Player`).
- SE non c'è nessun giocatore, ALLORA il sistema DEVE mostrare "Nessun giocatore connesso".
- Il sistema NON DEVE mostrare le coordinate `x/y/z`.
- Verificato: `uptime` è in **minuti** dall'ultimo ingresso. Confrontando le righe `joined the game` del log con il feed, i 5 valori coincidono.

---

## 5. Mod

### R-30 · Mod presenti e attive
- Il sistema DEVE mostrare:
  - il numero di mod presenti sul server (fonte F-LOG, righe `Available mod`; nel campione sono 1000);
  - il numero di mod attive nella partita (fonte F-FEED `Mods/Mod`, oppure F-SAVE; nel campione sono 1007, DLC inclusi).
- Il sistema DEVE offrire una ricerca per nome o titolo e un filtro "solo attive" / "solo non attive".
- Per ogni mod il sistema DEVE mostrare: titolo, nome tecnico, autore e versione.
- La cartella `mod inutili/` NON DEVE essere considerata.
- Verificato sui campioni: attive (1007) = presenti (1000) + DLC attivi (9) − mod scartate (2).
- La versione può contenere spazi (es. `1.0.0.0 [RC]`): il parser deve tenerne conto.

### R-31 · Mod con errori
- Il sistema DEVE elencare le mod a cui sono attribuiti errori o avvisi, ordinate per impatto e poi per numero di messaggi.
- Il sistema DEVE mostrare anche le mod con soli avvisi a basso impatto (D-10).
- Per ogni mod il sistema DEVE mostrare il conteggio per impatto e un collegamento ai messaggi nel Log, già filtrati.
- Fonte: F-LOG, tramite l'analisi R-40.

### R-32 · Mod scartate
- Il sistema DEVE elencare le mod presenti nella cartella che non sono state caricate, con il motivo se il log lo indica (per esempio `Missing title in mod NOME`).
- Fonte: F-LOG (confronto tra `Available mod` e `Load mod:`, più gli errori dell'intestazione).
- Verificato sui campioni: le 2 mod con `Missing title in mod NOME` sono le uniche presenti ma non attive.
- DA VERIFICARE: se esistono altri messaggi di scarto (servono altri log).

### R-33 · Possibili conflitti
- Il sistema DEVE mostrare gli indizi di conflitto, ognuno con il tipo e un grado di affidabilità (D-09):

| Indizio | Fonte | Affidabilità iniziale |
|---|---|---|
| Stessa mod presente più volte (stesso titolo, autore o hash) | F-LOG `Available mod`, F-FEED | alta con hash uguale, media con titolo uguale |
| Mod con prefisso `FS22_` | nome della mod | media |
| Errore di una mod avvenuto nel codice di un'altra | `LUA call stack` | media |
| Mod richiesta dal salvataggio ma assente sul server | F-SAVE `required="true"` contro F-LOG `Available mod` | alta |
| Stessa specializzazione registrata più volte (`Specialization 'X' already exists`) | F-LOG | bassa |

- Il sistema DEVE presentare gli indizi come "possibili conflitti", mai come certezze (P-09).
- L'ultima riga della tabella è un indizio nuovo, emerso dal campione: va confermato nel design.

---

## 6. Log

### R-40 · Analisi del log su richiesta
- QUANDO l'utente preme "Analizza log", il sistema DEVE scaricare via FTPS il log più recente, analizzarlo e mostrare il risultato.
- SE l'ultimo clic risale a meno di 60 s prima, ALLORA il sistema DEVE disabilitare il pulsante e mostrare i secondi mancanti (D-07).
- Mentre l'analisi è in corso, il sistema DEVE mostrare un indicatore di avanzamento.
- SE l'FTP non risponde o l'analisi supera il tempo massimo, ALLORA il sistema DEVE mostrare un errore in italiano e lasciare visibile l'analisi precedente, se c'è.
- Il sistema DEVE mostrare il nome del file analizzato e l'ora dell'analisi.
- DA VERIFICARE:
  - se l'FTPS di VeryGames accetta connessioni da Vercel (P-11);
  - quale file contiene il log completo;
  - quanto dura il download di un file da oltre 10 MB, che cresce di circa 2 MB l'ora a causa del rumore.

### R-41 · Messaggi spiegati in italiano
- Il sistema DEVE riconoscere i livelli `Error`, `Warning`, `Warning (percorso)`, `Warning (performance)`, `Info`, le forme `file.lua:N: Warning:` e i tag delle mod come `[NOME_MOD]`.
- Il sistema DEVE associare ogni messaggio a una regola (titolo, spiegazione, cosa fare, impatto) e raggruppare i messaggi uguali con un conteggio.
- SE un messaggio non corrisponde a nessuna regola, ALLORA il sistema DEVE metterlo nel gruppo "Non classificati", così si vede quali regole aggiungere.
- Il sistema DEVE unire al messaggio le righe `LUA call stack` che lo seguono e le righe senza timestamp che lo continuano.
- Il sistema DEVE riconoscere le righe di rumore ripetitivo (es. `Current located pallets`), escluderle dai conteggi e mostrarne solo il totale con la probabile origine.
- Il sistema DEVE mostrare gli orari del log come ora locale del server (CET/CEST).

### R-42 · Attribuzione alla mod
- Il sistema DEVE attribuire ogni messaggio a una mod, seguendo quest'ordine di affidabilità:
  1. percorso `…/mods/NOME/…` (nel campione `Z:/data/mods/NOME/`);
  2. nome della mod citato nel messaggio, anche nella forma `'NOME.tipo'`;
  3. tag della mod `[…]`;
  4. ultima riga `Load mod:` precedente;
  5. riga vicina con lo stesso timestamp;
  6. mod presente nel call stack.
- Le attribuzioni dei livelli 1–3 DEVONO essere mostrate come "certe", quelle dei livelli 4–6 come "probabili".
- SE nessuna regola trova una mod, ALLORA il sistema DEVE attribuire il messaggio a "Gioco / sconosciuta".

### R-43 · Raggruppamento e filtri
- Il sistema DEVE permettere di filtrare per mod, per impatto e per livello, e di cercare per testo.
- Il sistema DEVE raggruppare i messaggi per mod e, dentro ogni mod, per regola.
- QUANDO l'utente arriva dalla pagina Mod (R-31), il sistema DEVE aprire il Log già filtrato su quella mod.

---

## 7. Fuori ambito

Non vanno proposti né implementati:
- CPU, RAM e disco del server;
- storico di ingressi e uscite dei giocatori;
- ping dei singoli giocatori e loro posizione sulla mappa;
- notifiche;
- analisi del contenuto degli zip delle mod;
- dati economici e di gioco: soldi, ora di gioco, veicoli, campi, terreni;
- multi-server (D-12);
- cache condivisa tra utenti (D-08, rimandata alla v2);
- scraping del pannello VeryGames (P-03).

---

## 8. Riepilogo DA VERIFICARE

| # | Cosa | Come | Requisiti |
|---|---|---|---|
| V-1 | Risposta del feed a partita ferma e durante l'avvio | campione `feed-fermo.xml` | R-10 |
| V-2 | Il log in corso è nella radice (**verificato**). Resta da capire il ciclo di vita al riavvio e il ruolo di `logs/` | osservare la radice e `logs/` dopo un riavvio | R-10, R-11, R-40 |
| ~~V-3~~ | Unità di `uptime` | **risolto**: minuti | R-20 |
| ~~V-4~~ | Differenza tra mod attive e presenti | **risolto**: 1000 + 9 DLC − 2 scartate | R-30 |
| V-5 | Altri messaggi di scarto oltre a `Missing title` | altri log | R-32 |
| V-6 | FTPS da Vercel `fra1` | primo deploy | R-40 |
| V-7 | Porta 10000 aperta in TCP | primo deploy | R-13 |
| V-8 | Peso dell'immagine della mappa | primo deploy | R-12 |
| V-9 | Chart.js funziona con la CSP `default-src 'self'` (D-33) | Preview con CSP attiva | R-14 |
