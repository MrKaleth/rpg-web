import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { partyFixture } from '../testing/party.fixture';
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

  it('propagates HTTP errors with their status and response body', async () => {
    const result = firstValueFrom(TestBed.inject(PartyApiService).getParty());
    const request = TestBed.inject(HttpTestingController).expectOne('/api/party');
    const error = { code: 'PARTY_NOT_FOUND' };
    request.flush(error, { status: 404, statusText: 'Not Found' });
    await expect(result).rejects.toMatchObject({ status: 404, error });
  });
});
