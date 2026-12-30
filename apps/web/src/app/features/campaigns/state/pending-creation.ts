import { isUuid } from '../../../shared/uuid';
import { isClassId, type CreateCampaignRequest } from '../models/campaign.model';
import { normalizeProtagonistName } from '../models/protagonist-name';

export const pendingSlot = 'rpg.pending-campaign-creation';

export interface PendingCreation {
  readonly version: 1;
  readonly key: string;
  readonly payload: CreateCampaignRequest;
}

export function pendingCreation(key: string, request: CreateCampaignRequest): PendingCreation {
  const {
    campaignId,
    contentVersion,
    protagonist: { name, classId },
  } = request;
  const protagonist = Object.freeze({ name, classId });
  const payload = Object.freeze({ campaignId, contentVersion, protagonist });
  return Object.freeze({ version: 1, key, payload });
}

function exact<K extends string>(value: unknown, ...keys: K[]): value is Record<K, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

// Las versiones antiguas siguen siendo válidas para un replay, aunque ya no se ofrezcan.
function decode(value: unknown): PendingCreation | null {
  if (!exact(value, 'version', 'key', 'payload')) return null;
  const { key, payload } = value;
  if (
    value.version !== 1 ||
    typeof key !== 'string' ||
    !isUuid(key) ||
    !exact(payload, 'campaignId', 'contentVersion', 'protagonist')
  )
    return null;
  const { campaignId, contentVersion, protagonist } = payload;
  if (
    typeof campaignId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(campaignId) ||
    typeof contentVersion !== 'string' ||
    contentVersion.length > 30 ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(contentVersion) ||
    !exact(protagonist, 'name', 'classId')
  )
    return null;
  const { name, classId } = protagonist;
  if (typeof name !== 'string' || normalizeProtagonistName(name) !== name || !isClassId(classId))
    return null;
  return pendingCreation(key, { campaignId, contentVersion, protagonist: { name, classId } });
}

function parse(raw: string): PendingCreation | null {
  try {
    return decode(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function readPending(): PendingCreation | null | 'unavailable' | 'corrupt' {
  try {
    const raw = sessionStorage.getItem(pendingSlot);
    if (raw === null) return null;
    const pending = parse(raw);
    if (pending) return pending;
    if (sessionStorage.getItem(pendingSlot) === raw) sessionStorage.removeItem(pendingSlot);
    return 'corrupt';
  } catch {
    return 'unavailable';
  }
}

export function savePending(pending: PendingCreation): 'saved' | 'unavailable' | 'changed' {
  try {
    const current = sessionStorage.getItem(pendingSlot);
    const raw = JSON.stringify(pending);
    if (current !== null) return JSON.stringify(parse(current)) === raw ? 'saved' : 'changed';
    sessionStorage.setItem(pendingSlot, raw);
    return 'saved';
  } catch {
    return 'unavailable';
  }
}

// Una página antigua nunca debe borrar la intención que la ha sustituido.
export function removePending(expected: PendingCreation): 'removed' | 'unavailable' | 'changed' {
  try {
    const current = sessionStorage.getItem(pendingSlot);
    if (current === null) return 'removed';
    if (JSON.stringify(parse(current)) !== JSON.stringify(expected)) return 'changed';
    sessionStorage.removeItem(pendingSlot);
    return 'removed';
  } catch {
    return 'unavailable';
  }
}
