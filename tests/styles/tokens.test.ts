import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Criteri di T-31: contrasto almeno 4,5:1 in entrambi i temi e nessun colore scritto a mano.
// Di T-42: nessuna misura dei testi scritta a mano.
const SRC = join(__dirname, '../../src');
const tokensCss = readFileSync(join(SRC, 'styles/tokens.css'), 'utf8');

type Theme = Record<string, string>;

function readVars(css: string): Theme {
  const vars: Theme = {};
  for (const [, name, value] of css.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    vars[name as string] = (value as string).trim();
  }
  return vars;
}

// Sostituisce `var(--x)` con il valore finale, perché --impact-* riusa i colori di stato
function resolve(theme: Theme, name: string): string {
  const value = theme[name] ?? '';
  const ref = /^var\(--([\w-]+)\)$/.exec(value);
  return ref ? resolve(theme, ref[1] as string) : value;
}

const [darkCss = '', lightCss = ''] = tokensCss.split('@media');
const dark = readVars(darkCss);
const light = { ...dark, ...readVars(lightCss) };

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_COLORS = [
  'text',
  'text-muted',
  'accent',
  'status-playing',
  'status-waiting',
  'status-starting',
  'status-stopped',
  'status-unreachable',
  'impact-high',
  'impact-medium',
  'impact-low',
];
const BACKGROUNDS = ['bg', 'surface', 'surface-raised'];

describe.each([
  ['scuro', dark],
  ['chiaro', light],
])('contrasto, tema %s', (_label, theme) => {
  it.each(TEXT_COLORS)('%s ha almeno 4,5:1 su sfondo, card e superficie rialzata', (color) => {
    for (const bg of BACKGROUNDS) {
      expect(contrast(resolve(theme, color), resolve(theme, bg))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('il testo sul colore d’accento ha almeno 4,5:1', () => {
    expect(contrast(resolve(theme, 'accent-on'), resolve(theme, 'accent'))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it.each(['outline', 'text-muted'])(
    'il bordo dei controlli (--%s) ha almeno 3:1 sulla card',
    (color) => {
      expect(contrast(resolve(theme, color), resolve(theme, 'surface'))).toBeGreaterThanOrEqual(3);
    },
  );

  it('la voce attiva del menu ha almeno 4,5:1 (testo su --secondary-container)', () => {
    expect(
      contrast(resolve(theme, 'on-secondary-container'), resolve(theme, 'secondary-container')),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

// `<meta name="theme-color">` di index.html vuole un colore scritto, non `var(--bg)`: è l'unica eccezione
// (D-93). I due valori li confronta con `--bg` tests/pwa-manifest.test.ts.
const withoutThemeColor = (text: string): string =>
  text.replace(/<meta name="theme-color"[^>]*>/g, '');

describe('colori scritti a mano', () => {
  it('compaiono solo in tokens.css', () => {
    const hardcoded = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\(/i;
    const offenders = listFiles(SRC)
      .filter((file) => /\.(css|html|ts)$/.test(file) && !file.endsWith('tokens.css'))
      .filter((file) => !file.endsWith('.spec.ts'))
      .filter((file) => hardcoded.test(withoutThemeColor(readFileSync(file, 'utf8'))));
    expect(offenders).toEqual([]);
  });
});

describe('misure dei testi (D-99)', () => {
  const declaration = /(?<![\w-])font(?:-size|-weight|-family)?\s*:\s*([^;}]+)/g;
  const allowed = /^(?:var\(--type-[\w-]+\)|inherit)$/;

  it('fuori da tokens.css si usano solo i ruoli --type-…', () => {
    const offenders = listFiles(SRC)
      .filter((file) => file.endsWith('.css') && !file.endsWith('tokens.css'))
      .flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(declaration)]
          .filter(([, value = '']) => !allowed.test(value.trim()))
          .map(([found]) => `${file}: ${found}`),
      );
    expect(offenders).toEqual([]);
  });

  it('il testo e i campi restano a 16 px: sotto, su iPhone, un campo ingrandisce la pagina', () => {
    expect(dark['type-body']).toMatch(/^400 1rem \//);
    const base = readFileSync(join(SRC, 'styles/base.css'), 'utf8');
    expect(base).toMatch(/input,\s*select,\s*textarea\s*\{\s*font:\s*var\(--type-body\);/);
  });
});
