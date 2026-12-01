// Manifest web app e icone per installare il sito sul telefono (D-93).
// Si leggono i file veri: se qualcuno rinomina un'icona o cambia un percorso, il test diventa rosso.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}
interface Manifest {
  id: string;
  name: string;
  short_name: string;
  lang: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: ManifestIcon[];
}

const root = new URL('../', import.meta.url);
const path = (relative: string): string => fileURLToPath(new URL(relative, root));
const read = (relative: string): string => readFileSync(path(relative), 'utf8');

const manifest = JSON.parse(read('public/manifest.webmanifest')) as Manifest;
const indexHtml = read('src/index.html');
const vercel = JSON.parse(read('vercel.json')) as Record<string, unknown>;
const angular = JSON.parse(read('angular.json')) as {
  projects: Record<string, { architect: { build: { options: { assets?: unknown[] } } } }>;
};

/** Il file `/icons/x.png` del manifest sta in `public/icons/x.png`: Angular lo copia nella radice del sito. */
const publicFile = (url: string): string => `public${url}`;

/** Larghezza e altezza di un PNG: stanno nel primo blocco (IHDR), ai byte 16-23. */
function pngSize(file: string): string {
  const bytes = readFileSync(path(file));
  const signature = bytes.subarray(0, 8).toString('hex');
  expect(signature, `${file} non è un PNG`).toBe('89504e470d0a1a0a');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe('manifest: campi che il browser richiede per installare il sito', () => {
  it('ha nome, avvio dalla radice e finestra senza barra del browser', () => {
    expect(manifest.name).toBe('FS25 Monitor');
    expect(manifest.short_name).toBe('FS25 Monitor');
    expect(manifest.short_name.length).toBeLessThanOrEqual(12); // oltre, la scritta sotto l'icona si taglia
    expect(manifest.lang).toBe('it'); // P-08: interfaccia in italiano
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.id).toBe('/');
    expect(manifest.display).toBe('standalone');
  });

  it('usa i colori del tema scuro di tokens.css (--bg), la base del sito (D-32)', () => {
    const tokens = read('src/styles/tokens.css');
    const bg = /--bg:\s*(#[0-9a-f]{6})/i.exec(tokens)?.[1];
    expect(bg).toBeTruthy();
    expect(manifest.background_color).toBe(bg);
    expect(manifest.theme_color).toBe(bg);
  });
});

describe('manifest: icone', () => {
  it('ogni icona è un PNG dello stesso sito, esiste in public/ e ha la dimensione dichiarata', () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src, icon.src).toMatch(/^\/icons\/[\w-]+\.png$/); // niente indirizzi esterni (CSP, P-04)
      expect(icon.type).toBe('image/png');
      expect(existsSync(path(publicFile(icon.src))), icon.src).toBe(true);
      expect(pngSize(publicFile(icon.src)), icon.src).toBe(icon.sizes);
    }
  });

  it('ha 192 e 512 px per uso normale e una 512 px maskable (Android la ritaglia a suo modo)', () => {
    const find = (size: string, purpose: string): ManifestIcon | undefined =>
      manifest.icons.find((i) => i.sizes === size && (i.purpose ?? 'any') === purpose);
    expect(find('192x192', 'any')).toBeDefined();
    expect(find('512x512', 'any')).toBeDefined();
    expect(find('512x512', 'maskable')).toBeDefined();
  });

  it("l'icona per iOS è un PNG 180x180 e le SVG di partenza stanno accanto ai PNG", () => {
    expect(pngSize('public/icons/apple-touch-icon.png')).toBe('180x180');
    expect(existsSync(path('public/icons/icon.svg'))).toBe(true);
    expect(existsSync(path('public/icons/icon-maskable.svg'))).toBe(true);
  });
});

describe('index.html: collega manifest e icone', () => {
  it('punta al manifest e alle icone con percorsi del sito, senza indirizzi esterni', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest"');
    expect(indexHtml).toContain('rel="apple-touch-icon" href="/icons/apple-touch-icon.png"');
    expect(indexHtml).toContain('href="/icons/icon.svg"');
    // Ogni file citato da un link esiste in public/
    for (const [, href] of indexHtml.matchAll(/<link[^>]+href="(\/(?:icons\/|manifest)[^"]+)"/g)) {
      expect(existsSync(path(`public${href}`)), href).toBe(true);
    }
    expect(/https?:\/\//.test(indexHtml)).toBe(false);
  });

  it('manda il manifest con i cookie, così si legge anche sulle Preview protette da Vercel', () => {
    expect(indexHtml).toMatch(/rel="manifest"[^>]*crossorigin="use-credentials"/);
  });

  it('ha un theme-color per il tema chiaro e uno per lo scuro, coerenti con tokens.css', () => {
    const tokens = read('src/styles/tokens.css');
    const dark = /--bg:\s*(#[0-9a-f]{6})/i.exec(tokens)?.[1];
    const light = /prefers-color-scheme: light\)[\s\S]*?--bg:\s*(#[0-9a-f]{6})/i.exec(tokens)?.[1];
    expect(indexHtml).toContain(`content="${dark}" media="(prefers-color-scheme: dark)"`);
    expect(indexHtml).toContain(`content="${light}" media="(prefers-color-scheme: light)"`);
  });
});

describe('build e routing: manifest e icone si servono senza login', () => {
  it('angular.json copia public/ nella radice del sito', () => {
    const options = angular.projects['fs25-monitor']?.architect.build.options;
    expect(options?.assets).toContainEqual({ glob: '**/*', input: 'public' });
  });

  it('nessun redirect, route o middleware di Vercel può mettere i file statici dietro il login', () => {
    // Il login protegge le API (401) e la guardia di Angular nel browser, non i file statici (D-02, P-05):
    // manifest e icone sono pubblici, come il resto della cartella dei file statici. Le `rewrites`
    // non servono controllarle: Vercel serve prima il file, se esiste.
    expect(vercel['redirects']).toBeUndefined();
    expect(vercel['routes']).toBeUndefined();
    for (const file of [
      'middleware.ts',
      'middleware.js',
      'src/middleware.ts',
      'src/middleware.js',
    ]) {
      expect(existsSync(path(file)), file).toBe(false);
    }
  });

  it('manifest e icone non stanno sotto /api/, che ha i propri header e la sessione obbligatoria', () => {
    for (const icon of manifest.icons) expect(icon.src.startsWith('/api/')).toBe(false);
  });
});
