import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  adventureFixture,
  encounterFixture,
  RUN_ID,
  runFixture,
  trainingFixture,
} from '../testing/adventure.fixture';
import { AdventureApiService } from './adventure-api.service';

const runs = '/api/adventure-runs';
const current = runs + '/' + RUN_ID;
const victory = runFixture('BETWEEN_ENCOUNTERS').lastCombat;
const decision = { expectedLastCombatId: victory.id, expectedCombatVersion: victory.version };

describe('AdventureApiService', () => {
  let api: AdventureApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(AdventureApiService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('uses the relative catalog and preserves the supplied order', () => {
    const result = vi.fn();
    const catalog = [trainingFixture(), adventureFixture()];
    api.catalog().subscribe(result);
    http.expectOne({ method: 'GET', url: '/api/adventures' }).flush(catalog);
    expect(result).toHaveBeenCalledExactlyOnceWith(catalog);
  });

  it('distinguishes no active run from a successful response with no body', () => {
    const next = vi.fn();
    const error = vi.fn();
    api.active().subscribe({ next, error });
    http.expectOne(runs + '/active').flush(null, { status: 204, statusText: 'No Content' });
    expect(next).toHaveBeenCalledExactlyOnceWith(null);
    expect(error).not.toHaveBeenCalled();
    api.active().subscribe({ next, error });
    http.expectOne(runs + '/active').flush(null, { status: 200, statusText: 'OK' });
    expect(error).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });

  it('reads the active run and the historical run by id without a shared cache', () => {
    const result = vi.fn();
    api.active().subscribe(result);
    http.expectOne({ method: 'GET', url: runs + '/active' }).flush(runFixture());
    api.getById(RUN_ID).subscribe(result);
    http.expectOne({ method: 'GET', url: current }).flush(runFixture('ABANDONED'));
    expect(result).toHaveBeenNthCalledWith(1, runFixture());
    expect(result).toHaveBeenNthCalledWith(2, runFixture('ABANDONED'));
  });

  it('sends the adventure id alone and shares exactly one start including late subscribers', () => {
    const result = vi.fn();
    const operation = api.start('goblin-hideout');
    operation.subscribe(result);
    operation.subscribe(result);
    const request = http.expectOne({ method: 'POST', url: runs });
    expect(request.request.body).toEqual({ adventureId: 'goblin-hideout' });
    request.flush(encounterFixture(), { status: 201, statusText: 'Created' });
    operation.subscribe(result);
    expect(result).toHaveBeenCalledTimes(3);
    expect(result).toHaveBeenLastCalledWith(encounterFixture());
  });

  it('posts only the expected last combat id and version for both decisions', () => {
    const untrusted = { ...decision, partyId: 'other', currentHp: 100, encounterIndex: 7 };
    const result = vi.fn();
    api.continue(RUN_ID, untrusted).subscribe(result);
    const proceed = http.expectOne({ method: 'POST', url: current + '/continue' });
    expect(proceed.request.body).toEqual(decision);
    proceed.flush(encounterFixture(1), { status: 201, statusText: 'Created' });
    expect(result).toHaveBeenCalledWith(encounterFixture(1));
    api.abandon(RUN_ID, untrusted).subscribe(result);
    const abandon = http.expectOne({ method: 'POST', url: current + '/abandon' });
    expect(abandon.request.body).toEqual(decision);
    abandon.flush(runFixture('ABANDONED'));
    expect(result).toHaveBeenLastCalledWith(runFixture('ABANDONED'));
  });

  it('propagates a failed write once without retrying when another observer subscribes', () => {
    const error = vi.fn();
    const write = api.continue(RUN_ID, decision);
    write.subscribe({ error });
    http.expectOne(current + '/continue').error(new ProgressEvent('error'));
    write.subscribe({ error });
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 0 }));
  });
});
