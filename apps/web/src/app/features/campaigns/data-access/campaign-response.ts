import { isUuid } from '../../../shared/uuid';
import { validCharacter } from '../../party/data-access/party-api.service';
import {
  hasFields,
  isClassId,
  isEditorialId,
  type Campaign,
  type CampaignDetail,
  type CampaignSummary,
  type ClassPreview,
  type DecisionPayload,
  type DecisionReceipt,
  type Narrative,
  type NarrativeChoice,
} from '../models/campaign.model';

export class CampaignContractError extends Error {}

export function canonicalId(value: unknown): value is string {
  return typeof value === 'string' && isUuid(value) && value === value.toLowerCase();
}

function integer(value: number, min = 0, max = 2147483647): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function utc(value: string): boolean {
  return (
    typeof value === 'string' &&
    value.length === 24 &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function text(value: unknown): value is string {
  return typeof value === 'string' && /\S/u.test(value);
}

function prose(value: unknown, limit: number): boolean {
  return text(value) && [...value].length <= limit && !/[\p{Cc}\p{Cs}{}]|<[^>]*>/u.test(value);
}

function distinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function edition(value: string): boolean {
  return (
    typeof value === 'string' &&
    value.length <= 30 &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)
  );
}

function validStats({
  attributes,
  maxHp,
  resourceLimits,
}: Pick<ClassPreview, 'attributes' | 'maxHp' | 'resourceLimits'>): boolean {
  return (
    integer(maxHp, 1) &&
    hasFields(
      attributes,
      'strength',
      'dexterity',
      'constitution',
      'intelligence',
      'wisdom',
      'charisma',
    ) &&
    Object.values(attributes).every((score) => integer(score, 1, 32767)) &&
    !!resourceLimits &&
    typeof resourceLimits === 'object' &&
    !Array.isArray(resourceLimits) &&
    Object.entries(resourceLimits).every(([id, limit]) => text(id) && integer(limit))
  );
}

function validClass(item: ClassPreview): boolean {
  return (
    hasFields(item, 'classId', 'name', 'description', 'maxHp', 'attributes', 'resourceLimits') &&
    isClassId(item.classId) &&
    text(item.name) &&
    text(item.description) &&
    validStats(item)
  );
}

function validCampaign(item: Campaign): boolean {
  return (
    hasFields(
      item,
      'campaignId',
      'title',
      'description',
      'contentVersion',
      'rulesetVersion',
      'progressionMode',
      'initialLevel',
      'levelCap',
      'maxSuccessions',
      'classes',
    ) &&
    isEditorialId(item.campaignId) &&
    text(item.title) &&
    text(item.description) &&
    edition(item.contentVersion) &&
    item.rulesetVersion === 'xp-v1' &&
    item.progressionMode === 'XP' &&
    integer(item.initialLevel, 1, 20) &&
    integer(item.levelCap, item.initialLevel, 20) &&
    integer(item.maxSuccessions) &&
    Array.isArray(item.classes) &&
    item.classes.length > 0 &&
    item.classes.every(validClass) &&
    distinct(item.classes.map((c) => c.classId))
  );
}

export function validCatalog(items: Campaign[]): boolean {
  return (
    Array.isArray(items) &&
    items.every(validCampaign) &&
    distinct(items.map((item) => item.campaignId))
  );
}

const header = [
  'campaignRunId',
  'campaignId',
  'title',
  'contentVersion',
  'status',
  'outcome',
  'version',
  'createdAt',
  'updatedAt',
  'endedAt',
] as const;

function validHeader(run: CampaignSummary | CampaignDetail, hasHero: boolean): boolean {
  if (
    !canonicalId(run.campaignRunId) ||
    !isEditorialId(run.campaignId) ||
    !text(run.title) ||
    !edition(run.contentVersion) ||
    !integer(run.version) ||
    !utc(run.createdAt) ||
    !utc(run.updatedAt) ||
    run.updatedAt < run.createdAt
  )
    return false;
  if (run.status === 'ENDED') {
    return (
      text(run.outcome) && run.endedAt !== null && utc(run.endedAt) && run.endedAt >= run.createdAt
    );
  }
  return (
    run.outcome === null &&
    run.endedAt === null &&
    ((run.status === 'ACTIVE' && hasHero) || (run.status === 'SUCCESSION_PENDING' && !hasHero))
  );
}

function validSummary(run: CampaignSummary): boolean {
  if (!hasFields(run, ...header, 'protagonist') || !validHeader(run, run.protagonist !== null))
    return false;
  const hero = run.protagonist;
  return (
    hero === null ||
    (hasFields(hero, 'id', 'name', 'classId', 'level') &&
      canonicalId(hero.id) &&
      text(hero.name) &&
      isClassId(hero.classId) &&
      integer(hero.level, 1, 20))
  );
}

export function validList(items: CampaignSummary[]): boolean {
  return (
    Array.isArray(items) &&
    items.every(validSummary) &&
    distinct(items.map((run) => run.campaignRunId))
  );
}

function validMember(c: CampaignDetail['party']['characters'][number]): boolean {
  return (
    hasFields(
      c,
      'id',
      'name',
      'classId',
      'companionId',
      'isProtagonist',
      'partySlot',
      'level',
      'experience',
      'progression',
      'resourceLimits',
      'maxHp',
      'attributes',
      'protagonistOrdinal',
    ) &&
    canonicalId(c.id) &&
    isClassId(c.classId) &&
    hasFields(
      c.progression,
      'levelCap',
      'isAtLevelCap',
      'currentLevelExperience',
      'nextLevelExperience',
      'experienceToNextLevel',
    ) &&
    integer(c.progression.levelCap, 1, 20) &&
    integer(c.experience) &&
    validStats(c) &&
    validCharacter(c) &&
    (c.partySlot === null || integer(c.partySlot, 0, 32767)) &&
    (c.isProtagonist
      ? c.partySlot === 0 &&
        c.companionId === null &&
        c.protagonistOrdinal !== null &&
        integer(c.protagonistOrdinal, 1)
      : c.protagonistOrdinal === null)
  );
}

function validParty({ party, currentProtagonistId }: CampaignDetail): boolean {
  if (
    !hasFields(party, 'id', 'name', 'characters') ||
    !canonicalId(party.id) ||
    !text(party.name) ||
    !Array.isArray(party.characters) ||
    !party.characters.every(validMember)
  )
    return false;
  const heroes = party.characters.filter((c) => c.isProtagonist);
  const slots = party.characters.flatMap((c) => (c.partySlot === null ? [] : [c.partySlot]));
  return (
    distinct(party.characters.map((c) => c.id)) &&
    new Set(slots).size === slots.length &&
    (currentProtagonistId === null
      ? heroes.length === 0
      : heroes.length === 1 && heroes[0].id === currentProtagonistId)
  );
}

function validChoice(choice: NarrativeChoice): boolean {
  return (
    hasFields(choice, 'choiceId', 'label', 'enabled', 'blockedReason') &&
    isEditorialId(choice.choiceId) &&
    prose(choice.label, 120) &&
    typeof choice.enabled === 'boolean' &&
    (choice.enabled ? choice.blockedReason === null : prose(choice.blockedReason, 160))
  );
}

function validScene(scene: Narrative, active: boolean, version: number): boolean {
  if (
    !hasFields(scene, 'currentNodeId', 'kind', 'title', 'paragraphs', 'choices', 'recap') ||
    !isEditorialId(scene.currentNodeId) ||
    (scene.kind !== 'SCENE' && scene.kind !== 'CHECKPOINT') ||
    !prose(scene.title, 96)
  )
    return false;
  const { paragraphs, choices, recap } = scene;
  return (
    Array.isArray(paragraphs) &&
    paragraphs.length >= 1 &&
    paragraphs.length <= 8 &&
    paragraphs.every((p) => prose(p, 800)) &&
    Array.isArray(choices) &&
    choices.length <= 6 &&
    choices.every(validChoice) &&
    distinct(choices.map((choice) => choice.choiceId)) &&
    (active && scene.kind === 'SCENE'
      ? choices.some((choice) => choice.enabled)
      : choices.length === 0) &&
    Array.isArray(recap) &&
    recap.every(
      (item: Narrative['recap'][number], i) =>
        hasFields(item, 'versionAfter', 'text') &&
        integer(item.versionAfter, 1, version) &&
        (!i || item.versionAfter > recap[i - 1].versionAfter) &&
        prose(item.text, 240),
    )
  );
}

export function validDetail(run: CampaignDetail, id: string): boolean {
  if (
    !hasFields(
      run,
      ...header,
      'rulesetVersion',
      'progressionMode',
      'currentProtagonistId',
      'party',
      'narrative',
    ) ||
    run.campaignRunId !== id ||
    !validHeader(run, run.currentProtagonistId !== null) ||
    run.rulesetVersion !== 'xp-v1' ||
    run.progressionMode !== 'XP' ||
    !validParty(run)
  )
    return false;
  if (run.campaignId === 'last-bell' && run.contentVersion === '1.0.0')
    return run.narrative === null;
  return run.narrative !== null && validScene(run.narrative, run.status === 'ACTIVE', run.version);
}

export function validReceipt(
  row: DecisionReceipt | null,
  id: string,
  payload: DecisionPayload,
): row is DecisionReceipt {
  return (
    hasFields(
      row,
      'decisionId',
      'campaignRunId',
      'choiceId',
      'versionBefore',
      'versionAfter',
      'committedAt',
    ) &&
    canonicalId(row.decisionId) &&
    row.campaignRunId === id &&
    row.choiceId === payload.choiceId &&
    row.versionBefore === payload.expectedVersion &&
    integer(row.versionAfter, 1) &&
    row.versionAfter === row.versionBefore + 1 &&
    utc(row.committedAt)
  );
}
