# 00 — Principi

Vincoli non negoziabili di FS25 Monitor. Un requisito, un design o un task che ne viola uno va rifiutato o rimesso in discussione esplicitamente, con una nuova voce in `decisioni.md`.

## P-01 · Costo zero o quasi
- Il progetto gira su Vercel Hobby, dominio `*.vercel.app` (D-01, D-13).
- Nessun servizio a pagamento nella v1. Ogni dipendenza esterna nuova (storage, API) richiede una decisione registrata.
- Vercel Hobby è riservato a un uso personale e non commerciale: il sito resta tale.

## P-02 · Nessun processo sempre acceso
- Solo frontend statico e funzioni serverless invocate su richiesta.
- Niente cron per raccogliere dati, niente worker, niente WebSocket permanenti.
- Il refresh automatico avviene solo mentre una pagina è aperta, non più spesso di 60 s (D-07).

## P-03 · Fonti di dati ammesse
- Solo: feed HTTP dell'interfaccia web GIANTS (con il suo codice), pagina dei log della stessa interfaccia con il login admin (D-36), connessione TCP alla porta di gioco per il ping.
- Nessun FTP o SFTP (D-37).
- Nessuno scraping del pannello di BisectHosting né di altre pagine web. L'unica pagina letta come HTML è quella dei log dell'interfaccia GIANTS (D-36).
- Scrittura: solo le richieste di P-12 (D-108). L'API del pannello Bisect non è una fonte ammessa (D-113).
- Nessun contatto con server, feed o interfaccia GIANTS durante lo sviluppo senza permesso esplicito di Andrea: le prove dei comandi si fanno a partita ferma, senza giocatori, con l'ok di Andrea e di Davide.

## P-04 · Segreti solo lato server
- `FEED_TOKEN`, `GIANTS_WEB_USER`, `GIANTS_WEB_PASSWORD`, `AUTH_USER`, `AUTH_PASSWORD`, il segreto di firma della sessione e la configurazione del server (indirizzo e porte comprese) stanno solo in variabili d'ambiente: `.env` in locale (escluso da git) ed Environment Variables su Vercel.
- Mai nel codice, nelle spec, nei log, nelle risposte delle API o nei messaggi di errore. Unica eccezione: `AUTH_USER` nel campo `user` di `GET /api/session`, dato solo a chi ha una sessione valida (D-88). `tests/no-secrets.test.ts` controlla tutte le risposte e i log.
- Il browser non chiama mai il feed né l'interfaccia GIANTS, nemmeno per l'immagine della mappa: tutto passa dalle funzioni in `/api`.
- Un file `.env.example` elenca i nomi delle variabili senza valori.

## P-12 · Scrittura controllata sul server di gioco
- Il sito può inviare all'interfaccia GIANTS solo le richieste di una lista chiusa (§6.5 del design), costruite da modelli fissi nel modulo `server/sources/giants-control.ts`. Non esiste una funzione generica "invia richiesta" (D-108, D-109).
- Ogni azione richiede sessione valida, metodo POST, controllo di `Origin` e la conferma dell'utente; i comandi funzionano solo in Production (D-112).
- Il sito non modifica le impostazioni della partita (`save_settings`) e non cancella i log (`delete_log`): il testo `delete_log` non compare mai nel codice di produzione. Un test lo verifica.
- La lettura (login e pagina dei log, §6.4) resta separata in `server/sources/giants-web.ts`.

## P-05 · Accesso riservato
- Tutto il sito e tutte le API, tranne login e logout, richiedono una sessione valida (D-02, D-03).
- Un solo utente; password solo in una variabile d'ambiente (`AUTH_PASSWORD`, D-66), confrontata a tempo costante; sessione in un cookie `HttpOnly`, `Secure`, `SameSite`, firmato.
- I nomi dei giocatori non escono mai dalle API senza autenticazione.

## P-06 · Dati personali nei campioni
- I campioni reali stanno in `samples/`, escluso da git.
- In git entrano solo copie anonimizzate in `tests/fixtures/` (D-15).

## P-07 · TypeScript strict
- `strict: true` su frontend e backend; niente `any` impliciti.
- Typecheck e test (Vitest, D-14) devono passare prima di chiudere ogni task.

## P-08 · Interfaccia
- Tutta in italiano.
- Usabile da telefono: layout responsive, nessuno scroll orizzontale.
- Tema chiaro e scuro automatico (D-11).

## P-09 · Onestà dei dati
- Ciò che è dedotto, come un'attribuzione debole o un indizio di conflitto, è mostrato come "probabile", con il suo grado di affidabilità.
- Ogni schermata mostra l'ora dell'ultimo dato e distingue un dato vecchio da un errore.
- Non si inventano formati: ogni comportamento non verificato su un campione resta `DA VERIFICARE` nelle spec.

## P-10 · Flusso di lavoro
- Spec → design → task → codice, ogni fase approvata da Andrea.
- `main` = produzione, `dev` = Preview; su `main` si arriva solo con una PR (D-06).
- Se una spec si rivela sbagliata durante l'implementazione, si corregge prima la spec e poi il codice.

## P-11 · Verifiche obbligatorie al primo deploy
- L'interfaccia web GIANTS, che ascolta su una porta non standard in HTTP, accetta connessioni dai server Vercel della regione `fra1` (V-6).
- Il login admin funziona dal sito e non disconnette Davide dal pannello (V-11).
- La porta di gioco accetta connessioni TCP (altrimenti il ping usa il tempo di risposta del feed) (V-7).

## Fuori ambito
Da non proporre: CPU, RAM e disco del server; storico di ingressi e uscite; ping dei singoli giocatori; notifiche; analisi del contenuto degli zip delle mod; dati economici della partita (soldi, ora di gioco, veicoli); multi-server (D-12); cache condivisa nella v1 (D-08).
