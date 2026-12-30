import { Test } from '@nestjs/testing';
import { createNarrativeState, getLevelProgress } from '@rpg/engine';
import { expect, it, vi } from 'vitest';
import { campaignDetail, campaignDto, campaignSummary } from '../campaigns/campaign.mapper.js';
import { CampaignRepository, type CampaignRecord } from '../campaigns/campaign.repository.js';
import { CampaignsService } from '../campaigns/campaigns.service.js';
import { createProtagonist } from '../campaigns/protagonist.factory.js';
import { CurrentUserService } from '../users/current-user.service.js';
import { lastBell } from './campaigns.js';
import { ContentModule } from './content.module.js';
import { buildCampaignCatalog, ContentService } from './content.service.js';
import { lastBellGraph } from './last-bell.js';

const legacy = { kind: 'LEGACY', definition: lastBell } as const;
const pilot = {
  kind: 'NARRATIVE',
  definition: { ...lastBell, contentVersion: '1.1.0' },
  graph: lastBellGraph,
} as const;
const selected = ['last-bell@1.0.0'];
const invalid = expect.objectContaining({ response: { code: 'INVALID_CONTENT' } });

it('resolves both immutable editions in ContentModule and keeps classic versions separate', async () => {
  const module = await Test.createTestingModule({ imports: [ContentModule] }).compile();
  try {
    const content = module.get(ContentService);
    const first = content.savedCampaign('last-bell', '1.0.0');
    const next = content.savedCampaign('last-bell', '1.1.0');
    expect(first).toBe(lastBell);
    expect(first).not.toHaveProperty('narrative');
    expect(content.campaigns()).toStrictEqual([pilot.definition]);
    expect(content.campaign('last-bell')).toBe(content.campaigns()[0]);
    expect(next).toMatchObject({
      campaignId: 'last-bell',
      contentVersion: '1.1.0',
      rulesetVersion: 'xp-v1',
      progressionMode: 'XP',
      initialLevel: 1,
      levelCap: 2,
      maxSuccessions: 1,
      classes: ['fighter', 'cleric', 'wizard'],
    });
    expect(next.classes).not.toBe(first.classes);
    expect(Object.isFrozen(next)).toBe(true);
    expect(Object.isFrozen(next.classes)).toBe(true);
    expect(content.savedCampaign('last-bell', '1.1.0')).toBe(next);
    const graph = next.narrative;
    if (!graph) throw new Error('Missing pilot graph');
    expect(Object.isFrozen(graph.definition.nodes[0].choices)).toBe(true);
    expect(createNarrativeState(graph)).toStrictEqual({
      currentNodeId: 'flood',
      narrativeState: {
        schemaVersion: 1,
        variables: { 'sluice-choice': 'UNDECIDED', 'heard-report': false },
      },
    });
    expect(() => content.savedCampaign('last-bell', '1.2.0')).toThrow(
      expect.objectContaining({ response: { code: 'CAMPAIGN_STATE_INCONSISTENT' } }),
    );
    expect(content.adventure('goblin-hideout', '1.0.0').rewards).toBeNull();
    expect(content.adventure('goblin-hideout', '1.1.0')).toBe(content.adventure('goblin-hideout'));
  } finally {
    await module.close();
  }
});

it('selects by edition key regardless of order and never shares the graph through creation metadata', () => {
  for (const sources of [
    [legacy, pilot],
    [pilot, legacy],
  ]) {
    const catalog = buildCampaignCatalog(sources, selected);
    expect(catalog.available).toStrictEqual([lastBell]);
    const next = catalog.resolve('last-bell', '1.1.0');
    expect(next?.narrative).toBeDefined();
    expect(catalog.resolve('other', '1.1.0')).toBeUndefined();
  }
  const other = { ...legacy, definition: { ...lastBell, campaignId: 'other' } };
  const catalog = buildCampaignCatalog([legacy, pilot, other], ['last-bell@1.1.0', 'other@1.0.0']);
  expect(catalog.available).toStrictEqual([pilot.definition, other.definition]);
  expect(catalog.available[0]).not.toHaveProperty('narrative');
});

it.each([
  { keys: [] },
  { keys: ['last-bell@1.2.0'] },
  { keys: ['last-bell@1.0.0', 'last-bell@1.0.0'] },
  { keys: ['last-bell@1.0.0', 'last-bell@1.1.0'] },
])('rejects missing or ambiguous publication case %#', ({ keys }) => {
  expect(() => buildCampaignCatalog([legacy, pilot], keys)).toThrow(invalid);
});

it('rejects duplicate published or unpublished edition keys', () => {
  expect(() => buildCampaignCatalog([legacy, legacy, pilot], selected)).toThrow(invalid);
  expect(() => buildCampaignCatalog([legacy, pilot, pilot], selected)).toThrow(invalid);
});

it('rejects unpublished editions with a missing graph or excluded class', () => {
  const missing = { ...pilot };
  Reflect.deleteProperty(missing, 'graph');
  const restricted = {
    ...pilot,
    definition: { ...pilot.definition, classes: ['fighter'] as const },
  };
  for (const broken of [missing, restricted]) {
    expect(() => buildCampaignCatalog([legacy, broken], selected)).toThrow(
      expect.objectContaining({ code: 'INVALID_NARRATIVE_GRAPH' }),
    );
  }
});

