import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import type { CombatAction } from '../models/combat.model';
import { COMBAT_ID, combatFixture } from '../testing/combat.fixture';
import { CombatApiService } from './combat-api.service';

describe('CombatApiService', () => {
  let api: CombatApiService;
  let http: HttpTestingController;
  const endpoint = '/api/combats';
  const combatUrl = `${endpoint}/${COMBAT_ID}`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(CombatApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('creates one training encounter for all subscribers to the operation', async () => {
    const operation = api.createCombat();
    const first = firstValueFrom(operation);
    const second = firstValueFrom(operation);
    const request = http.expectOne({ method: 'POST', url: endpoint });
    expect(request.request.body).toStrictEqual({});
    const response = combatFixture();
    request.flush(response, { status: 201, statusText: 'Created' });
    await expect(first).resolves.toEqual(response);
    await expect(second).resolves.toEqual(response);
    await expect(firstValueFrom(operation)).resolves.toEqual(response);
  });

  it('reads the active combat afresh for each call and maps an empty 204 to null', async () => {
    const active = firstValueFrom(api.getActiveCombat());
    const request = http.expectOne({ method: 'GET', url: `${endpoint}/active` });
    expect(request.request.body).toBeNull();
    const response = combatFixture();
    request.flush(response);
    await expect(active).resolves.toEqual(response);

    const empty = firstValueFrom(api.getActiveCombat());
    const next = http.expectOne({ method: 'GET', url: `${endpoint}/active` });
    next.flush(null, { status: 204, statusText: 'No Content' });
    await expect(empty).resolves.toBeNull();
  });

  it('rejects a missing body on 200 instead of offering to start a new combat', async () => {
    const result = firstValueFrom(api.getActiveCombat());
    http.expectOne(`${endpoint}/active`).flush(null, { status: 200, statusText: 'OK' });
    await expect(result).rejects.toThrow();
  });

  it('only accepts a bodyless 204 on the active lookup', async () => {
    const operations = [
      api.getCombatById(COMBAT_ID),
      api.createCombat(),
      api.executeAction(COMBAT_ID, { expectedVersion: 0, action: { type: 'END_TURN' } }),
    ];
    for (const operation of operations) {
      const result = firstValueFrom(operation);
      http.expectOne(() => true).flush(null, { status: 204, statusText: 'No Content' });
      await expect(result).rejects.toThrow('Missing combat response');
    }
  });

  it('recovers the requested ID without a preliminary active lookup', async () => {
    const result = firstValueFrom(api.getCombatById(COMBAT_ID));
    const request = http.expectOne({ method: 'GET', url: combatUrl });
    expect(request.request.body).toBeNull();
    const response = combatFixture();
    request.flush(response);
    await expect(result).resolves.toEqual(response);
  });

  const decisions: CombatAction[] = [
    { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: ['e1'] },
    { type: 'USE_ABILITY', abilityId: 'arcane-blast', targetIds: [] },
    { type: 'USE_ABILITY', abilityId: 'self-ward', targetIds: [] },
    { type: 'END_TURN' },
  ];

  it.each(decisions)('sends only the confirmed version and intent for %o', async (action) => {
    const input = {
      expectedVersion: 12,
      action: { ...action, ability: { name: 'Test' }, actorId: 'p2', damage: 30, rolls: [20] },
      userId: 'test',
      snapshot: {},
    };
    const result = firstValueFrom(api.executeAction(COMBAT_ID, input));
    const request = http.expectOne({ method: 'POST', url: `${combatUrl}/actions` });
    expect(request.request.body).toStrictEqual({ expectedVersion: 12, action });
    const response = combatFixture({ version: 13 });
    request.flush(response);
    await expect(result).resolves.toEqual(response);
  });

  it('propagates status and code to each subscriber without retrying a failed POST', async () => {
    const operation = api.executeAction(COMBAT_ID, {
      expectedVersion: 0,
      action: { type: 'END_TURN' },
    });
    const result = firstValueFrom(operation);
    const request = http.expectOne({ method: 'POST', url: `${combatUrl}/actions` });
    const error = { code: 'COMBAT_VERSION_CONFLICT' };
    request.flush(error, { status: 409, statusText: 'Conflict' });
    await expect(result).rejects.toMatchObject({ status: 409, error });
    await expect(firstValueFrom(operation)).rejects.toMatchObject({ status: 409, error });
  });

  it('cancels the HTTP request when the last subscriber leaves', () => {
    const operation = api.getCombatById(COMBAT_ID);
    const first = operation.subscribe();
    const second = operation.subscribe();
    const request = http.expectOne(combatUrl);
    first.unsubscribe();
    expect(request.cancelled).toBe(false);
    second.unsubscribe();
    expect(request.cancelled).toBe(true);
  });
});
