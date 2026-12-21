import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConfigError,
  MIN_PASSWORD_LENGTH,
  loadConfig,
  sensitiveValues,
  type EnvSource,
} from '../../server/config';

// Valori finti: nessun dato reale (P-04)
const VALID_ENV: Record<string, string> = {
  GIANTS_BASE_URL: 'http://giants.example.test:8080',
  FEED_TOKEN: 'token-finto-0123',
  GIANTS_WEB_USER: 'admin-finto',
  GIANTS_WEB_PASSWORD: 'password-finta-admin',
  GAME_HOST: 'game.example.test',
  GAME_PORT: '10823',
  AUTH_USER: 'utente-finto',
  AUTH_PASSWORD: 'password-finta-di-accesso',
  SESSION_SECRET: 'segreto-finto-della-sessione',
  SERVER_TIMEZONE: 'Europe/Berlin',
};

const ALL_NAMES = Object.keys(VALID_ENV);

function envWith(changes: Record<string, string | undefined>): EnvSource {
  return { ...VALID_ENV, ...changes };
}

function catchConfigError(env: EnvSource): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('loadConfig doveva lanciare ConfigError');
}

describe('loadConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('legge e converte tutte le variabili', () => {
    expect(loadConfig(VALID_ENV)).toEqual({
      giantsBaseUrl: 'http://giants.example.test:8080',
      feedToken: 'token-finto-0123',
      giantsWebUser: 'admin-finto',
      giantsWebPassword: 'password-finta-admin',
      gameHost: 'game.example.test',
      gamePort: 10823,
      authUser: 'utente-finto',
      authPassword: 'password-finta-di-accesso',
      sessionSecret: 'segreto-finto-della-sessione',
      serverTimezone: 'Europe/Berlin',
    });
  });

  it("BLOB_READ_WRITE_TOKEN è facoltativa: senza, la configurazione è valida e il campo non c'è (T-53)", () => {
    expect(loadConfig(VALID_ENV)).not.toHaveProperty('blobReadWriteToken');
    expect(loadConfig({ ...VALID_ENV, BLOB_READ_WRITE_TOKEN: '   ' })).not.toHaveProperty(
      'blobReadWriteToken',
    );
  });

  it('con BLOB_READ_WRITE_TOKEN la tiene tale e quale', () => {
    const config = loadConfig({ ...VALID_ENV, BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_x_finto' });
    expect(config.blobReadWriteToken).toBe('vercel_blob_rw_x_finto');
  });

  it('di default legge process.env', () => {
    for (const [name, value] of Object.entries(VALID_ENV)) vi.stubEnv(name, value);
    expect(loadConfig().gamePort).toBe(10823);
  });

  it("con l'env vuota elenca tutte le variabili mancanti, e solo i nomi", () => {
    const error = catchConfigError({});
    expect(error.missing).toEqual(ALL_NAMES);
    expect(error.invalid).toEqual([]);
    expect(error.message).toContain('variabili mancanti');
    for (const name of ALL_NAMES) expect(error.message).toContain(name);
  });

  it('una variabile vuota o fatta di soli spazi vale come mancante', () => {
    const error = catchConfigError(envWith({ FEED_TOKEN: '', GAME_HOST: '   ' }));
    expect(error.missing).toEqual(['GAME_HOST', 'FEED_TOKEN'].sort(byOrderIn(ALL_NAMES)));
  });

  it('non toglie gli spazi a password e codici', () => {
    expect(loadConfig(envWith({ FEED_TOKEN: ' con spazi ' })).feedToken).toBe(' con spazi ');
  });

  it('accetta una password di 8 caratteri e rifiuta una di 7, senza riportarla (D-66)', () => {
    expect(loadConfig(envWith({ AUTH_PASSWORD: '12345678' })).authPassword).toBe('12345678');
    const error = catchConfigError(envWith({ AUTH_PASSWORD: 'segret7' }));
    expect(error.missing).toEqual([]);
    expect(error.invalid).toEqual([
      { name: 'AUTH_PASSWORD', reason: `deve avere almeno ${MIN_PASSWORD_LENGTH} caratteri` },
    ]);
    expect(error.message).not.toContain('segret7');
  });

  it('non toglie gli spazi alla password e non accetta AUTH_PASSWORD_HASH al suo posto', () => {
    expect(loadConfig(envWith({ AUTH_PASSWORD: '  con spazi  ' })).authPassword).toBe(
      '  con spazi  ',
    );
    const error = catchConfigError(
      envWith({ AUTH_PASSWORD: undefined, AUTH_PASSWORD_HASH: 'scrypt$1$2$3$4$5' }),
    );
    expect(error.missing).toEqual(['AUTH_PASSWORD']);
  });

  it("toglie la barra finale e riduce l'indirizzo alla sua origine", () => {
    expect(
      loadConfig(envWith({ GIANTS_BASE_URL: 'https://giants.example.test:8443/' })).giantsBaseUrl,
    ).toBe('https://giants.example.test:8443');
  });

  it.each([
    ['GIANTS_BASE_URL', 'giants.example.test:8080'],
    ['GIANTS_BASE_URL', 'ftp://giants.example.test'],
    ['GIANTS_BASE_URL', 'http://giants.example.test:8080/percorso'],
    ['GIANTS_BASE_URL', 'http://giants.example.test:8080/?code=abc'],
    ['GIANTS_BASE_URL', 'http://utente:pw@giants.example.test:8080'],
    ['GAME_PORT', '0'],
    ['GAME_PORT', '65536'],
    ['GAME_PORT', '80.5'],
    ['GAME_PORT', 'abc'],
    ['GAME_HOST', 'http://game.example.test'],
    ['GAME_HOST', 'game.example.test:10823'],
    ['GAME_HOST', 'game example'],
    ['SERVER_TIMEZONE', 'Marte/Olympus'],
  ])('rifiuta %s = %s', (name, value) => {
    const error = catchConfigError(envWith({ [name]: value }));
    expect(error.missing).toEqual([]);
    expect(error.invalid.map((v) => v.name)).toEqual([name]);
  });

  it('il messaggio non riporta mai i valori ricevuti', () => {
    const error = catchConfigError(
      envWith({
        GIANTS_BASE_URL: 'http://utente-segreto:password-segreta@giants.example.test:8080',
        GAME_PORT: 'porta-segreta',
        GAME_HOST: 'host-segreto:1234',
        FEED_TOKEN: undefined,
      }),
    );
    expect(error.message).toContain('GIANTS_BASE_URL');
    expect(error.message).toContain('GAME_PORT');
    expect(error.message).toContain('FEED_TOKEN');
    for (const secret of ['utente-segreto', 'password-segreta', 'porta-segreta', 'host-segreto']) {
      expect(error.message).not.toContain(secret);
    }
  });

  it('segnala insieme variabili mancanti e non valide', () => {
    const error = catchConfigError(envWith({ SESSION_SECRET: undefined, GAME_PORT: '0' }));
    expect(error.missing).toEqual(['SESSION_SECRET']);
    expect(error.invalid).toEqual([
      { name: 'GAME_PORT', reason: 'deve essere un numero intero da 1 a 65535' },
    ]);
    expect(error.name).toBe('ConfigError');
  });
});

describe('sensitiveValues', () => {
  it("include il token del Blob se c'è (P-04)", () => {
    const config = loadConfig({ ...VALID_ENV, BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_x_finto' });
    expect(sensitiveValues(config)).toContain('vercel_blob_rw_x_finto');
    expect(sensitiveValues(loadConfig(VALID_ENV))).not.toContain(undefined);
  });

  it("include credenziali, codici e tutte le forme dell'indirizzo", () => {
    const values = sensitiveValues(loadConfig(VALID_ENV));
    expect(values).toEqual(
      expect.arrayContaining([
        'token-finto-0123',
        'admin-finto',
        'password-finta-admin',
        'utente-finto',
        'password-finta-di-accesso',
        'segreto-finto-della-sessione',
        'http://giants.example.test:8080',
        'giants.example.test:8080',
        'giants.example.test',
        'game.example.test',
        'game.example.test:10823',
      ]),
    );
  });
});

/** Ordina secondo la posizione in un elenco dato, per confrontare liste senza dipendere dall'ordine. */
function byOrderIn(order: string[]): (a: string, b: string) => number {
  return (a, b) => order.indexOf(a) - order.indexOf(b);
}
