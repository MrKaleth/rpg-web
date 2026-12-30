import { alarmFixture, detailFixture } from '../testing/campaign.fixture';
import { pendingSlot } from './pending-creation';
import {
  decisionSlot,
  matches,
  readDecision,
  removeDecision,
  reserveDecision,
  type DecisionSlot,
} from './pending-decision';

const id = detailFixture.campaignRunId;
const otherId = alarmFixture.campaignRunId;
const slot = 'rpg.pending-campaign-decision:' + id;
const payload = { expectedVersion: 0, choiceId: 'approach-sluice' };
const requestKey = crypto.randomUUID();
const original = { formatVersion: 1, campaignRunId: id, requestKey, payload } as const;
const pending = { kind: 'pending', intent: original } as const;
const raw = JSON.stringify(original);

function fakeStorage() {
  const entries = new Map<string, string>();
  return {
    entries,
    get length() {
      return entries.size;
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    clear: vi.fn(() => entries.clear()),
    getItem: vi.fn((key: string) => entries.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      entries.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      entries.delete(key);
    }),
  } satisfies Storage & { entries: Map<string, string> };
}

function denied(): never {
  throw new DOMException('Blocked', 'SecurityError');
}

describe('Pending decisions in sessionStorage', () => {
  let storage: ReturnType<typeof fakeStorage>;

  beforeEach(() => {
    storage = fakeStorage();
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(storage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reserves the canonical slot once and restores a separate, immutable minimal intention', () => {
    const route = id.toUpperCase();
    const generate = vi.spyOn(crypto, 'randomUUID').mockReturnValue(requestKey);
    const input = { ...payload };
    expect(decisionSlot(route)).toBe(slot);
    expect(readDecision(route)).toStrictEqual({ kind: 'empty' });
    const intent = reserveDecision(route, input);
    input.choiceId = 'changed';
    expect(intent).toStrictEqual(original);
    expect(Object.isFrozen(intent)).toBe(true);
    expect(Object.isFrozen(intent?.payload)).toBe(true);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(slot, expect.any(String));
    expect(JSON.parse(storage.entries.get(slot)!)).toStrictEqual(original);
    const restored = readDecision(id);
    expect(restored).toStrictEqual(pending);
    if (restored.kind !== 'pending') throw new Error('Missing intention');
    expect(restored.intent).not.toBe(intent);
    expect(Object.isFrozen(restored.intent)).toBe(true);
    expect(Object.isFrozen(restored.intent.payload)).toBe(true);
    expect(reserveDecision(id, payload)).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('compares by value independently of JSON property order', () => {
    const { expectedVersion, choiceId } = payload;
    storage.entries.set(
      slot,
      JSON.stringify({
        payload: { choiceId, expectedVersion },
        requestKey,
        campaignRunId: id,
        formatVersion: 1,
      }),
    );
    expect(matches(readDecision(id), original)).toBe(true);
    expect(removeDecision(id.toUpperCase(), pending).kind).toBe('removed');
    expect(readDecision(id)).toStrictEqual({ kind: 'empty' });
  });

  it('isolates two runs and the C1 creation slot even when removing one decision', () => {
    storage.entries.set(pendingSlot, 'creation');
    const first = reserveDecision(id, payload)!;
    const second = reserveDecision(otherId, payload)!;
    expect(first.requestKey).not.toBe(second.requestKey);
    const other = readDecision(otherId);
    expect(matches(other, second)).toBe(true);
    expect(matches(other, { ...second, campaignRunId: id })).toBe(false);
    expect(removeDecision(id, other)).toEqual({ kind: 'replaced', intent: first });
    expect(removeDecision(id, readDecision(id)).kind).toBe('removed');
    expect(readDecision(otherId)).toStrictEqual(other);
    expect(storage.entries.get(pendingSlot)).toBe('creation');
  });

  it.each([
    '',
    '{',
    'null',
    '[]',
    '{}',
    ...[
      { ...original, formatVersion: 2 },
      { ...original, formatVersion: '1' },
      { ...original, campaignRunId: otherId },
      { ...original, campaignRunId: id.toUpperCase() },
      { ...original, receipt: {} },
      { ...original, requestKey: 'invalid' },
      { ...original, requestKey: requestKey + ' ' },
      { ...original, requestKey: 123 },
      { ...original, requestKey: [requestKey] },
      ...[
        null,
        [],
        {},
        { ...payload, label: 'extra' },
        { choiceId: payload.choiceId },
        ...[null, '0', -1, 0.1, 2147483647].map((expectedVersion) => ({
          ...payload,
          expectedVersion,
        })),
        ...[null, 1, 'Invalid', 'x--y', 'x'.repeat(65), 'constructor', 'prototype'].map(
          (choiceId) => ({ ...payload, choiceId }),
        ),
      ].map((invalid) => ({ ...original, payload: invalid })),
    ].map((value) => JSON.stringify(value)),
  ])('keeps malformed or foreign data intact until explicit discard in case %#', (value) => {
    storage.entries.set(slot, value);
    const generate = vi.spyOn(crypto, 'randomUUID');
    const corrupt = readDecision(id);
    expect(corrupt).toStrictEqual({ kind: 'corrupt', raw: value });
    expect(matches(corrupt, original)).toBe(false);
    expect(reserveDecision(id, payload)).toBeNull();
    expect(generate).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.entries.get(slot)).toBe(value);
    expect(removeDecision(id, corrupt).kind).toBe('removed');
    expect(storage.entries.has(slot)).toBe(false);
  });

  it('requires valid identifiers, an exact payload and a working UUID generator', () => {
    expect(reserveDecision('wrong', payload)).toBeNull();
    const extra = { ...payload, label: 'extra' };
    expect(reserveDecision(id, extra)).toBeNull();
    vi.stubGlobal('crypto', { randomUUID: () => 'wrong' });
    expect(reserveDecision(id, payload)).toBeNull();
    vi.stubGlobal('crypto', {});
    expect(reserveDecision(id, payload)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it.each(['getter', 'read'])('distinguishes a blocked %s from an empty slot', (failure) => {
    storage.entries.set(slot, raw);
    if (failure === 'getter') vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(denied);
    else storage.getItem.mockImplementation(denied);
    expect(readDecision(id)).toStrictEqual({ kind: 'unavailable' });
    expect(reserveDecision(id, payload)).toBeNull();
    expect(removeDecision(id, pending).kind).toBe('unavailable');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it.each(['QuotaExceededError', 'SecurityError'])('fails closed on %s at write time', (name) => {
    storage.setItem.mockImplementationOnce(() => {
      throw new DOMException('Write failed', name);
    });
    expect(reserveDecision(id, payload)).toBeNull();
    expect(storage.entries.has(slot)).toBe(false);
  });

  it('does not replace a decision that appeared while generating the key', () => {
    const next = crypto.randomUUID();
    vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => {
      storage.entries.set(slot, raw);
      return next;
    });
    expect(reserveDecision(id, payload)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(readDecision(id)).toStrictEqual(pending);
  });

  it('withholds the reservation on failed verification without erasing a successful write', () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(requestKey);
    storage.setItem.mockImplementationOnce((key, value) => {
      storage.entries.set(key, value);
      storage.getItem.mockImplementationOnce(denied);
    });
    expect(reserveDecision(id, payload)).toBeNull();
    expect(readDecision(id)).toStrictEqual(pending);
  });

  it.each([
    null,
    '{',
    JSON.stringify({ ...original, requestKey: crypto.randomUUID() }),
    JSON.stringify({ ...original, payload: { ...payload, expectedVersion: 1 } }),
    JSON.stringify({ ...original, payload: { ...payload, choiceId: 'different' } }),
  ])('rejects a missing or changed write and prevents stale cleanup in case %#', (replacement) => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(requestKey);
    storage.setItem.mockImplementationOnce((key) => {
      if (replacement !== null) storage.entries.set(key, replacement);
    });
    expect(reserveDecision(id, payload)).toBeNull();
    expect(matches(readDecision(id), original)).toBe(false);
    expect(removeDecision(id, pending).kind).toBe(
      replacement === null ? 'absent' : replacement === '{' ? 'corrupt' : 'replaced',
    );
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.entries.get(slot)).toBe(replacement ?? undefined);
  });

  it('requires the exact corrupt value and never accepts empty or unavailable as permission to delete', () => {
    const stale: DecisionSlot[] = [
      { kind: 'empty' },
      { kind: 'unavailable' },
      { kind: 'corrupt', raw: '{' },
    ];
    for (const value of ['{ ', raw]) {
      storage.entries.set(slot, value);
      for (const expected of stale)
        expect(removeDecision(id, expected).kind).toBe(value === raw ? 'replaced' : 'corrupt');
    }
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it.each([false, true])('observes K2 installed during removal (throws: %s)', (throws) => {
    const next = { ...original, requestKey: crypto.randomUUID() };
    storage.entries.set(slot, raw);
    storage.removeItem.mockImplementationOnce((key) => {
      storage.entries.set(key, JSON.stringify(next));
      if (throws) denied();
    });
    expect(removeDecision(id, pending)).toStrictEqual({ kind: 'replaced', intent: next });
    expect(storage.entries.get(slot)).toBe(JSON.stringify(next));
    expect(storage.removeItem).toHaveBeenCalledOnce();
  });

  it.each(['exception', 'ignored', 'replaced', 'unreadable'])(
    'checks removal even when %s',
    (failure) => {
      storage.entries.set(slot, raw);
      storage.removeItem.mockImplementationOnce((key) => {
        if (failure === 'exception') denied();
        if (failure === 'replaced') storage.entries.set(key, 'replacement');
        if (failure === 'unreadable') {
          storage.entries.delete(key);
          storage.getItem.mockImplementationOnce(denied);
        }
      });
      expect(removeDecision(id, pending).kind).toBe(
        failure === 'replaced'
          ? 'corrupt'
          : failure === 'unreadable'
            ? 'unavailable'
            : 'remove-failed',
      );
      expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(slot);
      if (failure === 'replaced') expect(storage.entries.get(slot)).toBe('replacement');
    },
  );
});
