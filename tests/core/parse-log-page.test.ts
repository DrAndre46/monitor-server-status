import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  LogPageParseError,
  parseLogPage,
  type LogPageParseErrorReason,
} from '../../core/log/parse-log-page';

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const PAGE = readFileSync(join(fixtures, 'logs-page.html'), 'utf8');
const LOG = readFileSync(join(fixtures, 'log_2026-10-28_23-54-48.txt'), 'utf8');

/** Pagina minima con il log dato (già in forma HTML) e lo script dichiarato. */
function page(logHtml: string, script = 'var logFile = "log_x.txt"; var logActive = 0;'): string {
  return `<html><body><div id="log_textarea">${logHtml}</div><script>${script}</script></body></html>`;
}

/** Esegue il parser e restituisce l'errore tipizzato; fallisce se il parser non lancia. */
function parseError(html: string): LogPageParseError {
  try {
    parseLogPage(html);
  } catch (error) {
    if (error instanceof LogPageParseError) return error;
    throw error;
  }
  throw new Error('il parser non ha lanciato nessun errore');
}

function expectError(html: string, reason: LogPageParseErrorReason): LogPageParseError {
  const error = parseError(html);
  expect(error.reason).toBe(reason);
  // Il messaggio non riporta mai testo della pagina, quindi nemmeno i nomi dei giocatori (P-06)
  expect(error.message).not.toMatch(/Giocatore/);
  return error;
}

describe('parseLogPage sul fixture logs-page.html', () => {
  const result = parseLogPage(PAGE);

  it('legge nome del file e stato di scrittura dallo script della pagina', () => {
    expect(result.logFile).toBe('log_2026-10-28_23-54-48.txt');
    expect(result.logActive).toBe(true);
  });

  it('restituisce il log del fixture con le entità decodificate', () => {
    // Nel fixture ci sono 7 &amp;, 249 &gt; e 1 &lt;: dopo la decodifica il testo è identico al log
    // I fine riga non coincidono: la pagina ricostruita è tutta CRLF, il file ha LF nell'intestazione
    expect(result.text.replaceAll('\r\n', '\n')).toBe(LOG.replaceAll('\r\n', '\n'));
    expect(result.text).not.toMatch(/&(?:amp|lt|gt);/);
  });

  it('divide in righe sui CRLF del fixture, senza \\r e senza riga vuota in coda', () => {
    expect(result.lines).toEqual(LOG.split(/\r?\n/).slice(0, -1));
    expect(result.lines.some((line) => line.includes('\r'))).toBe(false);
    expect(result.lines[0]).toMatch(/^GIANTS Engine Runtime/);
    expect(result.lines.at(-1)).toMatch(/Game saved successfully/);
    expect(result.lines.length).toBeGreaterThan(1000);
  });
});

describe('parseLogPage: righe e entità', () => {
  it('divide su LF, su CRLF e sui due misti', () => {
    expect(parseLogPage(page('a\nb\nc\n')).lines).toEqual(['a', 'b', 'c']);
    expect(parseLogPage(page('a\r\nb\r\nc\r\n')).lines).toEqual(['a', 'b', 'c']);
    expect(parseLogPage(page('a\r\nb\nc')).lines).toEqual(['a', 'b', 'c']);
  });

  it('conserva le righe vuote in mezzo e restituisce zero righe per un log vuoto', () => {
    expect(parseLogPage(page('a\r\n\r\nb\r\n')).lines).toEqual(['a', '', 'b']);
    expect(parseLogPage(page('')).lines).toEqual([]);
  });

  it('conserva in `text` i fine riga originali', () => {
    expect(parseLogPage(page('a\r\nb\r\n')).text).toBe('a\r\nb\r\n');
  });

  it('decodifica le entità nominate e numeriche', () => {
    const html = 'a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &apos;f&apos; &#x41;&#66;';
    expect(parseLogPage(page(html)).text).toBe("a & b <c> \"d\" 'e' 'f' AB");
  });

  it('decodifica una sola volta: &amp;lt; diventa &lt;, non <', () => {
    expect(parseLogPage(page('&amp;lt; &amp;amp;')).text).toBe('&lt; &amp;');
  });

  it('lascia com’è un’entità sconosciuta o un codice non valido', () => {
    expect(parseLogPage(page('&foo; &#xD800; &#1114112; &')).text).toBe(
      '&foo; &#xD800; &#1114112; &',
    );
  });

  it('un tag scritto come entità nel log non chiude il contenitore', () => {
    expect(parseLogPage(page('x &lt;/div&gt; y')).text).toBe('x </div> y');
  });

  it('accetta attributi in più e virgolette singole nel contenitore e nello script', () => {
    const html =
      "<div class='box' id='log_textarea' style='x'>riga</div><script>var logFile = 'log_y.txt'; var logActive = 1;</script>";
    expect(parseLogPage(html)).toMatchObject({
      logFile: 'log_y.txt',
      logActive: true,
      text: 'riga',
    });
  });

  it('cerca lo script fuori dal log: un `logActive` scritto nel log non conta', () => {
    const result = parseLogPage(page('var logActive = 1; var logFile = "finto.txt"'));
    expect(result.logFile).toBe('log_x.txt');
    expect(result.logActive).toBe(false);
  });

  it('trova lo script anche se sta prima del log', () => {
    const html =
      '<script>var logFile = "log_z.txt"; var logActive = 1;</script><div id="log_textarea">riga</div>';
    expect(parseLogPage(html)).toMatchObject({ logFile: 'log_z.txt', logActive: true });
  });

  it('logActive vale true solo con 1', () => {
    expect(parseLogPage(page('a', 'var logFile = "f"; var logActive = 1;')).logActive).toBe(true);
    expect(parseLogPage(page('a', 'var logFile = "f"; var logActive = 0;')).logActive).toBe(false);
  });
});

