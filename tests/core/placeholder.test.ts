import { describe, expect, it } from 'vitest';
import { placeholder } from '../../core/placeholder';

describe('placeholder', () => {
  it('toglie gli spazi ai lati del testo', () => {
    expect(placeholder('  core  ')).toBe('core');
  });
});
