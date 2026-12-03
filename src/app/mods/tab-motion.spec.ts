import { describe, expect, it } from 'vitest';
import { elasticSpan, emphasized, shouldCommit } from './tab-motion';

describe('conti dello scorrimento tra le schede (D-103)', () => {
  it('la curva «emphasized» parte da 0, arriva a 1 e sale sempre, quasi tutta nella prima metà', () => {
    const points = [0, 0.1, 0.25, 0.5, 0.75, 1].map(emphasized);

    expect(points[0]).toBe(0);
    expect(points.at(-1)).toBe(1);
    expect(points).toEqual([...points].sort((a, b) => a - b));
    expect(emphasized(0.5)).toBeGreaterThan(0.85);
    expect(emphasized(-1)).toBe(0);
    expect(emphasized(2)).toBe(1);
  });

  const LEFT = { left: 0, right: 40 };
  const RIGHT = { left: 100, right: 160 };

  it('la barra elastica parte e arriva sulle due schede', () => {
    expect(elasticSpan(LEFT, RIGHT, 0)).toEqual(LEFT);
    const end = elasticSpan(LEFT, RIGHT, 1);
    expect(end.left).toBeCloseTo(100);
    expect(end.right).toBeCloseTo(160);
  });

  it('a metà strada si allunga: il bordo davanti è più avanti, in tutti e due i versi', () => {
    const forward = elasticSpan(LEFT, RIGHT, 0.5);
    expect(forward.right).toBeGreaterThan(100);
    expect(forward.left).toBeLessThan(50);
    expect(forward.right - forward.left).toBeGreaterThan(60);

    const back = elasticSpan(RIGHT, LEFT, 0.5);
    expect(back.left).toBeLessThan(50);
    expect(back.right).toBeGreaterThan(100);
  });

  it('un passaggio oltre i limiti non porta la barra fuori dalle schede', () => {
    expect(elasticSpan(LEFT, RIGHT, -0.5)).toEqual(LEFT);
    expect(elasticSpan(LEFT, RIGHT, 1.5).right).toBeCloseTo(160);
  });

  it.each([
    ['oltre un terzo, da fermo', 0.4, 0, true],
    ['meno di un terzo, da fermo', 0.3, 0, false],
    ['un colpo veloce, anche corto', 0.1, 0.8, true],
    ['un colpo veloce appena accennato', 0.02, 0.8, false],
    ['oltre un terzo ma tornando indietro in fretta', 0.6, -0.8, false],
  ])('al rilascio: %s', (_case, progress, speed, expected) => {
    expect(shouldCommit(progress, speed)).toBe(expected);
  });
});
