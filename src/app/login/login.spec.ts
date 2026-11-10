import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth, type LoginResult } from '../core/auth';
import { Login } from './login';

// Valori finti: nei test non compare nessuna credenziale vera
const FAKE_USER = 'utente-finto';
const FAKE_PASSWORD = 'password-finta-123';

describe('Login', () => {
  const login = vi.fn<(username: string, password: string) => Promise<LoginResult>>();
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    login.mockReset();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Auth, useValue: { login } }],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  async function render(): Promise<ComponentFixture<Login>> {
    const fixture = TestBed.createComponent(Login);
    await fixture.whenStable();
    return fixture;
  }

  function root(fixture: ComponentFixture<Login>): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function field(element: HTMLElement, id: string): HTMLInputElement {
    const input = element.querySelector<HTMLInputElement>(`#${id}`);
    if (input === null) throw new Error(`Campo #${id} non trovato`);
    return input;
  }

  function type(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  async function submit(
    fixture: ComponentFixture<Login>,
    user = FAKE_USER,
    password = FAKE_PASSWORD,
  ): Promise<void> {
    const element = root(fixture);
    type(field(element, 'username'), user);
    type(field(element, 'password'), password);
    // Come in un browser, l'utente digita e solo dopo preme "Accedi": il template si aggiorna in mezzo
    await fixture.whenStable();
    element.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
  }

  it('ha i campi con l’etichetta collegata', async () => {
    const element = root(await render());

    for (const [id, text] of [
      ['username', 'Utente'],
      ['password', 'Password'],
    ] as const) {
      const label = element.querySelector(`label[for="${id}"]`);
      expect(label?.textContent).toContain(text);
      expect(field(element, id)).toBeTruthy();
    }
    expect(field(element, 'password').type).toBe('password');
  });

  it('con un login riuscito invia le credenziali digitate e va alla Home', async () => {
    login.mockResolvedValue({ ok: true });
    const fixture = await render();

    await submit(fixture);

    expect(login).toHaveBeenCalledWith(FAKE_USER, FAKE_PASSWORD);
    expect(navigate).toHaveBeenCalledWith('/');
    expect(root(fixture).querySelector('[role="alert"]')).toBeNull();
  });

  it('con credenziali errate mostra l’errore, svuota la password e tiene l’utente', async () => {
    login.mockResolvedValue({ ok: false, message: 'Credenziali non valide' });
    const fixture = await render();

    await submit(fixture);

    const element = root(fixture);
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Credenziali non valide',
    );
    expect(field(element, 'password').value).toBe('');
    expect(field(element, 'username').value).toBe(FAKE_USER);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('con un campo vuoto mostra l’errore senza contattare il server', async () => {
    const fixture = await render();

    await submit(fixture, FAKE_USER, '');

    expect(login).not.toHaveBeenCalled();
    expect(root(fixture).querySelector('[role="alert"]')?.textContent).toContain(
      'Inserisci utente e password',
    );
  });

  it('blocca l’invio nativo del modulo, così la password non finisce nell’indirizzo', async () => {
    login.mockResolvedValue({ ok: true });
    const fixture = await render();
    const element = root(fixture);
    type(field(element, 'username'), FAKE_USER);
    type(field(element, 'password'), FAKE_PASSWORD);
    await fixture.whenStable();

    // Senza preventDefault il browser ricaricherebbe la pagina con i campi nell'indirizzo (GET)
    const event = new Event('submit', { cancelable: true });
    element.querySelector('form')?.dispatchEvent(event);
    await fixture.whenStable();

    expect(event.defaultPrevented).toBe(true);
  });

  it('durante l’accesso disabilita il pulsante e ignora un secondo invio', async () => {
    let finish: (result: LoginResult) => void = () => undefined;
    login.mockReturnValue(new Promise<LoginResult>((resolve) => (finish = resolve)));
    const fixture = await render();

    await submit(fixture);
    const button = root(fixture).querySelector('button');
    expect(button?.disabled).toBe(true);
    expect(button?.textContent).toContain('Accesso in corso');

    await submit(fixture);
    expect(login).toHaveBeenCalledTimes(1);

    finish({ ok: true });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root(fixture).querySelector('button')?.disabled).toBe(false);
    });
  });

  it('cancella l’errore precedente al nuovo tentativo', async () => {
    login.mockResolvedValueOnce({ ok: false, message: 'Credenziali non valide' });
    login.mockReturnValueOnce(new Promise<LoginResult>(() => undefined));
    const fixture = await render();

    await submit(fixture);
    expect(root(fixture).querySelector('[role="alert"]')).not.toBeNull();

    await submit(fixture);
    expect(root(fixture).querySelector('[role="alert"]')).toBeNull();
  });
});
