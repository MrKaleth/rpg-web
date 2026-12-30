import {
  pendingCreation,
  pendingSlot,
  readPending,
  removePending,
  savePending,
} from './pending-creation';

const hero = { name: 'Éowyn', classId: 'wizard' } as const;
const body = { campaignId: 'last-bell', contentVersion: '1.0.0', protagonist: hero };
const saved = { version: 1, key: crypto.randomUUID(), payload: body };

describe('Creation in sessionStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.removeItem(pendingSlot);
  });

  it('freezes an independent copy including only the minimal fields', () => {
    const form = { ...body, protagonist: { ...hero, maxHp: 99 }, party: {} };
    const pending = pendingCreation(saved.key, form);
    expect(pending.payload).not.toBe(form);
    expect(pending.payload.protagonist).not.toBe(form.protagonist);
    expect(Object.isFrozen(pending)).toBe(true);
    expect(Object.isFrozen(pending.payload)).toBe(true);
    expect(Object.isFrozen(pending.payload.protagonist)).toBe(true);
    expect(savePending(pending)).toBe('saved');
    expect(JSON.parse(sessionStorage.getItem(pendingSlot)!)).toStrictEqual(saved);
    const restored = readPending();
    expect(restored).toStrictEqual(saved);
    if (!restored || typeof restored === 'string') throw new Error('Missing intention');
    expect(Object.isFrozen(restored.payload.protagonist)).toBe(true);
    expect(removePending(restored)).toBe('removed');
    expect(readPending()).toBeNull();
  });

  it('preserves the original request independently of JSON property order', () => {
    const { key, version } = saved;
    sessionStorage.setItem(pendingSlot, JSON.stringify({ payload: body, key, version }));
    expect(readPending()).toStrictEqual(saved);
    expect(savePending(pendingCreation(key, body))).toBe('saved');
  });

  it.each([
    '{',
    'null',
    '[]',
    '{}',
    ...[
      { ...saved, version: 2 },
      { ...saved, version: '1' },
      { ...saved, key: 42 },
      { ...saved, key: 'invalid' },
      { ...saved, key: saved.key + ' ' },
      { ...saved, campaignRunId: 'other' },
      ...[
        null,
        [],
        {},
        { ...body, userId: 'other' },
        { ...body, campaignId: 'bad id' },
        { ...body, campaignId: 'a'.repeat(101) },
        { ...body, contentVersion: '1.0' },
        { ...body, contentVersion: '01.0.0' },
        { ...body, contentVersion: '1111111111.1111111111.1111111111' },
        ...[
          null,
          [],
          { ...hero, level: 2 },
          { ...hero, classId: 'rogue' },
          { ...hero, classId: 1 },
          ...[null, 'A', ' Éowyn', 'E\u0301owyn', 'Ana\n', 'Ana  Luz'].map((name) => ({
            ...hero,
            name,
          })),
        ].map((protagonist) => ({ ...body, protagonist })),
      ].map((payload) => ({ ...saved, payload })),
    ].map((value) => JSON.stringify(value)),
  ])('discards corrupt or noncanonical data in case %#', (raw) => {
    sessionStorage.setItem(pendingSlot, raw);
    expect(readPending()).toBe('corrupt');
    expect(sessionStorage.getItem(pendingSlot)).toBeNull();
  });

  it('cannot delete or replace another pending request', () => {
    const first = pendingCreation(saved.key, body);
    const second = pendingCreation(crypto.randomUUID(), body);
    expect(savePending(second)).toBe('saved');
    expect(removePending(first)).toBe('changed');
    expect(savePending(first)).toBe('changed');
    expect(readPending()).toStrictEqual(second);
  });

  it('survives a blocked storage getter', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const intent = pendingCreation(saved.key, body);
    expect(readPending()).toBe('unavailable');
    expect(savePending(intent)).toBe('unavailable');
    expect(removePending(intent)).toBe('unavailable');
  });
});
