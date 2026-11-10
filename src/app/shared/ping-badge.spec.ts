import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { StatusResponse } from '../../../shared/api-types';
import { PingBadge } from './ping-badge';

async function render(ping: StatusResponse['ping']): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(PingBadge);
  fixture.componentRef.setInput('ping', ping);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('PingBadge', () => {
  it('mostra i ms arrotondati e il badge TCP', async () => {
    const element = await render({ ms: 23.4, method: 'tcp' });

    expect(element.textContent?.replace(/\s+/g, ' ').trim()).toBe('23 ms TCP');
    expect(element.querySelector('.badge')?.getAttribute('title')).toContain('TCP');
  });

  it('indica quando la misura è il tempo di risposta del feed (R-13)', async () => {
    const element = await render({ ms: 41, method: 'feed' });

    expect(element.querySelector('.badge')?.textContent?.trim()).toBe('feed');
    expect(element.querySelector('.badge')?.getAttribute('title')).toContain('tempo di risposta');
  });

  it('senza ping mostra «—»', async () => {
    const element = await render(null);

    expect(element.textContent?.trim()).toBe('—');
    expect(element.querySelector('.badge')).toBeNull();
  });
});
