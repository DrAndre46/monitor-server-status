// Regole del log con spiegazione in italiano (T-20; R-41, D-74; 02-design.md §5.1 passo 4, §5.3).
// Funzione pura, senza I/O: dice a quale regola corrisponde un messaggio del tokenizer. Non attribuisce né aggrega (T-21, T-22).
// I testi sono per Davide, che gestisce il server ma non scrive mod: parole semplici, niente gergo degli script.

import type { RuleRef } from '../../shared/api-types';
import type { LogMessage } from './tokenize';

export interface LogRule extends RuleRef {
  /** Si cerca nel `text` del messaggio, livello compreso (`Warning (performance): …`). */
  pattern: RegExp;
  /**
   * La regola vale per le righe senza livello invece che per Error e Warning (D-74).
   * Serve a `LOAD AREAS MISSING`, che il gioco scrive senza `Warning:`.
   */
  unlevelled?: true;
  /**
   * Il messaggio dice che il server scarta la mod (§5.4): il pattern ha il gruppo `mod` con il nome tecnico.
   * L'inventario usa questa regola, così lo scarto si riconosce in un solo posto (D-74).
   */
  discards?: true;
}

/** Messaggio da spiegare con la regola che gli corrisponde. */
export interface ClassifiedMessage {
  message: LogMessage;
  rule: LogRule;
}

export interface Classification {
  /** Nell'ordine del log. */
  classified: ClassifiedMessage[];
  /** Error e Warning senza regola: il gruppo «Non classificati» (R-41). Nell'ordine del log. */
  unclassified: LogMessage[];
}

/** Mod scartata dal server secondo una regola `discards`. */
export interface Discard {
  mod: string;
  rule: LogRule;
}

// Consigli ripetuti: la maggior parte dei messaggi non chiede di fare nulla, ma va detto (P-09)
const NO_ACTION = 'Nessuna azione necessaria.';
const UPDATE_OR_REPORT = "Aggiorna la mod o segnalalo all'autore.";

/**
 * Le regole, in ordine: vince la prima che corrisponde (§5.1, passo 4). Le prime 14 vengono dal design,
 * le altre 10 da T-20 (D-74). Nei due fixture nessun messaggio corrisponde a due regole.
 */
