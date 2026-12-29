import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { characterFixture, heroFixture, partyFixture } from '../testing/party.fixture';
import { PartyStore } from './party.store';

describe('PartyStore', () => {
  let store: PartyStore;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [PartyStore, provideHttpClient(), provideHttpClientTesting()],
    });
    store = TestBed.inject(PartyStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('starts idle and ignores repeated requests during a load', () => {
    expect(store.party()).toBeNull();
    expect(store.loading()).toBe(false);
    expect(store.error()).toBeNull();
    expect(store.activeCharacters()).toEqual([]);
    expect(store.reserveCharacters()).toEqual([]);
    http.expectNone('/api/party');

    store.loadParty();
    store.retry();
    expect(store.loading()).toBe(true);
    http.expectOne('/api/party').flush(partyFixture);
    expect(store.loading()).toBe(false);
    expect(store.party()).toEqual(partyFixture);
    expect(store.error()).toBeNull();
  });

  it('keeps slot zero active and preserves the server order in both lists', () => {
    const companion = {
      ...characterFixture,
      id: 'elf',
      name: 'Alba',
      isProtagonist: false,
      companionId: 'alba',
      partySlot: 2,
    };
    const reserves = [
      { ...companion, id: 'mage', name: 'Bela', companionId: 'bela', partySlot: null },
      { ...companion, id: 'bard', name: 'Ciro', companionId: 'ciro', partySlot: null },
    ];
    store.loadParty();
    http.expectOne('/api/party').flush({
      ...partyFixture,
      characters: [characterFixture, companion, ...reserves],
    });
    expect(store.activeCharacters()).toEqual([characterFixture, companion]);
    expect(store.reserveCharacters()).toEqual(reserves);
  });

  it.each([
    [404, 'DEV_USER_NOT_FOUND', 'DEV_USER_NOT_FOUND'],
    [404, 'PARTY_NOT_FOUND', 'PARTY_NOT_FOUND'],
    [403, 'DEV_ACCESS_DISABLED', 'DEV_ACCESS_DISABLED'],
    [503, 'DATABASE_UNAVAILABLE', 'DATABASE_UNAVAILABLE'],
    [500, 'PARTY_NOT_FOUND', 'UNAVAILABLE'],
    [404, 'UNKNOWN', 'UNAVAILABLE'],
  ] as const)('handles HTTP %i with code %s', (status, code, expected) => {
    store.loadParty();
    http.expectOne('/api/party').flush({ code }, { status, statusText: 'Failure' });
    expect(store.error()).toBe(expected);
    expect(store.party()).toBeNull();
    expect(store.loading()).toBe(false);
  });

  it('clears a network error when retrying and recovers without stale errors', () => {
    store.loadParty();
    http.expectOne('/api/party').error(new ProgressEvent('error'));
    expect(store.error()).toBe('UNAVAILABLE');

    store.retry();
    expect(store.error()).toBeNull();
    expect(store.loading()).toBe(true);
    http.expectOne('/api/party').flush(partyFixture);
    expect(store.error()).toBeNull();
    expect(store.loading()).toBe(false);
    expect(store.party()).toEqual(partyFixture);
  });

  it('invalidates in-flight reads from before a restoration, even if they arrive last', () => {
    store.loadParty();
    const old = http.expectOne('/api/party');
    store.refresh();
    store.loadParty();
    store.retry();
    expect(old.cancelled).toBe(true);
    const next = Object.freeze({
      ...partyFixture,
      gold: 113,
      characters: [heroFixture(2, 400, 'wizard')],
    });
    http.expectOne('/api/party').flush(next);
    expect(() => old.flush(partyFixture)).toThrow(/cancel/);
    expect(store.party()).toEqual(next);
    expect(store.error()).toBeNull();
    expect(store.loading()).toBe(false);
  });

  it('removes all previous balances during a refresh and on an empty response', () => {
    store.loadParty();
    http.expectOne('/api/party').flush(partyFixture);
    store.refresh();
    expect(store.loading()).toBe(true);
    expect(store.party()).toBeNull();
    expect(store.activeCharacters()).toEqual([]);
    http.expectOne('/api/party').flush(null, { status: 204, statusText: 'No Content' });
    expect(store.loading()).toBe(false);
    expect(store.error()).toBe('UNAVAILABLE');
    expect(store.party()).toBeNull();
  });

  it('cancels the pending request when the store is destroyed', () => {
    const injector = createEnvironmentInjector([PartyStore], TestBed.inject(EnvironmentInjector));
    injector.get(PartyStore).loadParty();
    const request = http.expectOne('/api/party');
    injector.destroy();
    expect(request.cancelled).toBe(true);
  });

  it('withdraws all profiles on invalid data and accepts only the confirmed retry', () => {
    const original = Object.freeze(heroFixture(1, 400, 'cleric'));
    const reserve = Object.freeze({
      ...heroFixture(1, 100, 'wizard'),
      id: 'reserve',
      partySlot: null,
      isProtagonist: false,
    });
    store.loadParty();
    http.expectOne('/api/party').flush({ ...partyFixture, characters: [original, reserve] });
    expect(store.activeCharacters()).toEqual([original]);
    expect(store.reserveCharacters()).toEqual([reserve]);
    store.refresh();
    expect(store.party()).toBeNull();
    expect(store.activeCharacters()).toEqual([]);
    expect(store.reserveCharacters()).toEqual([]);
    http.expectOne('/api/party').flush({
      ...partyFixture,
      characters: [original, { ...reserve, progression: null }],
    });
    expect(store.party()).toBeNull();
    expect(store.error()).toBe('UNAVAILABLE');
    expect(store.loading()).toBe(false);
    store.retry();
    store.retry();
    const upgraded = Object.freeze(heroFixture(2, 400, 'cleric'));
    const confirmed = Object.freeze({ ...partyFixture, characters: [upgraded, reserve] });
    http.expectOne({ method: 'GET', url: '/api/party' }).flush(confirmed);
    expect(store.party()).toEqual(confirmed);
    expect(store.activeCharacters()).toEqual([upgraded]);
    expect(store.reserveCharacters()).toEqual([reserve]);
    expect(store.error()).toBeNull();
    expect(original).toEqual(heroFixture(1, 400, 'cleric'));
  });
});
