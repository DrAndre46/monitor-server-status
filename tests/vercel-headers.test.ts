// Header di sicurezza delle pagine statiche in vercel.json (T-29; 02-design.md §6.3, §9.7; P-04; D-87).
// Si legge il file vero: se qualcuno allenta la CSP o toglie un header, il test diventa rosso.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SECURITY_HEADERS } from '../server/http';

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

const root = new URL('../', import.meta.url);
const vercel = JSON.parse(readFileSync(fileURLToPath(new URL('vercel.json', root)), 'utf8')) as {
  headers?: HeaderRule[];
  functions?: Record<string, { maxDuration?: number }>;
};
const angular = JSON.parse(readFileSync(fileURLToPath(new URL('angular.json', root)), 'utf8')) as {
  projects: Record<
    string,
    {
      architect: {
        build: {
          configurations: {
            production: { optimization?: { styles?: { inlineCritical?: boolean } } };
          };
        };
      };
    }
  >;
};

const rules = vercel.headers ?? [];
// Vercel legge `source` come path-to-regexp; per questo modello (un gruppo con lookahead) equivale a una RegExp
const appliesTo = (path: string): HeaderRule[] =>
  rules.filter((rule) => new RegExp(`^${rule.source}$`).test(path));
const headerValue = (path: string, name: string): string | undefined =>
  appliesTo(path)
    .flatMap((rule) => rule.headers)
    .find((header) => header.key.toLowerCase() === name.toLowerCase())?.value;

/** `script-src 'self'; img-src 'self' data:` → { 'script-src': ["'self'"], 'img-src': ["'self'", 'data:'] } */
function directives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) map.set(name, values);
  }
  return map;
}

const PAGES = ['/', '/login', '/log', '/mod', '/utenti', '/main-ABC123.js', '/styles-ABC123.css'];

describe('vercel.json: header delle pagine statiche', () => {
  it('si applicano a pagine e file statici e non alle API (che hanno i propri, server/http.ts)', () => {
    for (const path of PAGES) expect(appliesTo(path), path).toHaveLength(1);
    for (const path of ['/api/status', '/api/log/analyze', '/api/map']) {
      expect(appliesTo(path), path).toHaveLength(0);
    }
  });

  it('hanno gli stessi tre header semplici delle API e una CSP', () => {
    for (const name of ['X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options']) {
      expect(headerValue('/', name), name).toBe(SECURITY_HEADERS[name]);
    }
    expect(headerValue('/', 'Content-Security-Policy')).toBeTruthy();
  });
});

describe('vercel.json: Content-Security-Policy', () => {
  const csp = directives(headerValue('/', 'Content-Security-Policy') ?? '');

  it("parte da default-src 'self' e ammette un solo indirizzo esterno: l'API del Blob in connect-src (D-128)", () => {
    expect(csp.get('default-src')).toEqual(["'self'"]);
    for (const [name, values] of csp) {
      const external = values.filter((v) => /^(https?:|\*|wss?:)/.test(v));
      expect(external, name).toEqual(name === 'connect-src' ? ['https://vercel.com'] : []);
    }
  });

  it('non ha unsafe-eval in nessuna direttiva', () => {
    expect([...csp.values()].flat()).not.toContain("'unsafe-eval'");
  });

  it('negli script ammette solo il sito stesso: niente unsafe-inline, hash o nonce', () => {
    expect(csp.get('script-src')).toEqual(["'self'"]);
  });

  it("'unsafe-inline' è ammesso solo per gli stili, che Angular inietta nei componenti (D-87)", () => {
    for (const [name, values] of csp) {
      if (name !== 'style-src') expect(values, name).not.toContain("'unsafe-inline'");
    }
    expect(csp.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it('immagini dal sito e da data:, richieste solo al sito', () => {
    expect(csp.get('img-src')).toEqual(["'self'", 'data:']);
    expect(csp.get('connect-src')).toEqual(["'self'", 'https://vercel.com']);
  });

  it('chiude object, base, moduli e incorniciamento, che non ereditano da default-src', () => {
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
  });
});

describe('vercel.json: durata delle funzioni', () => {
  it("l'unica funzione delle mod ha 300 s, il massimo di Hobby, per l'inoltro dello zip (D-128)", () => {
    expect(vercel.functions).toEqual({ 'api/mods/[action].ts': { maxDuration: 300 } });
  });
});

describe('angular.json: build di produzione compatibile con la CSP', () => {
  it('non mette in index.html il CSS critico inline, che servirebbe script e stile inline (D-87)', () => {
    const production = angular.projects['fs25-monitor']?.architect.build.configurations.production;
    expect(production?.optimization?.styles?.inlineCritical).toBe(false);
  });
});