export const RULES: readonly LogRule[] = [
  {
    id: 'missing-title',
    pattern: /^Error: Missing title in mod (?<mod>\S+)/,
    discards: true,
    title: 'Mod senza titolo: non caricata',
    explanation:
      'Nel file di descrizione della mod (modDesc.xml) manca il titolo, quindi il server la scarta: la mod non entra nella partita.',
    action: "Chiedi all'autore una versione corretta oppure togli la mod dalla cartella mods.",
    impact: 'alto',
  },
  {
    id: 'resource-not-found',
    pattern: /Can't load resource '/,
    title: 'File mancante nella mod',
    explanation:
      "La mod chiede un file (uno script, un modello o un'immagine) che nel suo pacchetto non c'è: la parte che lo usa non funziona.",
    action: "Riscarica o aggiorna la mod; se l'errore resta, segnalalo all'autore.",
    impact: 'alto',
  },
  {
    id: 'unknown-specialization',
    pattern: /unknown specialization|Could not find specialization/,
    title: 'Funzione del veicolo non trovata',
    explanation:
      'Un tipo di veicolo usa una funzione (specializzazione) che non è stata caricata: il veicolo può mancare dal negozio o non funzionare.',
    action:
      'Controlla che la mod sia completa e aggiornata e che le mod da cui dipende siano attive.',
    impact: 'alto',
  },
  {
    id: 'spec-already-exists',
    pattern: /Specialization '[^']*' already exists/,
    title: 'Funzione registrata due volte',
    explanation:
      'Due mod, o due copie della stessa mod, registrano la stessa funzione per un tipo di veicolo: ne vale una sola.',
    action: 'Cerca mod doppie o versioni diverse della stessa mod e tienine una sola.',
    impact: 'medio',
  },
  {
    id: 'missing-l10n',
    pattern: /No l10n file\(s\) found/,
    title: 'Traduzioni mancanti',
    explanation:
      'La mod non ha i file con i testi tradotti: nel gioco alcuni nomi possono comparire come codici.',
    action: `${NO_ACTION} Se i testi ti servono, segnalalo all'autore.`,
    impact: 'basso',
  },
  {
    id: 'perf-warning',
    pattern: /^Warning \(performance\):/,
    title: 'Avviso di prestazioni',
    explanation:
      'Un modello o una texture non è ottimizzato: funziona, ma pesa di più su memoria e caricamento.',
    action: `${NO_ACTION} Guardaci solo se il server rallenta.`,
    impact: 'basso',
  },
  {
    id: 'deprecated-api',
    pattern: /is not available anymore/,
    title: 'Mod con script vecchio: funzione non più disponibile',
    explanation:
      'Lo script della mod usa una funzione del gioco che in FS25 non esiste più: la parte della mod che la usa può non funzionare.',
    action: "Aggiorna la mod all'ultima versione per FS25; se non c'è, valuta di toglierla.",
    impact: 'medio',
  },
  {
    id: 'duplicate-save-id',
    pattern: /Duplicated saveId/,
    title: 'Identificatore di salvataggio ripetuto',
    explanation:
      'Due configurazioni del veicolo hanno lo stesso nome nel salvataggio: dopo un riavvio la scelta salvata può tornare diversa.',
    action:
      "Segnalalo all'autore della mod; intanto, dopo un riavvio, controlla le configurazioni del veicolo.",
    impact: 'medio',
  },
  {
    id: 'xml-not-found',
    pattern: /Failed to open xml file/,
    title: 'File XML non trovato',
    explanation:
      "Il gioco cerca un file XML che non esiste: la parte che quel file descrive (un veicolo, un oggetto, un'impostazione) non viene caricata.",
    action: "Riscarica o aggiorna la mod; se l'errore resta, segnalalo all'autore.",
    impact: 'medio',
  },
  {
    id: 'load-areas-missing',
    pattern: /\*\*\* LOAD AREAS MISSING \*\*\*/,
    unlevelled: true,
    title: 'Area di carico mancante in un veicolo',
    explanation:
      'Il veicolo non ha le aree di carico: caricarci sopra pallet o balle può non funzionare.',
    action: "Segnalalo all'autore della mod del veicolo.",
    impact: 'medio',
  },
  {
    id: 'backslash-path',
    pattern: /backslash in filepath/,
    title: 'Percorso con barre rovesciate',
    explanation:
      'La mod scrive un percorso con «\\» invece di «/»: sul server funziona, ma non è compatibile con le console.',
    action: NO_ACTION,
    impact: 'basso',
  },
  {
    id: 'duplicate-l10n',
    pattern: /Duplicate l10n entry/,
    title: 'Testo tradotto ripetuto',
    explanation:
      "Lo stesso testo tradotto è definito due volte: il gioco tiene il primo e ignora l'altro.",
    action: NO_ACTION,
    impact: 'basso',
  },
  {
    id: 'traffic-spline',
    pattern: /abrupt change of traffic spline direction/,
    title: 'Curva brusca nel traffico della mappa',
    explanation:
      'Un percorso del traffico della mappa cambia direzione di colpo: in quel punto le auto del traffico possono muoversi in modo strano.',
    action: `${NO_ACTION} È un difetto della mappa.`,
    impact: 'basso',
  },
  {
    id: 'distance-textures',
    pattern: /Using too many distance textures/,
    title: 'Troppe texture a distanza',
    explanation:
      'La mappa usa per il paesaggio lontano più texture di quante il gioco ne ammetta: alcune non vengono mostrate.',
    action: `${NO_ACTION} È un limite della mappa.`,
    impact: 'basso',
  },
  {
    id: 'invalid-rgb-color',
    pattern: /Invalid rgb color '/,
    title: 'Colore scritto male nella mod',
    explanation:
      'Un colore fra quelli che si scelgono nel negozio ha un valore non valido: quel colore può mancare o essere diverso.',
    action: `${NO_ACTION} Se il colore ti serve, segnalalo all'autore.`,
    impact: 'basso',
  },
  {
    id: 'l10n-params',
    pattern: /Unable to insert parameters into text/,
    title: 'Testo tradotto con parametri sbagliati',
    explanation:
      'Un testo della mod non ha il posto per il valore che il gioco vuole inserirci (per esempio un peso): il testo compare senza quel valore.',
    action: NO_ACTION,
    impact: 'basso',
  },
  {
    id: 'xml-key-unsupported',
    pattern: /' is not supported anymore/,
    title: 'Voce XML non più supportata',
    explanation:
      'Nel suo XML la mod usa una voce delle versioni precedenti del gioco, che FS25 ignora: la funzione collegata può mancare.',
    action: "Aggiorna la mod all'ultima versione, se c'è.",
    impact: 'basso',
  },
  {
    id: 'config-not-defined',
    pattern: /Configuration name '[^']*' is not defined/,
    title: 'Configurazione del veicolo non definita',
    explanation:
      'Il veicolo usa un tipo di configurazione che il gioco non conosce: quella scelta nel negozio può mancare o non avere effetto.',
    action: UPDATE_OR_REPORT,
    impact: 'medio',
  },
  {
    id: 'config-index-missing',
    pattern: /Index '[^']*' not defined for configuration/,
    title: 'Variante di configurazione mancante',
    explanation:
      'Il veicolo rimanda a una variante di configurazione che non esiste: alcune parti possono non comparire.',
    action: UPDATE_OR_REPORT,
    impact: 'medio',
  },
  {
    id: 'unknown-brand',
    pattern: /' is an unknown brand!/,
    title: 'Marca sconosciuta',
    explanation:
      "La mod indica una marca che il gioco non conosce e il gioco ne usa un'altra: nel negozio il mezzo compare sotto un'altra marca.",
    action: NO_ACTION,
    impact: 'basso',
  },
  {
    id: 'moving-part-distance',
    pattern: /No max\. update distance set for isActiveDirty/,
    title: 'Parte mobile senza distanza di aggiornamento',
    explanation:
      'Una parte mobile del veicolo non dice fino a che distanza va aggiornata: il gioco la aggiorna sempre, con un piccolo costo in prestazioni.',
    action: NO_ACTION,
    impact: 'basso',
  },
  {
    id: 'material-template',
    pattern: /Material template '[^']*' not defined|Unable to find material template/,
    title: 'Materiale non trovato',
    explanation:
      "La mod chiede un materiale (l'aspetto di una superficie) che il gioco non ha: quella parte può avere un aspetto diverso.",
    action: `${NO_ACTION} Se l'aspetto ti serve, segnalalo all'autore.`,
    impact: 'basso',
  },
  {
    id: 'color-parse',
    // Solo dal file dei colori: lo stesso testo altrove potrebbe riguardare un valore che non è un colore (P-09)
    pattern: /ItemColor\.lua:\d+: Warning: Failed to parse parameter '[^']*' into the number/,
    title: 'Colore non leggibile',
    explanation:
      'Un colore della mod è scritto in un formato che il gioco non sa leggere: quel colore non viene usato.',
    action: NO_ACTION,
    impact: 'basso',
  },
  {
    id: 'bale-unload-trigger',
    pattern: /does not have a BaleUnloadTrigger/,
    title: 'Punto di scarico senza scarico delle balle',
    explanation:
      "Un punto di vendita o di scarico accetta un tipo di balle ma non ha l'area per scaricarle: lì quelle balle non si possono consegnare.",
    action: `${NO_ACTION} Se quelle balle ti servono lì, segnalalo all'autore della mappa o della mod.`,
    impact: 'basso',
  },
];

