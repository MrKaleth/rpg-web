import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { characterFixture, heroFixture, partyFixture } from '../testing/party.fixture';
import { PartyApiService } from './party-api.service';

describe('PartyApiService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('requests the current party without sending a user or party identifier', async () => {
    const result = firstValueFrom(TestBed.inject(PartyApiService).getParty());
    const request = TestBed.inject(HttpTestingController).expectOne({
      method: 'GET',
      url: '/api/party',
    });
    expect(request.request.body).toBeNull();
    expect(request.request.cache).toBe('no-store');
    expect(request.request.headers.has('X-User-Id')).toBe(false);
    request.flush(partyFixture);
    await expect(result).resolves.toEqual(partyFixture);
  });

  it('shares one HTTP read across observers but always makes a fresh request on the next call', async () => {
    const api = TestBed.inject(PartyApiService);
    const http = TestBed.inject(HttpTestingController);
    const first = api.getParty();
    const observers = [firstValueFrom(first), firstValueFrom(first)];
    http.expectOne({ method: 'GET', url: '/api/party' }).flush(partyFixture);
    await expect(Promise.all(observers)).resolves.toEqual([partyFixture, partyFixture]);

    const updated = { ...partyFixture, gold: 198 };
    const next = firstValueFrom(api.getParty());
    http.expectOne({ method: 'GET', url: '/api/party' }).flush(updated);
    await expect(next).resolves.toEqual(updated);
  });

  it('propagates HTTP errors with their status and response body', async () => {
    const result = firstValueFrom(TestBed.inject(PartyApiService).getParty());
    const request = TestBed.inject(HttpTestingController).expectOne('/api/party');
    const error = { code: 'PARTY_NOT_FOUND' };
    request.flush(error, { status: 404, statusText: 'Not Found' });
    await expect(result).rejects.toMatchObject({ status: 404, error });
  });

  it.each([-1, 0.1, Number.MAX_SAFE_INTEGER + 1, '100', null, undefined])(
    'rejects invalid balances (%s) in gold or individual experience',
    async (value) => {
      const api = TestBed.inject(PartyApiService);
      const http = TestBed.inject(HttpTestingController);
      for (const invalid of [
        { ...partyFixture, gold: value },
        {
          ...partyFixture,
          characters: [characterFixture, { ...characterFixture, id: 'elf', experience: value }],
        },
      ]) {
        const result = firstValueFrom(api.getParty());
        http.expectOne('/api/party').flush(invalid);
        await expect(result).rejects.toThrow('Invalid party balances');
      }
    },
  );

  it.each([
    [1, 0],
    [1, 100],
    [1, 200],
    [1, 299],
    [1, 300],
    [1, 400],
    [2, 300],
    [2, 400],
    [2, 900],
    [2, 2_147_483_647],
  ] as const)(
    'accepts applied level %i with %i XP without changing the server profile',
    async (level, experience) => {
      const party = Object.freeze({
        ...partyFixture,
        characters: [Object.freeze(heroFixture(level, experience, 'cleric'))],
      });
      const result = firstValueFrom(TestBed.inject(PartyApiService).getParty());
      TestBed.inject(HttpTestingController).expectOne('/api/party').flush(party);
      await expect(result).resolves.toEqual(party);
    },
  );

  it('accepts a different cap, thresholds and class capacities from the server', async () => {
    const party = {
      ...partyFixture,
      characters: [
        {
          ...characterFixture,
          level: 3,
          experience: 625,
          maxHp: 52,
          classId: 'scholar',
          resourceLimits: { spell_slot_1: 5, inspiration: 1 },
          progression: {
            levelCap: 8,
            isAtLevelCap: false,
            currentLevelExperience: 500,
            nextLevelExperience: 750,
            experienceToNextLevel: 125,
          },
        },
      ],
    };
    const result = firstValueFrom(TestBed.inject(PartyApiService).getParty());
    TestBed.inject(HttpTestingController).expectOne('/api/party').flush(party);
    await expect(result).resolves.toEqual(party);
  });

  const hero = heroFixture(1, 200, 'wizard');
  const capped = heroFixture(2, 300);
  it.each([
    { level: 0 },
    { level: 1.5 },
    { level: 3 },
    { maxHp: 0 },
    { maxHp: 12.5 },
    { maxHp: '35' },
    { attributes: null },
    { attributes: { ...hero.attributes, strength: 0 } },
    { resourceLimits: undefined },
    { resourceLimits: null },
    { resourceLimits: [] },
    { resourceLimits: { spell_slot_1: -1 } },
    { resourceLimits: { spell_slot_1: 1.5 } },
    { resourceLimits: { spell_slot_1: '2' } },
    { resourceLimits: { '': 1 } },
    { progression: null },
    { progression: undefined },
    { progression: { ...hero.progression, levelCap: 1 } },
    { progression: { ...hero.progression, levelCap: 1.5 } },
    { progression: { ...hero.progression, isAtLevelCap: 'false' } },
    { progression: { ...hero.progression, currentLevelExperience: -1 } },
    { progression: { ...hero.progression, currentLevelExperience: 201 } },
    { progression: { ...hero.progression, nextLevelExperience: null } },
    { progression: { ...hero.progression, nextLevelExperience: 0, experienceToNextLevel: 0 } },
    { progression: { ...hero.progression, experienceToNextLevel: null } },
    { progression: { ...hero.progression, experienceToNextLevel: 99 } },
    { ...capped, experience: 299 },
    { ...capped, progression: { ...capped.progression, nextLevelExperience: 900 } },
    { ...capped, progression: { ...capped.progression, experienceToNextLevel: 0 } },
  ])('rejects an incoherent character in the group (%j)', async (patch) => {
    const result = firstValueFrom(TestBed.inject(PartyApiService).getParty());
    TestBed.inject(HttpTestingController)
      .expectOne('/api/party')
      .flush({
        ...partyFixture,
        characters: [characterFixture, { ...hero, ...patch, id: 'elf', partySlot: 1 }],
      });
    await expect(result).rejects.toThrow('Invalid party response');
  });
});
