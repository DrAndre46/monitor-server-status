# 01 — Requisiti

Formato dei criteri (EARS):
- "QUANDO <evento>, il sistema DEVE <comportamento>"
- "SE <condizione>, ALLORA il sistema DEVE <comportamento>"
- "Il sistema DEVE <comportamento>" (requisito sempre valido)

Ogni requisito indica la **fonte** del dato e cosa resta **DA VERIFICARE**. I principi di riferimento sono in `00-principi.md`, le decisioni in `decisioni.md`.

---

## 0. Fonti dei dati

Dal 2026-10-29 il server è su BisectHosting (D-34). Il sito non accede ai file del server: legge solo l'interfaccia web GIANTS e la porta di gioco (D-36, D-37). Indirizzo, porte e credenziali stanno solo nelle env (P-04).

| ID | Fonte | Accesso | Campione |
|---|---|---|---|
| F-FEED | XML `dedicated-server-stats.xml` | HTTP, interfaccia web GIANTS, codice (token) | `samples/feed-acceso.xml` |
| F-MAP | JPG `dedicated-server-stats-map.jpg` | HTTP, codice (token) | — |
| F-SAVE | `careerSavegame` | HTTP, interfaccia web GIANTS (richiesta verificata da Andrea nel browser e dalla Preview di Vercel, V-10) | `samples/careerSavegame.xml` |
| F-LOG | pagina `logs.html` dell'interfaccia GIANTS, tipo Game: il log più recente, anche se la sessione è in corso | HTTP, login admin, sola lettura (D-36, P-12) | `samples/log_2026-10-28_23-54-48.txt`, `samples/log_2026-10-28_22-19-16.txt` |
| F-PING | connessione TCP a host e porta di gioco | TCP | — |