/**
 * La regola del messaggio, o `null`. Error e Warning provano le regole normali, le righe senza livello solo quelle
 * `unlevelled`; `Info` non è un problema da spiegare e non ha regole (D-74).
 */
export function classifyMessage(message: LogMessage): LogRule | null {
  if (message.level === 'info') return null;
  const unlevelled = message.level === null;
  return (
    RULES.find(
      (rule) => (rule.unlevelled === true) === unlevelled && rule.pattern.test(message.text),
    ) ?? null
  );
}

/**
 * Divide i messaggi da spiegare in classificati e «Non classificati» (R-41).
 * `Info` e le righe senza livello che nessuna regola cerca non sono in nessuna delle due liste (D-74).
 */
export function classifyMessages(messages: readonly LogMessage[]): Classification {
  const result: Classification = { classified: [], unclassified: [] };
  for (const message of messages) {
    const rule = classifyMessage(message);
    if (rule) result.classified.push({ message, rule });
    else if (message.level === 'error' || message.level === 'warning') {
      result.unclassified.push(message);
    }
  }
  return result;
}

/**
 * La mod che il messaggio dice scartata, con la regola; `null` se il messaggio non scarta nulla.
 * Passa da `classifyMessage`, così classificazione e inventario non possono vedere regole diverse (D-74).
 */
export function discardOf(message: LogMessage): Discard | null {
  const rule = classifyMessage(message);
  if (rule?.discards !== true) return null;
  const mod: string | undefined = rule.pattern.exec(message.text)?.groups?.['mod'];
  return mod === undefined ? null : { mod, rule };
}
