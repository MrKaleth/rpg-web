import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { characterFixture, partyFixture } from '../testing/party.fixture';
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
});
