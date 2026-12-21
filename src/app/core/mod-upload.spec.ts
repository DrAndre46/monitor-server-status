import { describe, expect, it } from 'vitest';
import { MOD_UPLOAD_MAX_BYTES } from '../../../shared/commands';
import { installedMod } from './mod-manage-store.testing';
import { nameProblem, nameProblemText, sizeProblem, sizeProblemText } from './mod-upload';

// Mod finte, nessun dato vero del server
const MODS = [installedMod('FS25_House.zip'), installedMod('FS25_Silver.zip', { active: false })];

describe('nameProblem', () => {
  it('un nome ammesso e libero non ha problemi', () => {
    expect(nameProblem('FS25_New.zip', MODS)).toBeNull();
    expect(nameProblem('FS25_New-2.v1.zip', MODS)).toBeNull();
    // 116 caratteri prima di «.zip» sono il massimo
    expect(nameProblem(`${'a'.repeat(116)}.zip`, MODS)).toBeNull();
  });

  it('spazi, cartelle, estensione diversa o nome troppo lungo non sono ammessi', () => {
    for (const name of [
      'FS25 New.zip',
      '../FS25_New.zip',
      'dir/FS25_New.zip',
      'FS25_New.rar',
      'FS25_New',
      '.zip',
      '',
      `${'a'.repeat(117)}.zip`,
    ]) {
      expect(nameProblem(name, MODS), name).toBe('invalid');
    }
  });

  it('un nome già presente è occupato, anche con le maiuscole diverse', () => {
    expect(nameProblem('FS25_House.zip', MODS)).toBe('taken');
    expect(nameProblem('fs25_house.zip', MODS)).toBe('taken');
    expect(nameProblem('FS25_SILVER.zip', MODS)).toBe('taken');
  });

  it('con l’elenco vuoto nessun nome è occupato', () => {
    expect(nameProblem('FS25_House.zip', [])).toBeNull();
  });
});

describe('sizeProblem', () => {
  it('un file vuoto non si carica', () => {
    expect(sizeProblem(0)).toBe('empty');
  });

  it('fino al limite di 1 GiB va bene, un byte in più no', () => {
    expect(sizeProblem(1)).toBeNull();
    expect(sizeProblem(MOD_UPLOAD_MAX_BYTES)).toBeNull();
    expect(sizeProblem(MOD_UPLOAD_MAX_BYTES + 1)).toBe('too-big');
  });
});

describe('testi dei problemi', () => {
  it('dicono cosa non va e cosa fare', () => {
    expect(nameProblemText('invalid')).toBe(
      'Il nome può avere solo lettere, cifre, _ - . e finire con .zip.',
    );
    expect(nameProblemText('taken')).toBe(
      'Sul server c’è già una mod con questo nome: eliminala da Gestisci o rinomina il file.',
    );
    expect(sizeProblemText('empty')).toBe('Il file è vuoto.');
    expect(sizeProblemText('too-big')).toBe(
      'Il file supera 1 GB: caricalo dal pannello di GIANTS.',
    );
  });
});
