import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { runFixture } from '../../testing/adventure.fixture';
import { AdventureResult } from './adventure-result';

describe('AdventureResult', () => {
  it.each([
    ['COMPLETED', 'Aventura completada', '2 de 2'],
    ['FAILED', 'Aventura fallida', '1 de 2'],
    ['ABANDONED', 'Aventura abandonada', '0 de 2'],
  ] as const)('reports %s and offers only the catalog link', (phase, heading, summary) => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AdventureResult);
    fixture.componentRef.setInput('run', runFixture(phase));
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('h2')?.textContent.trim()).toBe(heading);
    expect(page.textContent).toContain(summary);
    expect(page.querySelector('button')).toBeNull();
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/adventures');
  });
});