Cadono rispetto a VeryGames: F-LOGDIR (elenco dei log nella radice dell'FTP) e F-CONSOLE (`instance_logs/console.log`: il campione `console.log.9` ha solo 126 byte).

### Osservazioni dai campioni BisectHosting (28–29/10/2026)

**F-FEED, partita accesa** (`feed-acceso.xml`, circa 215 KB)
- Il file inizia con un BOM UTF-8: il parser deve tollerarlo.
- `Server`: `name`, `mapName`, `version`, `game`, `mapSize`, `mapOverviewFilename`, `dayTime`. Partita `Illschwang`.
- `Slots`: `capacity="8"`, `numUsed`. Un elemento `Player` per ogni slot; quelli liberi hanno solo `isUsed="false"`.
- `Player` occupato: `isUsed`, `isAdmin`, `uptime`, con il nome come testo; `x`, `y`, `z` ci sono solo per alcuni.
- `Mods/Mod`: 1001 voci con `name`, `author`, `version`, `hash` e il titolo come testo (con entità XML, es. `&amp;`); 9 sono DLC (`pdlc_*`).
- Negli attributi `author` e `version` alcuni caratteri sono codificati **due volte**: `]` diventa `&amp;#93;` (43 autori e 1 versione, `1.0.0.0 [RC]`) e `&` diventa `&amp;amp;` (2 autori). Log e salvataggio riportano gli stessi valori decodificati; il titolo, nel testo, è codificato una volta sola. Il parser decodifica ancora una volta solo `author` e `version` (D-52).
- Sezioni non usate (fuori ambito): `Vehicles`, `Fields`, `Farmlands`.
- Nessun token nel campione.

**F-SAVE** (`careerSavegame.xml`)
- Anche qui c'è il BOM. 1001 voci `<mod modName title version required fileHash>`, 9 di DLC e 1 con `required="true"` (la mappa).
- Le 1001 voci coincidono con quelle del feed.
- Contiene dati economici (`money`), fuori ambito.

**F-LOG, pagina `logs.html`** (analizzata sul salvataggio fatto da Andrea; il server non è stato contattato)
- Una pagina HTML con un modulo (`log_type`: Game, Server, Webserver; `log_file`; pulsanti **Select** e **Delete**). Non ha un download.
- Il testo del log è dentro `<div id="log_textarea">`, con le entità HTML (`&amp;`, `&lt;`). Lo script della pagina dichiara `logFile`, `logActive` (1 se il file è in scrittura) e `logReadOffset` (byte letti).
- Il log intero è nella pagina: 733.522 byte con fine riga CRLF, che coincidono con `logReadOffset`. Un aggiornamento in diretta passa da una richiesta `log.json.longpoll` (`offset` in byte), non necessaria alla v1.
- Il login è richiesto (provato da Andrea in incognito e da telefono). Come funziona il login è DA VERIFICARE (V-11).
- La pagina elenca 6 file di tipo Game; il più recente è quello della sessione in corso.
- Pagina del 10/11/2026: l'elenco dei file non sta in un `<select>` ma nello script, `logFiles = {'3': [...], '0': [...], '1': [...]}`, dal più recente al più vecchio (il `log_file` del modulo è vuoto). `logFile` è il primo di `logFiles['3']` (`log_2026-11-09_13-15-00.txt`) e `logActive = 1` con la sessione in corso (V-2). Il testo ha 863.245 byte, uguale a `logReadOffset`; il `<div>` inizia con un a capo in più.

**F-LOG, contenuto** (`log_2026-10-28_23-54-48.txt`, 726 KB, 7.283 righe; `log_2026-10-28_22-19-16.txt`, 737 KB, 7.466 righe)
- I timestamp sono in UTC (V-13, verificato il 10/11/2026; prima si era supposto CET, UTC+1), senza indicazione del fuso. Vale anche per l'ora nel nome del file.
- L'intestazione ha `Available mod` (995 righe), `Available dlc` (11) e righe `Error:` / `Warning:` senza timestamp (per esempio `Error: Missing title in mod NOME`).
- Poi `adding mod Titolo;versione;autore;NOME HASH` (990, di cui 9 DLC `pdlc_*`) e `Load mod: NOME` (981 mod; altre righe `Load mod:` non sono mod, per esempio `Load mod: Screenshot`).
- Marcatori dell'avvio, dal nome del file: `Starting multiplayer server game` (+1:22 / +1:30), `Started network game`, `Loading map` (+1:35 / +1:46), `Entered Gameplay` (+2:48 / +3:03). L'avvio dura circa 3 minuti, non 11 come su VeryGames.
- `Game saved successfully (savegame2)` ogni 20 minuti.
- Giocatori: `NOME joined the game`, `NOME left the game` e `NOME lost connection to the game`, con rientri. Nel log delle 22:19 ci sono 5 giocatori e 3 ingressi di uno stesso giocatore. Lo storico resta fuori ambito.
- Nel log delle 23:54 ci sono circa 550 `Error` e 550 `Warning`, in gran parte ripetuti (es. `… is not available anymore`, 440 righe), più `Warning (performance)` (42) e `LUA call stack` (53).
- Il rumore `Current located pallets` di VeryGames non compare in questi log; la regola resta (D-21).
- Il file non ha una riga di chiusura: una sessione finisce senza marcatore.
- Nessuna password, indirizzo o token nel log.

**Mod: feed, salvataggio e log coincidono se presi nello stesso momento** (V-12)
- 28/10, momenti diversi (feed e salvataggio di circa un'ora prima del log): nel log delle 23:54, 995 mod presenti, 990 aggiunte (981 mod + 9 DLC), 14 presenti ma non aggiunte; 2 con `Missing title in mod NOME`, 12 nel salvataggio (1001 voci) senza nessun motivo nel log. Quella differenza non si è ripresentata.
- 10/11, campioni dello stesso momento (sessione avviata il 09/11 alle 13:15; feed ≈ 18:55, salvataggi dopo gli autosave delle 18:40 e delle 19:01, log tra le 18:50 e le 19:05, ora del log; 4 giocatori connessi): feed e salvataggio hanno le stesse 989 voci (982 mod + 7 DLC), con gli stessi nomi, hash, titoli e versioni. Il log ha `adding mod` 989 (gli stessi nomi), `Load mod:` 982 (solo le mod, senza i DLC), `Available mod` 1011 (DLC esclusi) e `Available dlc` 11.
- Le 29 mod presenti ma non aggiunte (1011 − 982) non sono né nel salvataggio né nel feed: 2 hanno `Error: Missing title in mod NOME` (le stesse 2 del 28/10), 27 non hanno nessun messaggio. Quattro DLC disponibili su 11 non sono aggiunti. Le 12 mod senza motivo del 28/10 sono ancora tra le 27, ma non sono più nel salvataggio.
- Il server scansiona tutte le mod della cartella, anche quelle non aggiunte: 22 mod hanno messaggi nell'intestazione (`Missing title`, `Duplicate l10n entry`, `No l10n file(s) found`), 16 sono aggiunte e 6 no.
- Un autore con `;` nel feed (`A; B`) compare nel `adding mod` con uno spazio al posto del `;` (1 caso): mod feed e log si abbinano per nome tecnico e hash, non per autore.

---

## 1. Accesso

### R-01 · Login
Come utente autorizzato (Davide, D-35) voglio entrare con username e password, così vedo il sito.
- QUANDO l'utente invia credenziali corrette, il sistema DEVE creare una sessione (cookie `HttpOnly`, `Secure`, `SameSite=Lax`, firmato) e mostrare la Home.
- SE le credenziali sono errate, ALLORA il sistema DEVE mostrare "Credenziali non valide", senza dire quale dei due campi è sbagliato.
- SE da uno stesso client arrivano troppi tentativi falliti, ALLORA il sistema DEVE rifiutare i tentativi successivi per un certo tempo. Soglia e tempo si decidono nel design.
- Fonte: env `AUTH_USER`, `AUTH_PASSWORD` (D-66).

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
| In avvio | F-FEED non riporta la partita e il log più recente è in scrittura (`logActive`) e non contiene ancora `Entered Gameplay` | F-FEED + F-LOG |
| Partita ferma | L'interfaccia web risponde, ma la partita non è attiva | F-FEED |
| Irraggiungibile | Il feed non risponde entro il timeout | F-FEED (+ F-PING) |

- QUANDO lo stato è "In attesa di giocatori", il sistema DEVE indicare che il tempo di gioco è in pausa ("Pause Game If Empty").
- QUANDO lo stato è "In avvio", il sistema DEVE mostrare l'avanzamento in base ai marcatori del log (`Started network game`, `Loading map`, `Entered Gameplay`) e il tempo trascorso dall'avvio.
- DA VERIFICARE:
  - la risposta del feed a partita ferma e durante l'avvio (manca il campione, V-1);
  - se la pagina dei log mostra sempre per primo il file più recente e se `logActive` indica davvero un file in scrittura (V-2);
  - quanto costa leggere il log a ogni aggiornamento: nel design lo si legge solo nello stato "senza partita".
- **T-28 chiuso senza farlo (D-105, 2026-12-03)**: il server non si spegne mai, va in attesa di giocatori. «In avvio» e «Partita ferma» restano come in D-54, non verificati su un campione.

### R-11 · Informazioni di contorno sullo stato
- Il sistema DEVE mostrare:
  - "acceso da", cioè l'ora dell'ultimo avvio (fonte F-LOG, dal nome del file più recente);
  - l'ultimo salvataggio (fonte F-LOG, ultima riga `Game saved successfully`);
  - il ping (R-13);
  - l'ora dell'ultimo controllo.
- SE un dato di contorno richiede la lettura del log, ALLORA il sistema DEVE mostrarlo solo dopo un'analisi del log (R-40) e segnarlo con l'ora in cui è stato letto.

### R-12 · Riepilogo della partita
- Il sistema DEVE mostrare, nel pannello «Mappa» della Home, l'immagine della mappa a tutta larghezza e, sotto il sottotitolo «Partita», il nome della partita, la mappa e la versione del gioco (D-67).
- Gli slot occupati sul totale stanno nell'indicatore «Giocatori» (§9.6 del design), non in un grafico del pannello.
- Fonti: F-FEED (`Server@name`, `Server@mapName`, `Server@version`, `Slots@numUsed`, `Slots@capacity`) e F-MAP, passando dal backend (P-04).
- SE l'immagine della mappa non è disponibile, ALLORA il sistema DEVE mostrare un segnaposto.
- Verificato sulla Preview il 2026-11-05 (V-8): l'immagine con `size=512&quality=60` pesa 20,2 KB. In produzione, il 2026-11-10, pesa uguale.

### R-13 · Ping
- Il sistema DEVE mostrare la latenza in ms tra il backend e il server, con la dicitura "dal server del sito".
- Fonte: F-PING. SE la porta non accetta connessioni TCP, ALLORA il sistema DEVE usare il tempo di risposta del feed e indicarlo.
- DA VERIFICARE: se la porta di gioco accetta connessioni TCP (V-7, P-11). Sulla Preview il 2026-11-05 il ping usa il tempo del feed (`method: 'feed'`); in produzione, il 2026-11-10, è uguale.

### R-14 · Riepilogo dell'ultimo log
- Il sistema DEVE mostrare, in un pannello «Ultimo log» della Home (D-69): l'ora dell'analisi con il nome e la dimensione del file, l'ultimo salvataggio, il numero di messaggi divisi per impatto (alto, medio, basso), le 3 mod con più problemi e i 3 problemi più frequenti (titolo, numero di messaggi, mod e spiegazione breve), con un link alla pagina Log. L'ora di avvio sta nell'indicatore dello Stato (R-11).
- Fonte: F-LOG, tramite l'analisi R-40.
- SE nessuna analisi è ancora stata fatta, ALLORA il sistema DEVE mostrare il pulsante "Analizza log".
- Il pannello arriva con la milestone M2 (T-23); in M1 la Home non lo mostra (D-67).

---

## 4. Utenti online

### R-20 · Elenco dei giocatori connessi
- Il sistema DEVE elencare i giocatori con `isUsed="true"` nella pagina Utenti online (non più nella Home, D-67), mostrando per ognuno tutti i dati del feed tranne la posizione (D-68): nome, un'etichetta "Admin" se `isAdmin="true"`, da quanto tempo è connesso e, se guida, il veicolo (nome, categoria e tipo), i livelli del veicolo e se l'aiuto automatico (AI) è attivo; se non guida, "Veicolo alla guida: nessuno".
- Il sistema DEVE mostrare anche gli slot occupati sul totale e quelli liberi.
- Fonte: F-FEED (`Slots/Player`; per il veicolo `Vehicles/Vehicle` con `controller` uguale al nome del giocatore, e di questo `name`, `category`, `type`, `fillTypes`, `fillLevels`, `isAIActive`).
- SE non c'è nessun giocatore, ALLORA il sistema DEVE mostrare "Nessun giocatore connesso".
- Il sistema NON DEVE mostrare le coordinate `x/y/z`, né del giocatore né del veicolo.
- `uptime` è in **minuti** dall'ultimo ingresso (verificato su VeryGames e su Bisect, V-3). Il 10/11/2026, con il feed preso verso le 18:55 (ora del log), per 3 giocatori su 4 coincide, entro 1 minuto, con l'orario dell'ultimo `NOME joined the game` del log; per il giocatore connesso da quasi 10 ore (593 min) il feed dà circa 8 minuti meno di quelli del log (causa non nota). Il sistema mostra la durata così com'è e non ne ricava l'ora di ingresso.

---

## 5. Mod

### R-30 · Mod presenti e attive
- Il sistema DEVE mostrare il numero di mod nel salvataggio, cioè le mod attive per la partita (fonte F-FEED `Mods/Mod`; F-SAVE ha le stesse voci, V-4; 1001 il 28/10, 989 il 10/11, DLC compresi). I numeri delle mod presenti sul server e di quelle aggiunte non si mostrano (D-100).
- Il sistema DEVE offrire una ricerca per nome o titolo e un filtro per stato: attive, non caricate, scartate.
- Per ogni mod il sistema DEVE mostrare: titolo, nome tecnico, autore e versione.
- Le mod `pdlc_*` sono DLC di GIANTS e si mostrano come tali.
- A partita ferma il feed è vuoto: l'Elenco si legge allora dalla pagina Mod di GIANTS (mod e DLC attivi) e ha lo stesso aspetto di quando la partita è accesa, senza note né pulsanti in più (D-124). Se la lettura non riesce, si mostra l'errore, non «nessuna mod». La mappa non c'è a partita ferma.
- La versione può contenere spazi (es. `1.0.0.0 [RC]`): il parser deve tenerne conto.
- Relazione su Bisect (V-4, 10/11/2026): mod attive = mod del salvataggio = mod del feed = `adding mod`; attive = presenti + DLC aggiunti − non aggiunte (1011 + 7 − 29 = 989). La formula di VeryGames sottraeva solo le scartate: qui le non aggiunte sono anche mod non selezionate (R-32).

### R-31 · Mod con errori
- Il sistema DEVE elencare le mod a cui sono attribuiti errori o avvisi, ordinate per impatto e poi per numero di messaggi.
- Il sistema DEVE mostrare anche le mod con soli avvisi a basso impatto (D-10).
- Per ogni mod il sistema DEVE mostrare il conteggio per impatto e un collegamento ai messaggi nel Log, già filtrati.
- Fonte: F-LOG, tramite l'analisi R-40.

### R-32 · Mod non caricate e scartate
- Il sistema DEVE elencare le mod presenti sul server che il server non ha aggiunto alla partita (righe `Available mod` senza la corrispondente `adding mod`), in due gruppi:
  - **scartate con motivo**: il log dice perché (per esempio `Error: Missing title in mod NOME`);
  - **non caricate senza motivo**: il log non dice nulla; di norma sono mod nella cartella ma non selezionate per la partita, quindi non sono nel salvataggio. Se la mod è nel salvataggio (F-FEED o F-SAVE) il sistema DEVE segnalarlo come anomalia, perché il salvataggio la richiede ma il server non la usa.
- Il sistema NON DEVE presentare le non caricate senza motivo come un problema: sono una condizione normale (27 su 29 il 10/11).
- Fonte: F-LOG (confronto tra `Available mod` e `adding mod`, più gli errori dell'intestazione) e, per il segnale, F-FEED o F-SAVE (stesse voci, V-4).
- Campione del 10/11 (stesso momento): 29 mod presenti ma non aggiunte; 2 con `Missing title in mod NOME` e 27 senza motivo, nessuna nel salvataggio né nel feed. Anche le 2 con `Missing title` non sono nel salvataggio: il campione non dice se il server le avrebbe scartate o se non erano selezionate.
- Nell'intestazione del 10/11 l'unico messaggio di scarto è `Missing title`; gli altri (`Duplicate l10n entry`, `No l10n file(s) found`) riguardano anche mod aggiunte.
- DA VERIFICARE (V-5): altri messaggi di scarto in altri log; se cambiare le mod dall'interfaccia senza riavviare fa divergere salvataggio e `adding mod`.

### R-33 · Possibili conflitti
- Il sistema DEVE mostrare gli indizi di conflitto, ognuno con il tipo e un grado di affidabilità (D-09):

| Indizio | Fonte | Affidabilità iniziale |
|---|---|---|
| Stessa mod presente più volte (stesso titolo, autore o hash) | F-LOG: hash da `Available mod`, titolo e autore da `adding mod` (D-84) | alta con hash uguale, media con titolo e autore uguali |
| Mod con prefisso `FS22_` | nome della mod | media |
| Errore di una mod avvenuto nel codice di un'altra | `LUA call stack` | media |
| Mod richiesta dal salvataggio ma assente sul server | F-SAVE `required="true"` contro F-LOG `Available mod` | alta |
| Mod nel salvataggio ma non aggiunta dal server, senza motivo nel log | F-SAVE o F-FEED contro F-LOG `adding mod` | bassa (12 casi il 28/10, con campioni di momenti diversi; 0 il 10/11, stesso momento; vedi R-32) |
| Stessa specializzazione registrata più volte (`Specialization 'X' already exists`) | F-LOG | bassa |

- Il sistema DEVE presentare gli indizi come "possibili conflitti", mai come certezze (P-09).
- Le ultime due righe della tabella sono indizi nuovi, emersi dai campioni: vanno confermati nel design.

---

## 6. Log

### R-40 · Analisi del log su richiesta
- QUANDO l'utente preme "Analizza log", il sistema DEVE entrare nell'interfaccia GIANTS con l'account admin, leggere il log Game più recente (F-LOG), analizzarlo e mostrare il risultato.
- Per leggere il log il sistema DEVE usare solo richieste di lettura da una lista chiusa (P-12, design §6.4); le scritture sono solo quelle di R-44, R-45 e R-46 (design §6.5).
- SE l'ultimo clic risale a meno di 60 s prima, ALLORA il sistema DEVE disabilitare il pulsante e mostrare i secondi mancanti (D-07).
- Mentre l'analisi è in corso, il sistema DEVE mostrare un indicatore di avanzamento.
- SE l'interfaccia GIANTS non risponde, il login è rifiutato o l'analisi supera il tempo massimo, ALLORA il sistema DEVE mostrare un errore in italiano (senza credenziali né indirizzo) e lasciare visibile l'analisi precedente, se c'è.
- Il sistema DEVE mostrare il nome del file analizzato, la sua dimensione e l'ora dell'analisi.
- DA VERIFICARE:
  - come funziona il login dell'interfaccia GIANTS e se un accesso dal sito disconnette Davide dal pannello (V-11);
  - se l'interfaccia è raggiungibile dai server Vercel di `fra1` (V-6);
  - se la pagina dei log mostra sempre il file più recente (V-2);
  - quanto dura la lettura di un log più grande: i campioni pesano meno di 1 MB, su VeryGames il rumore portava il file a oltre 10 MB.

### R-41 · Messaggi spiegati in italiano
- Il sistema DEVE riconoscere i livelli `Error`, `Warning`, `Warning (percorso)`, `Warning (performance)`, `Info`, le forme `file.lua:N: Warning:` e i tag delle mod come `[NOME_MOD]`.
- Il sistema DEVE associare ogni messaggio a una regola (titolo, spiegazione, cosa fare, impatto) e raggruppare i messaggi uguali con un conteggio.
- SE un messaggio non corrisponde a nessuna regola, ALLORA il sistema DEVE metterlo nel gruppo "Non classificati", così si vede quali regole aggiungere.
- Il sistema DEVE unire al messaggio le righe `LUA call stack` che lo seguono e le righe senza timestamp che lo continuano.
- Il sistema DEVE riconoscere le righe di rumore ripetitivo (es. `Current located pallets`), escluderle dai conteggi e mostrarne solo il totale con la probabile origine.
- Il sistema DEVE riconoscere le righe di evento senza livello (`NOME joined the game`, `NOME left the game`, `NOME lost connection to the game`, `Game saved successfully`) e non contarle tra i messaggi da spiegare: servono solo alle informazioni di sessione (R-11, R-14).
- Il sistema DEVE leggere il log con fine riga sia LF sia CRLF.
- Il sistema DEVE mostrare gli orari del log nel fuso del browser: i timestamp del log sono in UTC (V-13) e il backend li converte con `SERVER_TIMEZONE` (D-71).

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

## 6b. Comandi del server

### R-44 · Controllo della partita [D-108, D-111, D-112, D-114, D-115, D-117, D-118]
- Il sistema DEVE offrire nella schermata «Stato del server» (i dettagli che si aprono dalla scheda Stato della Home) i pulsanti **Avvia**, **Ferma** e **Riavvia**, mostrati secondo lo stato [D-114]. «sì» = il pulsante c'è; «no» = non si mostra, e al suo posto un testo dice perché non ci sono comandi:

| Stato | Avvia | Ferma | Riavvia |
|---|---|---|---|
| Partita ferma | sì | no | no |
| In attesa di giocatori, In gioco | no | sì | sì |
| In avvio, Irraggiungibile | no | no | no |

- Ogni azione DEVE aprire un dialogo di conferma con i giocatori online e l'ora dell'ultimo salvataggio; per Ferma e Riavvia DEVE dire che i giocatori verranno disconnessi. Il dialogo di Avvia DEVE mostrare anche le impostazioni lette in quel momento dalla pagina GIANTS e restare con Avvia spento finché non sono lette [D-115].
- Il server DEVE rileggere lo stato prima di agire e rifiutare un'azione incoerente (per esempio Avvia con la partita già in avvio) e una seconda azione entro 60 s dalla precedente.
- **Avvia** DEVE inviare le impostazioni correnti lette dalla pagina in quel momento, invariate, compresi nome della partita e password che il form già contiene [D-116]; questi valori NON DEVONO uscire dal server (né nelle risposte né nei log). SE mancano i campi attesi, o ce n'è uno sconosciuto o di forma diversa, ALLORA il sistema NON DEVE inviare Start e DEVE mostrare un errore [D-115].
- Il sito NON DEVE dire «comando inviato» solo perché GIANTS ha risposto: GIANTS risponde `303` a ogni `POST`, eseguito o no. Dopo Ferma e Avvia DEVE rileggere la pagina GIANTS e rispondere con successo solo se mostra lo stato voluto; altrimenti DEVE dire che GIANTS ha risposto ma la partita non è cambiata e cosa fare: aspettare un minuto, riprovare una volta e, se non basta, usare il pannello di GIANTS [D-117].
- Dopo un comando riuscito i pulsanti DEVONO restare spenti finché lo stato mostrato cambia, al massimo 3 minuti: il dato può essere ancora quello di prima e senza questa attesa lo stesso comando si potrebbe dare due volte [D-114]. Con un dato vecchio (ultimo aggiornamento fallito) i pulsanti DEVONO essere spenti.
- Dopo Avvia il sistema DEVE mostrare «Avvio richiesto» con il tempo trascorso finché lo stato non cambia [D-115]. Dopo l'azione il sistema DEVE mostrare lo stato reale (In avvio con l'avanzamento, R-10). SE un passo fallisce, ALLORA nessun tentativo automatico: per esempio Ferma riuscito e Avvia fallito lasciano «Partita ferma» con il pulsante Avvia e l'errore in italiano, senza credenziali né indirizzo.
- I comandi DEVONO funzionare solo in Production; in Preview e in locale i pulsanti sono disattivati e il server rifiuta la richiesta.
- Verificato con la prova reale dell'11/12 (V-14, V-18): Ferma e Avvia dal sito funzionano; Riavvia usa lo stesso invio ma non è stato provato dal vivo.

### R-45 · Gestione delle mod [D-109, D-111, D-119, D-120, D-121]
- Il sistema DEVE permettere, dalla pagina Mod: **Attiva** e **Disattiva** (al massimo 5 mod per volta), **Elimina** e **Installa da ModHub** (per id, per link o scegliendo dal catalogo letto dalla pagina GIANTS, con filtro per nome sulla pagina aperta: il catalogo non ha ricerca, D-120).
- Le quattro azioni DEVONO richiedere la partita ferma; negli altri stati il sistema le disabilita e ne spiega il motivo.
- Il dialogo DEVE elencare in evidenza le mod usate dal salvataggio (R-32); l'utente può procedere. SE GIANTS rifiuta l'eliminazione perché mod attive dipendono da quella, ALLORA il sistema DEVE mostrare il motivo.
- Dopo ogni operazione il sistema DEVE rileggere l'elenco e mostrare l'esito reale, poi suggerire l'avvio e, a partita avviata, l'analisi del log per i conflitti (R-40).
- Come per R-44, il sito NON DEVE fidarsi dello stato HTTP di GIANTS (`303` a ogni `POST`): DEVE rileggere la pagina Mod e rispondere con successo solo se mostra il risultato voluto; altrimenti DEVE dire che la modifica può non essere stata eseguita e di aggiornare l'elenco prima di riprovare [D-117, D-119].
- **Gestisci** [D-119]: nell'Elenco della pagina Mod il pulsante «Gestisci» mostra l'elenco letto da GIANTS (attive e non attive, con titolo, nome tecnico, autore, versione, peso) con ricerca e filtro per stato, e per ogni mod: una casella (al massimo 5 scelte per Attiva e Disattiva) e il cestino per Elimina (una mod per volta). Una mod attiva che altre mod attive richiedono DEVE mostrare il lucchetto e a chi serve, e non si può né disattivare né eliminare. Le mod del salvataggio DEVONO essere segnate; se il salvataggio non si legge, il sito DEVE dirlo (P-09).
- Il pulsante «Gestisci» DEVE esserci solo in Production e a partita ferma con dato fresco; con la partita non ferma o con dato vecchio DEVE esserci il motivo scritto; fuori da Production non compare nulla. Dopo un'azione i pulsanti DEVONO restare spenti 60 secondi, con il tempo che manca [D-109, D-119].
- Il dialogo di conferma DEVE dire che la partita è ferma, elencare le mod dell'azione e, per Disattiva ed Elimina, avvisare che i veicoli e gli oggetti che usano le mod del salvataggio spariscono dalla partita; per Elimina DEVE dire che il file non si recupera. Resta aperto fino all'esito [D-119].
- **Installa da ModHub** [D-120, D-121]: il sito DEVE accettare il numero della mod o un link `farming-simulator.com/mod.php?mod_id=…&title=fs2025` e rifiutare con un testo chiaro un altro sito o un'altra edizione (`title` diverso da `fs2025`). Il catalogo si sfoglia per categoria e per pagine da 250 mod; il filtro per nome vale solo per la pagina aperta e il sito DEVE dirlo. Le mod già sul server DEVONO dirlo e non avere «Installa»; le «Deps» del catalogo DEVONO comparire nel dialogo di conferma. Una mod alla volta. Come per le altre azioni, il sito NON DEVE dire «installata» finché la mod non compare nell'elenco riletto da GIANTS.
- **Vista «ModHub» e attesa** [D-121, D-122]: in «Gestisci» il pulsante «Installa da ModHub» (flottante in basso a destra sul telefono, nell'intestazione accanto a «Fine» da 900 px) apre il catalogo, con la freccia «Indietro» per tornare all'elenco; il catalogo ha categoria, pagine, filtro sulla pagina aperta, «Installa» su ogni riga e «Da link» per numero o link. Dopo «Installa» un solo dialogo resta aperto fino all'esito: se la mod non compare subito il sito DEVE rileggere l'elenco ogni 10 s per al massimo 3 minuti e poi, se non è comparsa, dire «Non è ancora arrivata» (non è un errore) e lasciare aggiornare l'elenco. «Smetti di aspettare» DEVE chiudere il dialogo dicendo che GIANTS può finire dopo. Installa DEVE restare spento a partita non ferma, con dato vecchio o durante l'attesa di 60 s.
- DA VERIFICARE: V-16, V-20.

### R-46 · Caricamento di zip sotto 1 GB [D-110]
- Il sistema DEVE permettere di caricare uno o più `.zip` fino a 1 GB ciascuno; oltre il limite DEVE dire di caricare il file da GIANTS.
- Il file passa da un Blob privato e DEVE essere cancellato a fine inoltro, anche in caso di errore. Il sistema DEVE rifiutare un file con lo stesso nome di una mod presente e mostrare avanzamento ed esito.
- Le mod caricate risultano inattive finché l'utente non le attiva.
- DA VERIFICARE: V-17.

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
- scraping del pannello di BisectHosting (P-03);
- cancellare i log o modificare le impostazioni della partita (P-12); le sole scritture ammesse sono quelle di R-44, R-45 e R-46 (D-108…D-110);
- accendere o spegnere la macchina Bisect con l'API del pannello (D-113, rinviato);
- accesso FTP o SFTP ai file del server (D-37).

---

## 8. Riepilogo DA VERIFICARE

| # | Cosa | Come | Requisiti |
|---|---|---|---|
| V-1 | Risposta del feed a partita ferma e durante l'avvio | campione `feed-fermo.xml` (un avvio o uno stop dal pannello, con permesso di Andrea). **Non si cerca più, 2026-12-03 (D-105). Verificato a partita ferma, 2026-12-11 (D-116): `<Server>` senza attributi, otto slot `isUsed="false"`, nessuna mod → `FERMA`.** Resta ignota la forma durante l'avvio | R-10 |
| V-2 | La pagina `logs.html` mostra per primo il log Game più recente e `logActive` indica un file in scrittura | prima lettura reale da Preview (T-16). **Pagina salvata, 2026-11-10: `logFile` è il primo di `logFiles['3']` (dal più recente) e `logActive = 1` con la sessione in corso**; resta da vedere `logActive` con il log chiuso | R-10, R-11, R-40 |
| V-3 | `uptime` del feed in minuti (verificato su VeryGames) | confronto tra feed e log dello stesso momento (V-12). **Verificato anche su Bisect, 2026-11-10**: 3 giocatori su 4 entro 1 minuto dall'ultimo `joined the game`; il quarto, connesso da quasi 10 ore, ha circa 8 minuti in meno (causa non nota) | R-20 |
| V-4 | Relazione tra mod nel salvataggio, aggiunte e caricate (VeryGames "1000 + 9 − 2 = 1007"; Bisect 28/10: 995 presenti, 990 aggiunte, 1001 nel salvataggio) | campioni dello stesso momento (V-12). **Chiusa, 2026-11-10**: salvataggio = feed = `adding mod` = 989 (982 mod + 7 DLC); `Available mod` 1011 − 29 non aggiunte = 982; `Load mod:` 982. Il 1001 contro 990 del 28/10 veniva probabilmente da campioni di momenti diversi (non dimostrabile) | R-30 |
| V-5 | Perché il server non aggiunge 12 mod del salvataggio senza messaggi; altri messaggi di scarto oltre a `Missing title` | altri log, domanda a Davide. **In parte chiusa, 2026-11-10**: con campioni dello stesso momento nessuna mod del salvataggio manca fra le aggiunte; le 27 senza messaggi sono nella cartella ma non nel salvataggio. L'unico messaggio di scarto è `Missing title` (2 mod, le stesse del 28/10). **Resta**: altri messaggi in altri log; cambiare le mod senza riavviare | R-32 |
| V-6 | L'interfaccia GIANTS (HTTP, porta non standard) è raggiungibile dai server Vercel `fra1` | primo deploy (T-15). **Preview, 2026-11-05: il feed risponde da `fra1`** (stato «In attesa di giocatori»); **produzione, 2026-11-10: la Home mostra lo stato reale, non «Irraggiungibile», e la funzione gira in `fra1`** (header `x-vercel-id` = `fra1::fra1`; l'Overview del deploy può mostrare `iad1`, che non conta) | R-40 |
| V-7 | La porta di gioco accetta connessioni TCP | primo deploy (T-15). **Preview, 2026-11-05: il ping mostra «feed»**, cioè vale il fallback di R-13; `GAME_PORT` va controllata come porta pubblica di gioco su Bisect; **produzione, 2026-11-10: «feed» anche qui** | R-13 |
| V-8 | Peso dell'immagine della mappa | primo deploy. **Preview, 2026-11-05: 20,2 KB** con `size=512&quality=60`; **produzione, 2026-11-10: 20,2 KB** | R-12 |
| V-9 | Chart.js funziona con la CSP `default-src 'self'` (D-33) | Preview con CSP attiva. **In locale, 2026-11-16 (D-87)**: con la CSP completa di `vercel.json` (§6.3) e la build di produzione, ciambella, barre e tooltip si disegnano e il browser non registra nessuna violazione, in tema scuro e chiaro. **Preview di Vercel, 2026-11-17, provata da Andrea sul branch `dev`: chiusa.** La CSP è attiva (in Console c'è solo il blocco di `https://vercel.live/_next-live/feedback/feedback.js` per `script-src 'self'`, cioè la barra di feedback di Vercel, che esiste solo sulle Preview) e ciambella e barre si vedono; nessun'altra violazione. Gli header delle API non sono stati guardati: sono quelli di `server/http.ts`, provati dai test | R-14 |
| V-10 | Richiesta esatta per il salvataggio (`dedicated-server-savegame.xml`): parametri, codice del feed o sessione admin | prova reale con permesso di Andrea, oppure dal pannello. **Verificato, 2026-11-13, da Andrea**: `GET /feed/dedicated-server-savegame.html?code=…&file=careerSavegame`, con il solo codice del feed (nel codice dal task T-26, D-84), risponde con il `careerSavegame` e le sue voci `<mod>` dal browser di Andrea, e anche dalle funzioni di Vercel: una analisi dalla Preview del branch `dev` ha dato `savegameRead: true`. Il browser non ha mostrato il BOM, che il parser tollera | R-33 |
| V-11 | Login dell'interfaccia GIANTS: metodo (GET con parametri nell'indirizzo, o POST), cookie o legame con l'IP, durata della sessione, se un accesso dal sito disconnette Davide | prova reale con permesso di Andrea (T-16) | R-40 |
| V-12 | Campioni dello stesso momento: feed, salvataggio e log presi a distanza di pochi minuti, con giocatori connessi | Andrea li scarica insieme. **Chiusa, 2026-11-10** (T-35): feed verso le 18:55, salvataggi dopo gli autosave delle 18:40 e delle 19:01, log tra le 18:50 e le 19:05 (ora del log), 4 giocatori connessi | R-20, R-30, R-32 |
| V-13 | Fuso orario dei timestamp del log (R-41 scriveva CET/CEST) | Andrea ha scaricato i campioni del 10/11 fra le 19:57 e le 20:03 ora italiana (18:57–19:03 UTC); il log arriva alle 19:01 (ultimo `Game saved successfully`). **Verificato, 2026-11-10: timestamp e ora nel nome del file sono in UTC** (scarto entro pochi minuti). `SERVER_TIMEZONE` va impostata a `UTC`; come mostrare gli orari: D-71 | R-11, R-41 |
| V-14 | Avvia dalla pagina vera: campi presenti nel form di configurazione (nome della partita, password) e risposta dopo Start | **Chiusa, 2026-12-11**: campi verificati con la pagina a partita ferma (D-116: il form ha anche `game_name`, `admin_password` e `game_password`, già valorizzati, e il sito li rimanda com'erano); prova reale di Avvia dal sito (Andrea, 11/12, dopo D-118): funziona | R-44 |
| V-15 | L'id numerico del catalogo ModHub coincide con `mod_id` dei link di farming-simulator.com | **Chiusa, 2026-12-05**: Andrea ha confrontato una mod del catalogo con il suo link e coincidono | R-45 |
| V-16 | Installare da ModHub è una POST `startmoddownload=<id>` e come si vede l'esito (la mod compare tra le inattive): quanto impiega GIANTS a scaricare una mod piccola e una grande, se risponde al `POST` prima o dopo il download, se la pagina mostra un download in corso, cosa succede con un id inesistente, con una mod già presente (aggiornamento o niente) e con una mod che ha «Deps» | prova autorizzata con una mod piccola (T-52, partita ferma, Production, ok di Andrea e di Davide). Il log del sito scrive per ogni installazione lo stato e il percorso del rimando di GIANTS e quanti file nuovi si vedono a ogni lettura (solo numeri, D-117) | R-45 |
| V-20 | Il catalogo si sfoglia con `category` e `page` nell'indirizzo, come fa lo script della pagina GIANTS; a partita ferma il catalogo c'è (con la partita accesa può mancare: il 16/12 il catalogo ha dato un errore di formato; il motivo letto alle 14:45 è «No new mods are available at the moment» scritto da GIANTS al posto della lista, D-123 e D-125: si prova la lettura identica a quella del browser e ripetuta fino a tre volte, D-126: se resta vuota, il difetto non è nelle richieste del sito); quanto pesa e impiega una pagina, e se `page` e `category` fuori misura danno un errore leggibile | prova autorizzata dal sito (T-52); letture di sola lettura, una per pagina aperta | R-45 |
| V-18 | Cosa fa sì che GIANTS ignori il `POST` del sito (303 senza effetto) mentre esegue quello di Chrome | **Chiusa, 2026-12-11 (D-117, D-118)**: gli header di Chrome con `fetch` (D-117) non bastavano; con `node:http` e i nomi degli header scritti come Chrome (D-118) Ferma e Avvia dal sito funzionano (prova reale di Andrea, 11/12). Non si è isolato quale header conti: si tiene tutto l'insieme di Chrome; l'ipotesi è `content-length` minuscolo in `fetch`. Riavvia usa lo stesso invio ma non è stato provato dal vivo | R-44 |
| V-17 | Inoltro di uno zip a GIANTS in streaming entro i 300 s di una funzione Hobby, velocità verso GIANTS e quote Blob reali | prova con uno zip da 50-100 MB, poi uno più grande (T-53) | R-46 |
| V-19 | Quanto impiega la pagina Mod di GIANTS (4,9 MB) a rispondere dal sito, se i timeout di 25 s (pagina) e 15 s (comando) bastano, e se `api/mods.ts` e `api/mods/[action].ts` convivono sulla Preview (`GET /api/mods/installed` risponde con la sessione) | **Chiusa, 2026-12-14** (prova reale di Andrea, partita ferma, deploy di `dev` promosso a Production): Gestisci legge l'elenco e Disattiva, Attiva ed Elimina funzionano, quindi la nuova funzione convive con `api/mods.ts` e i timeout di D-119 sono bastati. I secondi della pagina da 5 MB e delle azioni non sono stati misurati: si riapre se compaiono errori di tempo | R-45 |
