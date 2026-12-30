import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, type Observable, TimeoutError } from 'rxjs';
import {
  campaignFixture,
  detailFixture,
  summaryFixture,
  alarmFixture,
  checkpointFixture,
  historicalFixture,
  inactiveFixture,
  infirmaryFixture,
  lookoutsFixture,
  receiptFixture,
  rescueFixture,
  testimonyFixture,
} from '../testing/campaign.fixture';
import { campaignError, readError } from '../state/campaign-read-error';
import { CampaignContractError } from './campaign-response';
import { CampaignApiService } from './campaign-api.service';

const runs = '/api/campaign-runs';
const command = {
  campaignId: 'last-bell',
  contentVersion: '1.1.0',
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
  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  it.each(['catalog', 'list', 'detail'] as const)(
    'cancels a silent %s GET after 15 seconds and ignores late responses',
    (operation) => {
      vi.useFakeTimers();
      const next = vi.fn();
      const error = vi.fn();
      const read: Observable<unknown> =
        operation === 'detail' ? api.detail(created.campaignRunId) : api[operation]();
      read.subscribe({ next, error });
      const request = http.expectOne((req) => req.method === 'GET');
      vi.advanceTimersByTime(14999);
      expect(request.cancelled).toBe(false);
      vi.advanceTimersByTime(1);
      expect(error).toHaveBeenCalledExactlyOnceWith(expect.any(TimeoutError));
      expect(request.cancelled).toBe(true);
      expect(() => request.flush(detailFixture)).toThrow();
      expect(next).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('uses the catalog and reads fresh saved games without owner parameters', async () => {
    const catalog = firstValueFrom(api.catalog());
    const request = http.expectOne({ method: 'GET', url: '/api/campaigns' });
    expect(request.request.cache).toBe('no-store');
    request.flush([campaignFixture]);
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
    expect(request.request.timeout).toBe(15000);
    expect(request.request.headers.getAll('Idempotency-Key')).toEqual([key]);
    expect(request.request.body).toEqual(command);
    request.flush(created, {
      status,
      statusText: 'OK',
      headers: { Location: runs + '/' + created.campaignRunId },
    });
    await expect(result).resolves.toEqual([created, created]);
  });

  it.each([
    [202, created],
    [201, null],
    [200, { campaignRunId: 'invalid' }],
  ] as const)('leaves unconfirmed response %i pending', async (status, body) => {
    const result = firstValueFrom(api.create(command, crypto.randomUUID()));
    http.expectOne(runs).flush(body, {
      status,
      statusText: 'OK',
      headers: { Location: runs + '/' + created.campaignRunId },
    });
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
  it('requires the matching creation Location and exact response fields', async () => {
    for (const [headers, body] of [
      [undefined, created],
      [{ Location: runs + '/' + alarmFixture.campaignRunId }, created],
      [{ Location: runs + '/' + created.campaignRunId }, { ...created, replay: true }],
    ] as const) {
      const response = firstValueFrom(api.create(command, crypto.randomUUID()));
      http.expectOne(runs).flush(body, { headers });
      await expect(response).rejects.toBeInstanceOf(CampaignContractError);
    }
  });

  it('rejects wrapped lists, malformed summaries, duplicate IDs and invalid operational headers', async () => {
    for (const body of [
      { items: [] },
      [summaryFixture, summaryFixture],
      [{ ...summaryFixture, protagonist: null }],
      [{ ...summaryFixture, protagonist: { ...summaryFixture.protagonist, id: 'wrong' } }],
      [{ ...summaryFixture, version: 2147483648 }],
      [{ ...summaryFixture, outcome: 'won' }],
      [{ ...summaryFixture, status: 'ENDED', endedAt: null }],
      [{ ...summaryFixture, createdAt: '2026-02-29T00:00:00.000Z' }],
      [{ ...summaryFixture, updatedAt: '2026-01-01T00:00:00.000Z' }],
      [{ ...summaryFixture, narrative: null }],
    ]) {
      const response = firstValueFrom(api.list());
      http.expectOne(runs).flush(body);
      await expect(response).rejects.toBeInstanceOf(CampaignContractError);
    }
  });

  it('rejects internal catalog data, duplicate previews and malformed stats', async () => {
    const [hero] = campaignFixture.classes;
    for (const body of [
      { ...campaignFixture, graph: {} },
      { ...campaignFixture, classes: [hero, hero] },
      { ...campaignFixture, classes: [{ ...hero, maxHp: 0 }] },
      { ...campaignFixture, classes: [{ ...hero, resourceLimits: [] }] },
      { ...campaignFixture, classes: [{ ...hero, attributes: {} }] },
    ]) {
      const response = firstValueFrom(api.catalog());
      http.expectOne('/api/campaigns').flush([body]);
      await expect(response).rejects.toBeInstanceOf(CampaignContractError);
    }
  });

  it('accepts both editions, ordered scenes, passive details and recap gaps', async () => {
    for (const run of [
      detailFixture,
      historicalFixture,
      rescueFixture,
      alarmFixture,
      infirmaryFixture,
      testimonyFixture,
      lookoutsFixture,
      checkpointFixture,
      inactiveFixture,
      {
        ...inactiveFixture,
        status: 'ENDED',
        outcome: 'closed',
        endedAt: inactiveFixture.updatedAt,
      },
    ]) {
      const response = firstValueFrom(api.detail(run.campaignRunId.toUpperCase()));
      http.expectOne(runs + '/' + run.campaignRunId).flush(run);
      await expect(response).resolves.toStrictEqual(run);
    }
  });

  const scene = rescueFixture.narrative!;
  const [unlocked, blocked] = scene.choices;
  const [hero] = rescueFixture.party.characters;
  const members = (...characters: object[]) => ({ party: { ...rescueFixture.party, characters } });
  const sceneWith = (patch: object) => ({ narrative: { ...scene, ...patch } });
  const recap = (...revisions: number[]) =>
    sceneWith({ recap: revisions.map((versionAfter) => ({ versionAfter, text: 'Decisión' })) });

  it.each([
    { problem: 'missing narrative', patch: null },
    { problem: 'null in a narrative edition', patch: { narrative: null } },
    { problem: 'scene in the historical edition', patch: { contentVersion: '1.0.0' } },
    { problem: 'wrong campaign ID', patch: { campaignId: 'constructor' } },
    { problem: 'missing protagonist', patch: { currentProtagonistId: null } },
    {
      problem: 'another protagonist',
      patch: { currentProtagonistId: alarmFixture.currentProtagonistId },
    },
    { problem: 'protagonist in reserve', patch: members({ ...hero, partySlot: null }) },
    { problem: 'missing ordinal', patch: members({ ...hero, protagonistOrdinal: null }) },
    {
      problem: 'additional hero',
      patch: members(hero, { ...hero, id: alarmFixture.currentProtagonistId }),
    },
    { problem: 'unknown class', patch: members({ ...hero, classId: 'monk' }) },
    { problem: 'internal field', patch: sceneWith({ variables: {} }) },
    { problem: 'blank title', patch: sceneWith({ title: ' ' }) },
    { problem: 'unknown kind', patch: sceneWith({ kind: 'END' }) },
    { problem: 'invalid node', patch: sceneWith({ currentNodeId: 'flood--way' }) },
    { problem: 'overlong node', patch: sceneWith({ currentNodeId: 'a'.repeat(65) }) },
    { problem: 'empty paragraphs', patch: sceneWith({ paragraphs: [] }) },
    { problem: 'non-string paragraph', patch: sceneWith({ paragraphs: [42] }) },
    { problem: 'long paragraph', patch: sceneWith({ paragraphs: ['𐐀'.repeat(801)] }) },
    { problem: 'HTML in prose', patch: sceneWith({ paragraphs: ['<p>Texto</p>'] }) },
    { problem: 'duplicate option', patch: sceneWith({ choices: [unlocked, unlocked] }) },
    { problem: 'blank label', patch: sceneWith({ choices: [{ ...unlocked, label: '  ' }] }) },
    {
      problem: 'invalid option id',
      patch: sceneWith({ choices: [{ ...unlocked, choiceId: 'prototype' }] }),
    },
    {
      problem: 'destination exposed',
      patch: sceneWith({ choices: [{ ...unlocked, targetNodeId: 'where' }] }),
    },
    {
      problem: 'blocked without reason',
      patch: sceneWith({ choices: [unlocked, { ...blocked, blockedReason: ' ' }] }),
    },
    {
      problem: 'enabled with reason',
      patch: sceneWith({ choices: [{ ...unlocked, blockedReason: 'unexpected' }] }),
    },
    { problem: 'all choices blocked', patch: sceneWith({ choices: [blocked] }) },
    { problem: 'empty active scene', patch: sceneWith({ choices: [] }) },
    { problem: 'choices at checkpoint', patch: sceneWith({ kind: 'CHECKPOINT' }) },
    {
      problem: 'choices on closed run',
      patch: { status: 'ENDED', outcome: 'closed', endedAt: rescueFixture.updatedAt },
    },
    { problem: 'repeated recap version', patch: recap(2, 2) },
    { problem: 'descending recap', patch: recap(3, 2) },
    { problem: 'future recap', patch: recap(4) },
    { problem: 'zero recap revision', patch: recap(0) },
    {
      problem: 'extra recap field',
      patch: sceneWith({ recap: [{ ...scene.recap[0], choiceId: 'secret' }] }),
    },
  ])('rejects $problem before publishing the detail', async ({ patch }) => {
    const data = { ...rescueFixture, ...patch };
    if (patch === null) Reflect.deleteProperty(data, 'narrative');
    const response = firstValueFrom(api.detail(rescueFixture.campaignRunId));
    http.expectOne(runs + '/' + rescueFixture.campaignRunId).flush(data);
    await expect(response).rejects.toBeInstanceOf(CampaignContractError);
  });

  const id = rescueFixture.campaignRunId;
  const route = runs + '/' + id + '/decisions';
  const payload = { expectedVersion: 3, choiceId: 'aid-wounded' };

  it('issues a single strict decision POST per operation and accepts historical replay', async () => {
    const key = crypto.randomUUID();
    for (let i = 0; i < 2; i++) {
      const operation = api.decide(id, payload, key);
      const response = Promise.all([firstValueFrom(operation), firstValueFrom(operation)]);
      const req = http.expectOne({ method: 'POST', url: route });
      expect(req.request.timeout).toBe(15000);
      expect(req.request.cache).toBe('no-store');
      expect(req.request.headers.getAll('Idempotency-Key')).toStrictEqual([key]);
      expect(req.request.body).toStrictEqual({ expectedVersion: 3, choiceId: 'aid-wounded' });
      req.flush(receiptFixture);
      await expect(response).resolves.toStrictEqual([receiptFixture, receiptFixture]);
    }
  });

  it('accepts the upper INT4 step and the maximum length editorial id', async () => {
    const last = { expectedVersion: 2147483646, choiceId: 'a'.repeat(64) };
    const response = firstValueFrom(api.decide(id, last, crypto.randomUUID()));
    const receipt = {
      ...receiptFixture,
      versionBefore: last.expectedVersion,
      versionAfter: 2147483647,
      choiceId: last.choiceId,
    };
    http.expectOne(route).flush(receipt);
    await expect(response).resolves.toStrictEqual(receipt);
  });

  it('rejects extra or malformed decision fields before transport', async () => {
    for (const body of [
      { ...payload, nodeId: 'refuge' },
      { ...payload, choiceId: 'Aid' },
      { ...payload, expectedVersion: 2147483647 },
    ]) {
      await expect(
        firstValueFrom(api.decide(id, body, crypto.randomUUID())),
      ).rejects.toBeInstanceOf(CampaignContractError);
    }
    http.expectNone(route);
  });

  it.each([
    { problem: 'wrong status', patch: {}, status: 201 },
    { problem: 'missing body', patch: null, status: 200 },
    { problem: 'wrong run', patch: { campaignRunId: alarmFixture.campaignRunId }, status: 200 },
    { problem: 'invalid decision UUID', patch: { decisionId: 'invalid' }, status: 200 },
    { problem: 'unrelated choice', patch: { choiceId: 'hear-ferrywoman' }, status: 200 },
    { problem: 'extra key', patch: { requestKey: 'unexpected' }, status: 200 },
    {
      problem: 'different starting revision',
      patch: { versionBefore: 2, versionAfter: 3 },
      status: 200,
    },
    { problem: 'revision jump', patch: { versionAfter: 5 }, status: 200 },
    { problem: 'revision regression', patch: { versionAfter: 2 }, status: 200 },
    { problem: 'fractional revision', patch: { versionAfter: 4.5 }, status: 200 },
    {
      problem: 'date without milliseconds',
      patch: { committedAt: '2026-01-01T00:00:00Z' },
      status: 200,
    },
    {
      problem: 'invalid calendar date',
      patch: { committedAt: '2026-02-29T00:00:00.000Z' },
      status: 200,
    },
    {
      problem: 'non-UTC date',
      patch: { committedAt: '2026-01-01T00:00:00.000+01:00' },
      status: 200,
    },
  ])('does not confirm a decision receipt with $problem', async ({ patch, status }) => {
    const response = firstValueFrom(api.decide(id, payload, crypto.randomUUID()));
    http
      .expectOne(route)
      .flush(patch === null ? null : { ...receiptFixture, ...patch }, { status, statusText: 'OK' });
    await expect(response).rejects.toBeInstanceOf(CampaignContractError);
  });

  const operations = ['catalog', 'list', 'detail', 'create', 'decision'] as const;
  it.each([
    [400, 'INVALID_IDEMPOTENCY_KEY', ['create', 'decision']],
    [400, 'INVALID_CAMPAIGN_RUN_ID', ['detail', 'decision']],
    [400, 'INVALID_REQUEST', operations],
    [403, 'DEV_ACCESS_DISABLED', operations],
    [404, 'DEV_USER_NOT_FOUND', operations],
    [404, 'CAMPAIGN_RUN_NOT_FOUND', ['detail', 'decision']],
    [404, 'CAMPAIGN_NOT_FOUND', ['create']],
    [409, 'IDEMPOTENCY_KEY_REUSED', ['create', 'decision']],
    [409, 'CAMPAIGN_CONTENT_CHANGED', ['create']],
    [409, 'NARRATIVE_NOT_AVAILABLE', ['decision']],
    [409, 'CAMPAIGN_VERSION_CONFLICT', ['decision']],
    [409, 'CAMPAIGN_NOT_ACTIVE', ['decision']],
    [422, 'CLASS_NOT_AVAILABLE', ['create']],
    [422, 'CHOICE_NOT_AVAILABLE', ['decision']],
    [500, 'CAMPAIGN_STATE_INCONSISTENT', operations],
    [503, 'DATABASE_UNAVAILABLE', operations],
  ] as const)('accepts %i %s only on its own endpoints', (status, code, accepted) => {
    const message = 'Hidden details';
    const error = new HttpErrorResponse({ status, error: { code, message } });
    for (const operation of operations) {
      const applies = accepted.some((item) => item === operation);
      expect(campaignError(error, operation), operation).toEqual(applies ? { status, code } : null);
      const problem = readError(error, operation);
      expect(problem.message).not.toContain(message);
      if (!applies) expect(problem.retryable).toBe(true);
    }
  });

  it('distinguishes a public contract from an unrecognized proxy error', async () => {
    const code = 'CAMPAIGN_RUN_NOT_FOUND';
    const message = 'Message from the network';
    for (const body of [
      { code, message },
      { code },
      { code, message: ' ' },
      { code, message: 0 },
      { code: 'constructor', message },
      { code, message, header: 'private' },
      { code: 'INVALID_REQUEST', message },
      '<html>proxy</html>',
      null,
    ]) {
      const failure = firstValueFrom(api.detail(id)).catch((error: unknown) => error);
      http.expectOne(runs + '/' + id).flush(body, { status: 404, statusText: 'Missing' });
      const error = await failure;
      expect(campaignError(error, 'detail')).toEqual(
        typeof body === 'object' &&
          body?.message === message &&
          body.code === code &&
          !('header' in body)
          ? { status: 404, code }
          : null,
      );
      expect(readError(error, 'detail').message).not.toContain(message);
    }
  });
});
