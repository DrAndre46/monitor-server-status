import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Trattore che entra nella scheda «Stato» in «In gioco» e parcheggia in meno di 5 secondi (K, D-94).
 * È un disegno decorativo fatto per il sito: lo stato lo dicono già testo, icona e colore (P-08), quindi
 * gli screen reader lo ignorano. Si ferma da solo: così non serve un comando per metterlo in pausa.
 */
@Component({
  selector: 'app-tractor',
  templateUrl: './tractor.html',
  styleUrl: './tractor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
})
export class Tractor {}
