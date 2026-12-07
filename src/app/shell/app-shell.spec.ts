import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusResponse } from '../../../shared/api-types';
import { Auth } from '../core/auth';
import { AppShell } from './app-shell';

// Pagina finta: qui conta solo la shell, non il contenuto delle pagine
@Component({
  selector: 'app-fake-page',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class FakePage {}

// Nel test le 4 rotte esistono tutte, così si prova la voce attiva anche per le pagine future
const ROUTES = [
  { path: '', pathMatch: 'full' as const, component: FakePage },
  { path: 'utenti', component: FakePage },
  { path: 'mod', component: FakePage },
  { path: 'log', component: FakePage },
];

const EXPECTED_ITEMS = [
  ['Home', '/', 'home'],
  ['Utenti online', '/utenti', 'users'],
  ['Mod', '/mod', 'mods'],
  ['Log', '/log', 'log'],
];

// jsdom non implementa showModal() e close() di <dialog>: li si imita come fa il browser,
// che con showModal() apre il dialog in modo modale e con close() lo chiude.
function fakeDialogMethods(dialog: HTMLDialogElement): void {
  dialog.showModal = vi.fn(() => {
    dialog.open = true;
  });
  dialog.close = vi.fn(() => {
    dialog.open = false;
  });
}

// Esc su un dialog modale: il browser emette "cancel" e, se nessuno lo annulla, chiude il dialog
function pressEscape(dialog: HTMLDialogElement): void {
  const cancel = new Event('cancel', { cancelable: true });
  dialog.dispatchEvent(cancel);
  if (!cancel.defaultPrevented) dialog.close();
}

// La finestra di jsdom è larga 1024 px: la larghezza si imposta a mano, poi si avvisa con "resize"
function resizeWindowTo(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

// Risposta finta di /api/status, controllata alle 21:22 nell'ora locale di chi lancia i test
const FAKE_STATUS: StatusResponse = {
  state: 'IN_ATTESA',
  checkedAt: new Date(2026, 10, 4, 21, 22).toISOString(),
  server: null,
  players: [],
  activeModCount: null,
  ping: null,
  startup: null,
  runningSince: null,
  notes: [],
  commandsEnabled: false,
};

function text(element: Element | null | undefined): string {
  return element?.textContent?.trim() ?? '';
}

function links(scope: Element | null): HTMLAnchorElement[] {
  return Array.from(scope?.querySelectorAll('a') ?? []);
}

function buttonByText(element: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(element.querySelectorAll('button')).find((b) => text(b) === label);
  if (button === undefined) throw new Error(`Pulsante «${label}» non trovato`);
  return button;
}

function buttonByLabel(element: HTMLElement, label: string): HTMLButtonElement {
  const button = element.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (button === null) throw new Error(`Pulsante «${label}» non trovato`);
  return button;
}

describe('AppShell', () => {
  const logout = vi.fn<() => Promise<void>>();
  let fixture: ComponentFixture<AppShell>;
  let element: HTMLElement;
  let dialog: HTMLDialogElement;
  const originalWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    Reflect.deleteProperty(document, 'visibilityState');
  });

  beforeEach(async () => {
    logout.mockReset();
    // Scheda visibile: lo StatusStore della shell chiede subito lo stato (T-11)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Auth, useValue: { logout } },
      ],
    });
    fixture = TestBed.createComponent(AppShell);
    element = fixture.nativeElement as HTMLElement;
    await navigate('/');
    const found = element.querySelector('dialog');
    if (found === null) throw new Error('Menu mobile non trovato');
    dialog = found;
    fakeDialogMethods(dialog);
  });

  async function navigate(url: string): Promise<void> {
    await TestBed.inject(Router).navigateByUrl(url);
    await fixture.whenStable();
  }

  // La sidebar fissa, quella visibile da 900 px in su; l'altra copia sta nel menu mobile
  function sidebar(): Element | null {
    return element.querySelector('.layout app-sidebar');
  }

  async function openMenu(): Promise<void> {
    buttonByLabel(element, 'Apri il menu').click();
    await fixture.whenStable();
  }

  it('mostra le 4 voci, ognuna con la sua icona e il suo indirizzo', () => {
    const items = links(sidebar()).map((a) => [
      text(a),
      a.getAttribute('href'),
      a.querySelector('svg')?.getAttribute('data-icon'),
    ]);

    expect(items).toEqual(EXPECTED_ITEMS);
  });

  it('il nome del sito sta dentro il nav, quindi dentro un landmark', () => {
    expect(text(sidebar()?.querySelector('nav .brand'))).toBe('FS25 Monitor');
  });

  it('evidenzia solo la voce della pagina aperta e ne mostra il titolo nella topbar', async () => {
    const cases: [url: string, label: string][] = [
      ['/', 'Home'],
      ['/utenti', 'Utenti online'],
      ['/mod', 'Mod'],
      ['/log?mod=FS25_Prova', 'Log'], // il filtro del Log (§9.1) non spegne la voce
    ];
    for (const [url, label] of cases) {
      await navigate(url);

      const active = links(sidebar()).filter((a) => a.classList.contains('active'));
      expect(active.map(text)).toEqual([label]);
      expect(active[0]?.getAttribute('aria-current')).toBe('page');
      expect(text(element.querySelector('h1'))).toBe(label);
    }
  });

  // jsdom non calcola il layout: si controllano le regole viste in browser. Il titolo non deve restare su una
  // riga con i puntini: a 360 px «Utenti online» diventava «Utenti…» (D-60), ma non deve nemmeno allargare la pagina
  it('il titolo della topbar può andare a capo invece di accorciarsi con i puntini (D-60)', async () => {
    await navigate('/utenti');
    const heading = element.querySelector('h1');
    expect(heading).not.toBeNull();

    const style = getComputedStyle(heading as Element);
    expect(style.whiteSpace).not.toBe('nowrap');
    expect(style.textOverflow).not.toBe('ellipsis');
    // Una parola lunga a capo da sola non allarga la pagina (R-06)
    expect(style.overflowWrap).toBe('anywhere');
  });

  // jsdom ignora le media query: vede le regole del telefono, che sono quelle di base. Altezza e area di
  // tocco vengono da .btn in base.css, che qui non si carica: si controllano nel browser (D-94)
  it('sul telefono i pulsanti a icona sono larghi 40 px ed «Esci» mostra solo l’icona, ma tiene il nome (D-94)', () => {
    const buttons = [
      element.querySelector('.menu-button'),
      element.querySelector('.refresh'),
      element.querySelector('.logout'),
      element.querySelector('.close-button'),
    ];

    for (const button of buttons) {
      expect(button).not.toBeNull();
      expect(getComputedStyle(button as Element).minWidth).toBe('40px');
    }
    const label = element.querySelector('.logout-label') as Element;
    expect(label.textContent?.trim()).toBe('Esci');
    expect(getComputedStyle(label).position).toBe('absolute');
  });

  it('il pulsante ☰ apre il menu mobile, modale, con le stesse voci', async () => {
    expect(dialog.open).toBe(false);

    await openMenu();

    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(true);
    expect(links(dialog).map((a) => a.getAttribute('href'))).toEqual(
      EXPECTED_ITEMS.map(([, href]) => href),
    );
  });

  it('scegliendo una voce il menu si chiude e si apre la pagina', async () => {
    await openMenu();

    const mod = links(dialog).find((a) => text(a) === 'Mod');
    mod?.click();
    await fixture.whenStable();

    expect(dialog.open).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/mod');
    expect(text(element.querySelector('h1'))).toBe('Mod');
  });

  it('il menu si chiude con Esc', async () => {
    await openMenu();

    pressEscape(dialog);

    expect(dialog.open).toBe(false);
  });

  it('il menu aperto si chiude se la finestra raggiunge i 900 px (la sidebar fissa torna visibile)', async () => {
    await openMenu();

    resizeWindowTo(900);

    expect(dialog.open).toBe(false);
  });

  it('il menu aperto resta aperto se la finestra resta sotto i 900 px', async () => {
    await openMenu();

    resizeWindowTo(899);

    expect(dialog.open).toBe(true);
    expect(dialog.close).not.toHaveBeenCalled();
  });

  it('toccando il velo accanto il menu si chiude (D-102)', async () => {
    await openMenu();
    // Il velo non è un elemento: un tocco lì arriva al <dialog> stesso
    dialog.click();

    expect(dialog.open).toBe(false);
  });

  it('toccando dentro il menu, fuori dalle voci, resta aperto', async () => {
    await openMenu();
    dialog.querySelector<HTMLElement>('app-sidebar')?.click();
    dialog.querySelector<HTMLElement>('.brand')?.click();

    expect(dialog.open).toBe(true);
    expect(dialog.close).not.toHaveBeenCalled();
  });

  it('aprendo il menu il focus va al pannello e non al ✕ (D-102)', async () => {
    await openMenu();
    const panel = dialog.querySelector('app-sidebar');

    expect(document.activeElement).toBe(panel);
    expect(panel?.getAttribute('tabindex')).toBe('-1');
  });

  it('il menu si chiude con il pulsante ✕', async () => {
    await openMenu();

    buttonByLabel(dialog, 'Chiudi il menu').click();
    await fixture.whenStable();

    expect(dialog.open).toBe(false);
  });

  it('"Esci" chiama il logout e resta disattivato finché la richiesta è in corso', async () => {
    let finish: () => void = () => undefined;
    logout.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));

    buttonByText(element, 'Esci').click();
    await fixture.whenStable();

    expect(logout).toHaveBeenCalledOnce();
    expect(buttonByText(element, 'Esci').disabled).toBe(true);

    buttonByText(element, 'Esci').click();
    expect(logout).toHaveBeenCalledOnce();

    finish();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(buttonByText(element, 'Esci').disabled).toBe(false);
    });
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });

  it('se l’uscita non riesce resta sulla pagina, mostra l’errore e "Esci" torna cliccabile', async () => {
    logout.mockRejectedValue(new Error('rete assente'));

    buttonByText(element, 'Esci').click();

    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(text(element.querySelector('[role="alert"]'))).toBe('Uscita non riuscita: riprova.');
    });
    expect(buttonByText(element, 'Esci').disabled).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  describe('topbar: freschezza dei dati (T-11)', () => {
    async function answerStatus(respond: (request: TestRequest) => void): Promise<void> {
      respond(TestBed.inject(HttpTestingController).expectOne('/api/status'));
      await fixture.whenStable();
    }

    function badge(): string {
      return text(element.querySelector('.bar app-freshness-badge'));
    }

    it('mostra l’ora dell’ultimo controllo e «Aggiorna ora» spento con i secondi mancanti', async () => {
      await answerStatus((request) => request.flush(FAKE_STATUS));

      expect(badge()).toBe('aggiornato alle 21:22');
      const refresh = buttonByLabel(element, 'Aggiorna ora: disponibile tra 60 s');
      // `aria-disabled` e non `disabled`: il pulsante resta raggiungibile con Tab e il focus non si perde (D-89)
      expect(refresh.getAttribute('aria-disabled')).toBe('true');
      expect(refresh.disabled).toBe(false);
      expect(text(refresh)).toBe('60 s');
    });

    it('prima della risposta dice «in aggiornamento…» e «Aggiorna ora» è spento', () => {
      expect(badge()).toBe('in aggiornamento…');
      expect(
        buttonByLabel(element, 'Aggiorna ora: disponibile tra 60 s').getAttribute('aria-disabled'),
      ).toBe('true');
    });

    it('se l’aggiornamento fallisce segna «non aggiornato» e mostra l’avviso in italiano', async () => {
      const message = 'Il feed del server non è raggiungibile.';
      await answerStatus((request) =>
        request.flush(
          { error: 'FEED_UNAVAILABLE', message },
          { status: 502, statusText: 'Bad Gateway' },
        ),
      );

      expect(badge()).toBe('non aggiornato');
      expect(text(element.querySelector('app-toast[role="status"] .message'))).toBe(message);
    });
  });
});
