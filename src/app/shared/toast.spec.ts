import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_DURATION_MS, Toast, type ToastNotice } from './toast';

describe('Toast', () => {
  let fixture: ComponentFixture<Toast>;
  let element: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    fixture = TestBed.createComponent(Toast);
    element = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  // detectChanges() e non whenStable(): con i timer finti whenStable aspetterebbe per sempre
  function show(notice: ToastNotice | null): void {
    fixture.componentRef.setInput('notice', notice);
    fixture.detectChanges();
  }

  function advance(ms: number): void {
    vi.advanceTimersByTime(ms);
    fixture.detectChanges();
  }

  function message(): string | null {
    return element.querySelector('.message')?.textContent?.trim() ?? null;
  }

  function closeButton(): HTMLButtonElement | null {
    return element.querySelector('button[aria-label="Chiudi l’avviso"]');
  }

  it('senza avviso non mostra nulla, ma la regione role="status" c’è già', () => {
    expect(element.getAttribute('role')).toBe('status');
    expect(element.querySelector('.toast')).toBeNull();
  });

  it('mostra il messaggio con l’icona di avviso e il pulsante ✕', () => {
    show({ message: 'Il feed del server non è raggiungibile.' });

    expect(message()).toBe('Il feed del server non è raggiungibile.');
    expect(element.querySelector('svg[data-icon="alert"]')).not.toBeNull();
    expect(closeButton()).not.toBeNull();
  });

  // Gli altri test contano i millisecondi con la costante: questo fissa il valore deciso in D-55
  it('dura 8 s', () => {
    expect(TOAST_DURATION_MS).toBe(8000);
  });

  it('si chiude da solo dopo 8 s', () => {
    show({ message: 'Errore interno: riprova più tardi.' });

    advance(TOAST_DURATION_MS - 1);
    expect(message()).not.toBeNull();

    advance(1);
    expect(element.querySelector('.toast')).toBeNull();
  });

  it('si chiude con ✕', () => {
    show({ message: 'Errore interno: riprova più tardi.' });

    closeButton()?.click();
    fixture.detectChanges();

    expect(element.querySelector('.toast')).toBeNull();
  });

  it('un nuovo avviso con lo stesso testo ricompare e ha di nuovo 8 s', () => {
    const text = 'Errore interno: riprova più tardi.';
    show({ message: text });
    advance(TOAST_DURATION_MS);
    expect(message()).toBeNull();

    show({ message: text });
    expect(message()).toBe(text);

    advance(TOAST_DURATION_MS - 1);
    expect(message()).toBe(text);
  });

  it('un avviso che arriva prima della chiusura fa ripartire gli 8 s', () => {
    show({ message: 'Primo errore' });
    advance(5000);

    show({ message: 'Secondo errore' });
    advance(5000);

    expect(message()).toBe('Secondo errore');
    advance(TOAST_DURATION_MS - 5000);
    expect(message()).toBeNull();
  });

  describe('focus alla chiusura', () => {
    let before: HTMLButtonElement;
    let elsewhere: HTMLButtonElement;

    // Due pulsanti fuori dal Toast, come «Esci» e un altro elemento della pagina
    beforeEach(() => {
      before = document.createElement('button');
      elsewhere = document.createElement('button');
      document.body.append(before, elsewhere);
    });

    afterEach(() => {
      before.remove();
      elsewhere.remove();
    });

    // Come chi arriva sul ✕ con Tab: il focus parte da `before` ed entra nel Toast
    function tabIntoToast(): void {
      show({ message: 'Errore interno: riprova più tardi.' });
      before.focus();
      closeButton()?.focus();
    }

    it('chiudendo con ✕ torna all’elemento che lo aveva prima', () => {
      tabIntoToast();

      closeButton()?.click();
      fixture.detectChanges();

      expect(document.activeElement).toBe(before);
    });

    it('se si chiude da solo con il focus sul ✕ torna all’elemento che lo aveva prima', () => {
      tabIntoToast();

      advance(TOAST_DURATION_MS);

      expect(element.querySelector('.toast')).toBeNull();
      expect(document.activeElement).toBe(before);
    });

    it('se il focus è già altrove non lo sposta', () => {
      tabIntoToast();
      elsewhere.focus();

      advance(TOAST_DURATION_MS);

      expect(document.activeElement).toBe(elsewhere);
    });
  });

  it('se l’avviso torna vuoto (aggiornamento riuscito) sparisce subito', () => {
    show({ message: 'Errore interno: riprova più tardi.' });

    show(null);

    expect(element.querySelector('.toast')).toBeNull();
  });
});
