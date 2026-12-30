# FS25 Monitor — istruzioni per Claude

Sito (Vercel Hobby, Angular + TypeScript) che mostra stato, giocatori, mod e analisi del log del server dedicato Farming Simulator 25. Sviluppo con Spec-Driven Development: spec → design → task → codice.

## Prima di fare qualsiasi cosa
Leggi sempre, in quest'ordine, contesto e flusso:
1. `specs/00-principi.md` — vincoli non negoziabili
2. `specs/01-requisiti.md` — cosa deve fare il sito e da quale fonte
3. `specs/02-design.md` — architettura, contratti API, convenzioni (§13)
4. `specs/03-task.md` — i task, le dipendenze e le regole di chiusura
5. `specs/decisioni.md` — decisioni già prese (non rimetterle in discussione)

## Dove sta cosa
- `specs/` — specifiche e registro delle decisioni (in git).
- `samples/` — campioni reali del server (log, feed, savegame): contengono nomi di giocatori, quindi **fuori da git** (P-06, D-15, `.gitignore`). `samples/bisecthosting/LEGGIMI.md` descrive ogni file; nelle specs alcuni percorsi omettono la sottocartella `bisecthosting/`. In git entrano solo i fixture anonimizzati in `tests/fixtures/` (T-03).
- Se `samples/` manca nella tua sessione, non inventare dati: chiedi ad Andrea.

## Regole di lavoro
1. **Un solo task**: quello che Andrea indica, preso da `specs/03-task.md`. Non anticipare altri task. Si lavora su `dev` (vedi «Flusso dei branch»).
2. **Fermati e chiedi** se trovi un problema, un conflitto con principi, requisiti o design, una scelta non coperta dalle specifiche, oppure qualcosa segnato `DA VERIFICARE`. Non decidere da solo.
3. **Come chiedere**: al massimo 4 domande per volta, a scelta multipla, con 2–4 opzioni; la prima è quella che consigli, con il motivo in una riga.
4. **Non modificare le specifiche di tua iniziativa.** Se una spec è sbagliata, proponi la modifica e aspetta l'ok di Andrea; solo dopo si corregge la spec e poi il codice (P-10).
5. **Registra ogni decisione approvata** in `specs/decisioni.md`: ID successivo, data, decisione, alternative scartate, motivo. Una decisione sostituita si barra e rimanda alla nuova; non si cancella.
6. **Chiusura del task**: `npm run typecheck` e `npm test` verdi (dopo T-30, `npm run check`); riassumi in 3 righe cosa hai fatto e fermati. Spunta `[x]` in `03-task.md`, in un commit a parte, solo quando Andrea conferma; chiedi conferma prima del task successivo.
7. **Scelte di design con un artefatto** (D-98): per qualsiasi scelta di design (aspetto, struttura delle pagine, testi, colori, animazioni, componenti) crea un artefatto con più proposte a confronto, indica quella che consigli con il motivo in una riga, e aspetta che Andrea scelga quella che preferisce prima di scrivere il codice.

## Flusso dei branch (D-42, D-44, D-64)
- **Regola ferma: nessuna chat e nessun Claude fa push su `dev` o `main` senza che Andrea lo decida esplicitamente in quel momento.** Un'approvazione data prima, la conferma di un task o l'ok a una decisione non sono un via al push; il via vale per quel solo push. Andrea è sempre l'ultimo a decidere. Vale anche per le modifiche alle sole specs e a questo file.
- `main` = produzione, `dev` = branch di lavoro. Si lavora direttamente su `dev`, senza un branch né una PR per ogni task. Solo per i task grandi o rischiosi di cui Andrea vuole rivedere il diff, e solo se lo chiede lui: `task/T-xx` creato da `dev` e PR verso `dev`.
- Parti sempre da `origin/dev`, mai da `main` (è indietro o senza `specs/`, D-45, D-64). Prima di iniziare un task controlla che `dev` contenga `main` (`git fetch origin && git merge-base --is-ancestor origin/main origin/dev`); se non è così, fermati e chiedi ad Andrea.
- Fai commit piccoli, lancia `npm run check` e **fermati prima del push**: mostra ad Andrea il riepilogo e il diff e aspetta il suo via. Non pushare nemmeno il branch della sessione (`claude/…`) se Andrea non lo chiede in quel momento. Il contenitore della chat è temporaneo: i commit non pushati si perdono se la chat si chiude, quindi non lasciare lavoro importante senza averlo mostrato.
- Dopo il via di Andrea: `git fetch origin dev`; se `dev` è avanzato, riporta i tuoi commit sopra `origin/dev` con un rebase e rilancia `npm run check`; poi `git push origin HEAD:dev` (spinge il commit corrente sul branch remoto `dev`, qualunque nome abbia il tuo branch locale). Mai `--force`, mai su `main`.
- Si prova in locale; sulla Preview di Vercel solo le verifiche che la richiedono (V-6, V-11), con il permesso di Andrea (🔒).
- A `main` si arriva solo con la PR di rilascio (T-15, T-40, T-47; D-64, D-90): da `dev` si crea `release/…` (il primo è `release/m1`) con un solo commit in più, che lascia solo ciò che serve alla produzione, più `README.md` e `docs/` (D-104, D-130): toglie `specs/`, `tests/`, `scripts/`, `.github/`, questo `CLAUDE.md`, i file `*.spec.ts` e `*.testing.ts` di `src/`, le configurazioni di test, lint e formato, `.env.example` e `.gitattributes`. La PR `release/…` → `main` si apre quando Andrea lo chiede e la unisce Andrea da GitHub con un merge commit (mai squash né rebase). Dopo il rilascio `dev` registra `main` con `git merge -s ours origin/main`: così contiene `main` ma tiene tutti i suoi file. Su `main` non si fa mai un commit diretto: il merge `-s ours` ne scarterebbe le modifiche (D-45).

## Sicurezza (P-03, P-04, P-12)
- Mai segreti nel codice, nelle spec, nei log, nei commit, nelle PR o in chat: solo variabili d'ambiente (`.env` fuori da git; `.env.example` con i soli nomi). In particolare mai la password admin GIANTS.
- Nessun contatto con il server di gioco, il feed o l'interfaccia GIANTS senza permesso esplicito di Andrea (task con 🔒).
- Scrittura sul server di gioco solo dalla lista chiusa di `02-design.md` §6.5, nel modulo `server/sources/giants-control.ts`, e solo dopo l'approvazione dei task M5 (P-12, D-108…D-113): mai `delete_log`, mai `save_settings`; le prove reali solo a partita ferma, senza giocatori, con l'ok di Andrea e di Davide.
- Task con 👤: richiedono un'azione di Andrea; non aggirarli.

## Convenzioni (dettagli in `specs/02-design.md` §13)
- Codice, file e nomi in inglese; commenti, commit, testi dell'interfaccia ed errori in italiano.
- Commit piccoli, di una riga, senza prefissi tipo `feat:`.
- TypeScript strict, niente `any`; `core/` non fa I/O.

## Con Andrea
Italiano corretto e conciso, parole semplici. Andrea è sviluppatore frontend junior (soprattutto AngularJS): spiega ogni scelta tecnica in una riga.