describe('parseLogPage su una pagina di accesso', () => {
  // Pagina finta: il formato vero della pagina di accesso non è noto (V-11, P-09)
  const LOGIN_PAGE = `<!doctype html><html><head><title>Login</title></head><body>
<form method="post" action="index.html">
<input type="text" name="username">
<input type="password" name="password">
<button type="submit" name="login">Login</button>
</form></body></html>`;

  it('lancia un errore tipizzato LOGIN_PAGE', () => {
    const error = expectError(LOGIN_PAGE, 'LOGIN_PAGE');
    expect(error).toBeInstanceOf(LogPageParseError);
    expect(error.name).toBe('LogPageParseError');
  });

  it('riconosce il campo password con attributi in altro ordine, senza virgolette o in maiuscolo', () => {
    expectError('<input name=password type=text>', 'LOGIN_PAGE');
    expectError('<INPUT class="x" TYPE="PASSWORD">', 'LOGIN_PAGE');
  });

  it('se c’è il log, la pagina è quella dei log anche con un campo password', () => {
    const html = page('riga') + '<input type="password" name="password">';
    expect(parseLogPage(html).text).toBe('riga');
  });
});

describe('parseLogPage su una pagina malformata', () => {
  it('senza log_textarea lancia MISSING_LOG_TEXTAREA', () => {
    expectError('<html><body><p>Niente da vedere</p></body></html>', 'MISSING_LOG_TEXTAREA');
    expectError('', 'MISSING_LOG_TEXTAREA');
    expectError(PAGE.replace('id="log_textarea"', 'id="altro"'), 'MISSING_LOG_TEXTAREA');
  });

  it('con log_textarea mai chiuso lancia MISSING_LOG_TEXTAREA', () => {
    expectError('<div id="log_textarea">riga senza chiusura', 'MISSING_LOG_TEXTAREA');
  });

  it('senza lo script lancia MISSING_LOG_INFO', () => {
    expectError('<div id="log_textarea">riga</div>', 'MISSING_LOG_INFO');
  });

  it('senza logFile, senza logActive o con valori non validi lancia MISSING_LOG_INFO', () => {
    expectError(page('riga', 'var logActive = 1;'), 'MISSING_LOG_INFO');
    expectError(page('riga', 'var logFile = "f";'), 'MISSING_LOG_INFO');
    expectError(page('riga', 'var logFile = ""; var logActive = 1;'), 'MISSING_LOG_INFO');
    expectError(page('riga', 'var logFile = "f"; var logActive = "x";'), 'MISSING_LOG_INFO');
  });

  it('l’errore non riporta testo del log né nomi di giocatori (P-06)', () => {
    const error = parseError(page('Giocatore1 joined the game', ''));
    expect(error.message).not.toMatch(/Giocatore|joined/);
  });
});
