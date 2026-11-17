import type { Impact } from '../../../../shared/api-types';
import type { ColorToken } from './chart-spec';

/**
 * Etichetta e colore di ogni impatto, dal più grave al meno grave (§9.5): li usano i due grafici del log
 * e i badge dei problemi più frequenti. Il colore non è mai l'unico indicatore: c'è sempre l'etichetta (P-08).
 */
export const IMPACTS: readonly {
  readonly impact: Impact;
  readonly label: string;
  readonly color: ColorToken;
}[] = [
  { impact: 'alto', label: 'Alto', color: '--impact-high' },
  { impact: 'medio', label: 'Medio', color: '--impact-medium' },
  { impact: 'basso', label: 'Basso', color: '--impact-low' },
];
