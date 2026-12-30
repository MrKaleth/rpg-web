import { isUuid } from '../../../shared/uuid';
import { hasFields, validDecisionPayload, type DecisionPayload } from '../models/campaign.model';

export interface PendingDecision {
  readonly formatVersion: 1;
  readonly campaignRunId: string;
  readonly requestKey: string;
  readonly payload: DecisionPayload;
}

export type DecisionSlot =
  | { kind: 'empty' }
  | { kind: 'unavailable' }
  | { kind: 'corrupt'; raw: string }
  | { kind: 'pending'; intent: PendingDecision };

export const decisionSlot = (id: string) => 'rpg.pending-campaign-decision:' + id.toLowerCase();

function decode(value: unknown, id: string): PendingDecision | null {
  if (
    !hasFields(value, 'formatVersion', 'campaignRunId', 'requestKey', 'payload') ||
    value.formatVersion !== 1 ||
    value.campaignRunId !== id ||
    !isUuid(id) ||
    typeof value.requestKey !== 'string' ||
    !isUuid(value.requestKey) ||
    !validDecisionPayload(value.payload)
  )
    return null;
  const { expectedVersion, choiceId } = value.payload;
  return Object.freeze({
    formatVersion: 1,
    campaignRunId: id,
    requestKey: value.requestKey,
    payload: Object.freeze({ expectedVersion, choiceId }),
  });
}

export function readDecision(id: string): DecisionSlot {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(decisionSlot(id));
  } catch {
    return { kind: 'unavailable' };
  }
  if (raw === null) return { kind: 'empty' };
  try {
    const intent = decode(JSON.parse(raw), id.toLowerCase());
    if (intent) return { kind: 'pending', intent };
  } catch {
    // Solo el jugador puede retirar una entrada ilegible.
  }
  return { kind: 'corrupt', raw };
}

export function matches(slot: DecisionSlot, expected: PendingDecision): boolean {
  if (slot.kind !== 'pending') return false;
  const { campaignRunId, requestKey, payload } = slot.intent;
  return (
    campaignRunId === expected.campaignRunId &&
    requestKey === expected.requestKey &&
    payload.choiceId === expected.payload.choiceId &&
    payload.expectedVersion === expected.payload.expectedVersion
  );
}

export function reserveDecision(runId: string, payload: DecisionPayload): PendingDecision | null {
  const id = runId.toLowerCase();
  if (readDecision(id).kind !== 'empty') return null;
  try {
    const intent = decode(
      { formatVersion: 1, campaignRunId: id, requestKey: crypto.randomUUID(), payload },
      id,
    );
    if (!intent || readDecision(id).kind !== 'empty') return null;
    sessionStorage.setItem(decisionSlot(id), JSON.stringify(intent));
    return matches(readDecision(id), intent) ? intent : null;
  } catch {
    return null;
  }
}

export type DecisionRemoval =
  | { kind: 'absent' | 'removed' | 'remove-failed' | 'unavailable' }
  | { kind: 'corrupt'; raw: string }
  | { kind: 'replaced'; intent: PendingDecision };

function sameEntry(actual: DecisionSlot, expected: DecisionSlot): boolean {
  if (expected.kind === 'pending') return matches(actual, expected.intent);
  return expected.kind === 'corrupt' && actual.kind === 'corrupt' && actual.raw === expected.raw;
}

function changed(actual: DecisionSlot): DecisionRemoval {
  switch (actual.kind) {
    case 'empty':
      return { kind: 'absent' };
    case 'pending':
      return { kind: 'replaced', intent: actual.intent };
    default:
      return actual;
  }
}

export function removeDecision(id: string, expected: DecisionSlot): DecisionRemoval {
  const before = readDecision(id);
  if (!sameEntry(before, expected)) return changed(before);
  try {
    sessionStorage.removeItem(decisionSlot(id));
  } catch {
    // Incluso tras una excepción, solo la relectura distingue un fallo de una sustitución.
  }
  const after = readDecision(id);
  if (after.kind === 'empty') return { kind: 'removed' };
  return sameEntry(after, expected) ? { kind: 'remove-failed' } : changed(after);
}
