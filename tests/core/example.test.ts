import { sum } from '../../core/example';

describe('core/example', () => {
  it('somma due numeri', () => {
    expect(sum(2, 3)).toBe(5);
  });
});