it('fails Nest initialization when the published pilot has an invalid starting node', async () => {
  vi.resetModules();
  vi.doMock('./last-bell.js', () => ({
    lastBellGraph: { ...lastBellGraph, initialNodeId: 'missing' },
  }));
  try {
    const { ContentModule: invalidModule } = await import('./content.module.js');
    await expect(
      Test.createTestingModule({ imports: [invalidModule] }).compile(),
    ).rejects.toMatchObject({
      code: 'INVALID_NARRATIVE_GRAPH',
      message: expect.stringContaining('last-bell@1.1.0'),
    });
  } finally {
    vi.doUnmock('./last-bell.js');
    vi.resetModules();
  }
});

it.each(['1.0.0', '1.1.0'])(
  'keeps the graph private and projects only the current scene in the detail for %s',
  (contentVersion) => {
    const definition = new ContentService().savedCampaign('last-bell', contentVersion);
    const position = definition.narrative
      ? createNarrativeState(definition.narrative)
      : { currentNodeId: null, narrativeState: null };
    const run: CampaignRecord = {
      ...position,
      id: 'run',
      userId: 'owner',
      campaignId: 'last-bell',
      contentVersion,
      rulesetVersion: 'xp-v1',
      progressionMode: 'XP',
      status: 'ACTIVE',
      outcome: null,
      version: 0,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      endedAt: null,
      party: {
        id: 'group',
        name: 'Group',
        userId: 'owner',
        campaignRunId: 'run',
        gold: 0,
        characters: [{ id: 'hero', ...createProtagonist({ name: 'Ada', classId: 'fighter' }) }],
      },
    };
    const summary = campaignSummary(run, definition);
    expect(summary.contentVersion).toBe(contentVersion);
    expect(summary).not.toHaveProperty('narrative');
    expect(JSON.stringify(summary)).not.toContain('flood');
    const detail = campaignDetail({ ...run, decisions: [] }, definition);
    expect(detail.contentVersion).toBe(contentVersion);
    if (contentVersion === '1.0.0') {
      expect(detail.narrative).toBeNull();
      expect(JSON.stringify(detail)).not.toContain('flood');
    } else {
      expect(detail.narrative).toStrictEqual({
        currentNodeId: 'flood',
        kind: 'SCENE',
        title: 'La crecida',
        paragraphs: [
          'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
          'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
        ],
        choices: [
          {
            choiceId: 'approach-sluice',
            label: 'Acercarse a la esclusa',
            enabled: true,
            blockedReason: null,
          },
        ],
        recap: [],
      });
    }
  },
);

it('preserves C1 templates and refuses a new 1.0.0 creation before insertion', async () => {
  const persisted = vi.fn();
  const repository = {
    creation: vi.fn<CampaignRepository['creation']>().mockResolvedValue(null),
    insert: vi.fn<CampaignRepository['insert']>().mockImplementation(async (prepare) => {
      persisted(prepare());
      return 'run';
    }),
  };
  const module = await Test.createTestingModule({
    imports: [ContentModule],
    providers: [
      CampaignsService,
      { provide: CurrentUserService, useValue: { getCurrentUserId: async () => 'owner' } },
      { provide: CampaignRepository, useValue: repository },
    ],
  }).compile();
  try {
    const service = module.get(CampaignsService);
    const catalog = await service.catalog();
    expect(catalog).toStrictEqual([{ ...pilot.definition, classes: expect.any(Array) }]);
    const internal = module.get(ContentService).savedCampaign('last-bell', '1.1.0');
    expect(campaignDto(internal)).toStrictEqual(catalog[0]);
    const profiles = catalog[0].classes.map(({ classId, maxHp, attributes, resourceLimits }) => {
      const { strength, dexterity, constitution, intelligence, wisdom, charisma } = attributes;
      return [
        classId,
        maxHp,
        strength,
        dexterity,
        constitution,
        intelligence,
        wisdom,
        charisma,
        resourceLimits,
      ];
    });
    expect(profiles).toStrictEqual([
      ['fighter', 12, 16, 12, 14, 10, 13, 8, {}],
      ['cleric', 10, 10, 12, 14, 10, 16, 13, { spell_slot_1: 2 }],
      ['wizard', 8, 8, 14, 14, 16, 12, 10, { spell_slot_1: 2 }],
    ]);
    expect(getLevelProgress(0)).toMatchObject({
      targetLevel: 1,
      nextLevelExperience: 300,
      levelCap: 2,
    });
    const headers = ['Idempotency-Key', '6ba7b810-9dad-4ad1-80b4-00c04fd430c8'];
    const body = { campaignId: 'last-bell', protagonist: { name: 'Ada', classId: 'fighter' } };
    await expect(
      service.create({ ...body, contentVersion: '1.0.0' }, headers),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'CAMPAIGN_CONTENT_CHANGED' },
    });
    expect(persisted).not.toHaveBeenCalled();
    await expect(
      service.create({ ...body, contentVersion: '1.1.0' }, headers),
    ).resolves.toStrictEqual({
      campaignRunId: 'run',
      created: true,
    });
    expect(persisted).toHaveBeenCalledOnce();
    expect(persisted).toHaveBeenCalledWith({
      run: expect.objectContaining({
        contentVersion: '1.1.0',
        currentNodeId: 'flood',
        narrativeState: {
          schemaVersion: 1,
          variables: { 'sluice-choice': 'UNDECIDED', 'heard-report': false },
        },
      }),
      hero: expect.objectContaining({ classId: 'fighter', level: 1, experience: 0, maxHp: 12 }),
    });
  } finally {
    await module.close();
  }
});
