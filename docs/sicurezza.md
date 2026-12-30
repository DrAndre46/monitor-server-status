# Sicurezza

Questo documento descrive **come il progetto si difende e quali limiti conosce**. Descrive le misure presenti nel codice e verificate dai test; non è un audit indipendente e non garantisce l'assenza di difetti.

## 1. Il modello in due righe

FS25 Monitor è un sito **riservato a un solo utente**, pensato per una sola persona che gestisce un solo server di gioco. Chi non conosce il nome utente e la password del sito non vede nessun dato; chi non ha le credenziali del pannello GIANTS non può farlo nemmeno chiamando le API a mano, perché quelle credenziali esistono **solo nelle variabili d'ambiente di Vercel** e non arrivano mai al browser.

Cosa c'è da proteggere, in ordine di importanza:

1. **Il pannello di amministrazione del server di gioco.** L'account admin GIANTS può fermare la partita, cancellare log e mod. Il sito lo usa dalle funzioni serverless.
2. **Le credenziali** (sito, pannello GIANTS, codice del feed, segreto di sessione, token del Blob).
3. **I dati dei giocatori** (nomi, veicoli), che non escono mai senza una sessione valida.

## 2. Accesso al sito

| Misura | Come |
|---|---|
| Un solo utente | Nome utente e password stanno in `AUTH_USER` e `AUTH_PASSWORD` (almeno 8 caratteri). Nessun database di utenti, nessuna registrazione. |
| Confronto delle credenziali | Si confrontano sempre **tutti e due** i campi, sui digest SHA-256, con `crypto.timingSafeEqual`: i tempi di risposta non dicono quale dei due è sbagliato. La risposta è la stessa («Credenziali non valide»). |
| Sessione | Cookie `fs25_session` con valore `payload.firma`: la firma è HMAC-SHA256 con `SESSION_SECRET` (almeno 32 caratteri, altrimenti il server rifiuta di funzionare). Attributi `HttpOnly; Secure; SameSite=Lax; Path=/`, durata 30 giorni. |
| Verifica | Ogni API protetta controlla la firma e la scadenza **prima di fare qualsiasi altra cosa**, e in particolare prima di contattare il server di gioco. Mancante, alterato o scaduto danno la stessa risposta `401`. |
| Uscita | Il logout cancella il cookie. Non esiste revoca lato server: per invalidare tutte le sessioni si cambia `SESSION_SECRET`. |
| Freno ai tentativi | Dopo 5 login falliti in 15 minuti da uno stesso indirizzo il server risponde `429`; ogni errore ritarda la risposta di 1 s. Il tentativo si conta prima di leggere il corpo, così richieste in parallelo non aggirano il limite. |
| Cosa è pubblico | Solo i **file statici** del frontend (HTML, JavaScript, CSS, icone, manifest): non contengono segreti né dati. Tutti i dati passano da `/api/*`, che richiede la sessione tranne `login` e `logout`. |

## 3. Segreti

- Esistono solo come **variabili d'ambiente** (`.env` in locale, escluso da git; Environment Variables su Vercel). Elenco in [configurazione.md](configurazione.md). `.env.example` contiene i soli nomi.
- `loadConfig()` convalida tutte le variabili a ogni invocazione; un errore nomina la variabile, **mai il suo valore**.
- `redact()` (`server/http.ts`) ripulisce ogni errore e ogni riga di log prima che esca: toglie i valori noti della configurazione (anche codificati in un indirizzo), gli indirizzi `http(s)://`, gli IPv4, le coppie `chiave=valore` con chiavi sensibili e gli header di accesso. Le risposte d'errore usano testi fissi in italiano; il dettaglio tecnico va solo nei log di Vercel, già ripulito.
- Il test `tests/no-secrets.test.ts` serializza **ogni risposta di ogni API** (stato, header, cookie, corpo) e tutto ciò che viene scritto in console, in scenari in cui il server di gioco risponde in modo «cattivo» (errori e pagine che riportano indirizzo, codice, utente e password), e verifica che nessun valore segreto compaia.
- I campioni reali del server (log, feed, salvataggi) contengono nomi di giocatori e non sono nel repository: in git ci sono solo copie anonimizzate in `tests/fixtures/`.

## 4. Il server di gioco non è mai raggiungibile dal browser

Il browser parla solo con `/api`. L'indirizzo del server, il codice del feed e le credenziali admin non compaiono in nessuna risposta, nemmeno per l'immagine della mappa (che passa da un proxy: `/api/map`). Le coordinate dei giocatori e dei veicoli non entrano nemmeno nel contratto delle API.

### Liste chiuse di richieste

Il sito non ha una funzione «manda una richiesta a GIANTS». Ogni richiesta è costruita da un **modello fisso**, in due soli moduli:

| Modulo | Cosa può fare |
|---|---|
| `server/sources/giants-web.ts` | **Solo lettura**: login, pagina dei log, pagina iniziale, pagina Mod |
| `server/sources/giants-control.ts` | **Scrittura**: ferma, riavvia, avvia, attiva/disattiva/elimina una mod, carica uno zip |

