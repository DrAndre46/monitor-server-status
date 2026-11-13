import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LogAnalysis } from '../../../shared/api-types';
import { Icon } from '../shared/icon';
import { Panel } from '../shared/panel';
import { SAVEGAME_NOT_READ, notAddedRows, plural } from './mod-view';

/**
 * Mod che il server ha trovato ma non ha aggiunto alla partita (R-32, 02-design.md §9.2), in due gruppi:
 * le scartate, di cui il log dice il motivo, e le non caricate, di cui non dice nulla. Le non caricate sono una
 * condizione normale (di solito mod nella cartella ma non scelte per la partita, 27 su 29 il 10/11): non sono
 * presentate come un problema e il gruppo parte chiuso. Se il salvataggio ha una di queste mod è un'anomalia:
 * il salvataggio la richiede e il server non la usa; il componente la segnala e apre il gruppo.
 */
@Component({
  selector: 'app-mod-discarded',
  imports: [Icon, Panel, RouterLink],
  templateUrl: './mod-discarded.html',
  styleUrls: ['./mod-list.css', './mod-discarded.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModDiscarded {
  readonly analysis = input.required<LogAnalysis>();

  protected readonly savegameNote = SAVEGAME_NOT_READ;
  protected readonly discarded = computed(() => notAddedRows(this.analysis(), 'scartata'));
  protected readonly notLoaded = computed(() => notAddedRows(this.analysis(), 'non-caricata'));

  // Mod che il salvataggio ha e il server non usa (R-32); con il salvataggio non letto `inSavegame` è `null`, quindi 0
  protected readonly inSavegameCount = computed(
    () =>
      [...this.discarded(), ...this.notLoaded()].filter((row) => row.inSavegame === true).length,
  );
  // Le anomalie stanno nelle non caricate chiuse: il gruppo si apre da solo, così non restano nascoste
  protected readonly openNotLoaded = computed(() =>
    this.notLoaded().some((row) => row.inSavegame === true),
  );

  protected readonly summary = computed(
    () =>
      `${plural(this.discarded().length, 'scartata', 'scartate')} · ` +
      plural(this.notLoaded().length, 'non caricata', 'non caricate'),
  );

  protected readonly anomalyText = computed(() => {
    const count = this.inSavegameCount();
    return count === 1
      ? '1 mod è nel salvataggio ma il server non l’ha aggiunta: il salvataggio la richiede, il server non la usa.'
      : `${count} mod sono nel salvataggio ma il server non le ha aggiunte: il salvataggio le richiede, il server non le usa.`;
  });
}
