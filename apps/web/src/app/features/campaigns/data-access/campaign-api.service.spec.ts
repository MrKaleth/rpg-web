import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { campaignFixture, detailFixture, summaryFixture } from '../testing/campaign.fixture';
import { CampaignApiService } from './campaign-api.service';

const runs = '/api/campaign-runs';
const command = {
  campaignId: 'last-bell',
  contentVersion: '1.0.0',
  protagonist: { name: 'Darío', classId: 'fighter' },
} as const;
const created = { campaignRunId: detailFixture.campaignRunId };

describe('CampaignApiService', () => {
  let api: CampaignApiService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(CampaignApiService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('uses the catalog and reads fresh saved games without owner parameters', async () => {
    const catalog = firstValueFrom(api.catalog());
    http.expectOne({ method: 'GET', url: '/api/campaigns' }).flush([campaignFixture]);
    await expect(catalog).resolves.toEqual([campaignFixture]);
    for (const data of [[], [summaryFixture]]) {
      const result = firstValueFrom(api.list());
      const request = http.expectOne({ method: 'GET', url: runs });
      expect(request.request.cache).toBe('no-store');
      request.flush(data);
      await expect(result).resolves.toEqual(data);
    }
  });

  it('shares a single detail read and rejects a different run id or invalid character', async () => {
    for (const data of [
      detailFixture,
      { ...detailFixture, campaignRunId: crypto.randomUUID() },
      { ...detailFixture, party: { characters: [{}] } },
    ]) {
      const read = api.detail(created.campaignRunId);
      const result = Promise.all([firstValueFrom(read), firstValueFrom(read)]);
      const request = http.expectOne({ method: 'GET', url: runs + '/' + created.campaignRunId });
      expect(request.request.cache).toBe('no-store');
      request.flush(data);
      if (data === detailFixture) await expect(result).resolves.toEqual([data, data]);
      else await expect(result).rejects.toThrow();
    }
  });

  it.each([201, 200])('posts once with the exact key and returns the id on %i', async (status) => {
    const key = crypto.randomUUID();
    const operation = api.create(command, key);
    const result = Promise.all([firstValueFrom(operation), firstValueFrom(operation)]);
    const request = http.expectOne({ method: 'POST', url: runs });
    expect(request.request.headers.getAll('Idempotency-Key')).toEqual([key]);
    expect(request.request.body).toEqual(command);
    request.flush(created, { status, statusText: 'OK' });
    await expect(result).resolves.toEqual([created, created]);
  });

  it.each([
    [202, created],
    [201, null],
    [200, { campaignRunId: 'invalid' }],
  ] as const)('leaves unconfirmed response %i pending', async (status, body) => {
    const result = firstValueFrom(api.create(command, crypto.randomUUID()));
    http.expectOne(runs).flush(body, { status, statusText: 'OK' });
    await expect(result).rejects.toThrow();
  });

  it('rejects invalid classes in the catalog', async () => {
    const result = firstValueFrom(api.catalog());
    http
      .expectOne('/api/campaigns')
      .flush([
        { ...campaignFixture, classes: [{ ...campaignFixture.classes[0], classId: 'unknown' }] },
      ]);
    await expect(result).rejects.toThrow();
  });
});