Qualunque altro metodo, percorso o campo fa lanciare un errore **prima** di aprire la connessione. In particolare il sito non può cancellare i log né salvare le impostazioni della partita: il testo `delete_log` non compare mai nel codice di produzione e un test lo controlla. I nomi dei file delle mod si validano con un modello stretto (niente `/`, niente `..`) prima di costruire il corpo di una richiesta. Test: `tests/giants-readonly.test.ts`, `tests/giants-control.test.ts`.

Il client verso GIANTS non segue reindirizzamenti verso un altro host, ha un timeout per ogni richiesta e un limite alla dimensione delle risposte.

## 5. I comandi che scrivono

Ferma, Riavvia, Avvia e le azioni sulle mod passano tutti da `server/guards.ts`, che applica in quest'ordine:

1. solo `POST`, sessione valida e header `Origin` con lo **stesso host del sito** (difesa contro richieste da altri siti);
2. solo in **Production**: Preview e ambiente locale rifiutano ogni comando (`COMMANDS_DISABLED`), così una prova non può fermare il server vero;
3. **stato riletto** subito prima di agire, e azione incoerente rifiutata (per esempio Avvia con la partita già avviata; le mod si cambiano solo a partita ferma);
4. **una sola azione al minuto**, con un cookie firmato diverso per comandi del server, mod e analisi del log;
5. nessun tentativo automatico dopo un errore, e successo dichiarato solo se la pagina GIANTS mostra davvero il risultato.

Nell'interfaccia ogni azione chiede una conferma esplicita; per Ferma e Riavvia il dialogo mostra i giocatori online e avvisa che verranno disconnessi.

## 6. Altre misure

- **Header** su tutte le pagine statiche (da `vercel.json`): `Content-Security-Policy` (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, nessun `unsafe-eval`; `style-src` ammette `'unsafe-inline'` perché Angular inietta gli stili dei componenti; `connect-src` ammette `'self'` e `https://vercel.com` per il caricamento degli zip), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`. Le API hanno la propria CSP restrittiva. Un test (`tests/vercel-headers.test.ts`) controlla `vercel.json`.
- **Zip dal sito**: il token del Blob vale due ore per **un solo percorso**, ammette solo `application/zip`, vieta la sovrascrittura, e il file scade comunque dopo un giorno; la funzione controlla che il file cominci come uno zip (`PK`) e lo cancella a fine inoltro, anche in caso di errore.
- **Dipendenze**: le librerie di produzione sono poche (Angular, RxJS, Chart.js, `@vercel/blob`); il lettore XML è scritto a mano.
- **Ordine dei controlli**: sessione → protezioni → solo dopo si contatta il server di gioco. Una richiesta non autenticata non genera traffico verso il server.

## 7. Rischi accettati e limiti noti

Sono scelte consapevoli, prese per un sito personale a costo zero. Cambiano se il progetto cambia scopo (vedi la nota finale).

| Limite | Perché esiste | Effetto |
|---|---|---|
| **L'interfaccia GIANTS parla HTTP, non HTTPS** | È così che il server di gioco la espone, su una porta non standard | Le credenziali admin viaggiano in chiaro dal sito al server. Il login del pannello usa `GET` con i parametri nell'indirizzo, quindi restano anche nel log del webserver GIANTS. Se il fornitore dell'hosting offrisse HTTPS o un utente con meno poteri, si potrebbe passare a quello senza cambiare il resto. |
| **L'account admin GIANTS ha ampi poteri** | È l'unico che dà accesso a log e comandi | Il danno possibile con le credenziali è limitato dalla lista chiusa di richieste del sito, non dall'account in sé. |
| **Limite dei login in memoria** | Nessuno storage condiviso (decisione D-08) | I contatori vivono nella singola istanza della funzione: Vercel può riusarla o buttarla, quindi il limite è un freno, non una garanzia. Conta la lunghezza della password (minimo 8). |
| **Cooldown per browser** | Stessa ragione | Si basa su un cookie firmato: chi cancella i cookie lo aggira. È un freno agli errori e ai doppi clic, non una difesa contro un attaccante che ha già una sessione. |
| **Sessione di 30 giorni, senza revoca** | Nessun archivio delle sessioni | Una sessione rubata vale fino alla scadenza, a meno di cambiare `SESSION_SECRET`. |
| **Password in chiaro nelle variabili d'ambiente** | Scelta di semplicità per un solo utente (D-66) | Chi ha accesso al progetto Vercel vede la password. |
| **Preview e Production usano le stesse variabili** | Servono per le prove | Una Preview raggiunge il server vero in sola lettura, ma i comandi di scrittura sono spenti. |

## 8. Cosa serve a una persona per «entrare»

| Obiettivo | Cosa serve |
|---|---|
| Usare il sito | Nome utente e password (`AUTH_USER`, `AUTH_PASSWORD`), oppure una sessione valida già emessa |
| Dare un comando al server di gioco attraverso il sito | Una sessione valida, più Production, stato del server ammesso e al massimo un'azione al minuto. Le credenziali GIANTS non servono a chi usa il sito: stanno solo sul server |
| Leggere o cambiare i segreti | Accesso al progetto Vercel (o al file `.env` di chi lo esegue in locale) |

## 9. Se lo scopo cambia

Il progetto è nato per un solo utente e un solo server. Molte scelte qui sopra (nessun archivio condiviso, password in una variabile, un solo account admin) sono adatte a quel caso e **non lo sarebbero** per un servizio aperto a chiunque: in quel caso vanno riviste.
