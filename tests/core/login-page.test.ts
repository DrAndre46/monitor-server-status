// Pagina di accesso di GIANTS (V-11, D-80): la riconosce il campo password, e non un testo che ne parla.
import { describe, expect, it } from 'vitest';
import { isLoginPage } from '../../core/giants/login-page';

describe('isLoginPage', () => {
  it.each([
    '<input type="password" name="pw">',
    "<input class='x' type='password'>",
    '<INPUT TYPE=password>',
    '<input id="a" name="password" type="text">',
  ])('riconosce il campo password: %s', (html) => {
    expect(isLoginPage(`<html><form>${html}</form></html>`)).toBe(true);
  });

  it.each([
    '<input type="text" name="username">',
    '<input type="text" name="game_password">',
    '<p>password: type="password"</p>',
    '',
  ])('non scambia altro per la pagina di accesso: %s', (html) => {
    expect(isLoginPage(html)).toBe(false);
  });
});
