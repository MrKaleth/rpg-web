import { createHash } from 'node:crypto';
import { validateNarrativeGraph, type NarrativeClassId } from '@rpg/engine';
import { expect, it } from 'vitest';
import type { CampaignDecision } from '../../generated/prisma/client.js';
import type { CampaignEdition } from '../content/campaigns.js';
import { ContentService } from '../content/content.service.js';
import { campaignDetail } from './campaign.mapper.js';
import type { CampaignRecord } from './campaign.repository.js';
import { createProtagonist } from './protagonist.factory.js';

const content = new ContentService();
const pilot = content.savedCampaign('last-bell', '1.1.0');
const legacy = content.savedCampaign('last-bell', '1.0.0');
const inconsistent = expect.objectContaining({
  status: 500,
  response: expect.objectContaining({ code: 'CAMPAIGN_STATE_INCONSISTENT' }),
});

type Run = CampaignRecord & {
  party: NonNullable<CampaignRecord['party']>;
  decisions: CampaignDecision[];
};

function id(n: number) {
  return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}

function state(route: string, heard = false) {
  return { schemaVersion: 1, variables: { 'sluice-choice': route, 'heard-report': heard } };
}

// Oráculo independiente del servicio, del repositorio y de la ejecución del motor.
function decision(
  versionBefore: number,
  fromNodeId: string,
  choiceId: string,
  toNodeId: string,
): CampaignDecision {
  const values = ['campaign-decision-v1', id(1), versionBefore, choiceId];
  return {
    id: id(10 + versionBefore),
    userId: id(2),
    campaignRunId: id(1),
    contentVersion: '1.1.0',
    versionBefore,
    versionAfter: versionBefore + 1,
    fromNodeId,
    choiceId,
    toNodeId,
    requestKey: id(20 + versionBefore),
    requestFingerprint: createHash('sha256').update(JSON.stringify(values)).digest('hex'),
    createdAt: new Date(versionBefore + 1),
  };
}

function initial(): Run {
  return {
    id: id(1),
    userId: id(2),
    campaignId: 'last-bell',
    contentVersion: '1.1.0',
    progressionMode: 'XP',
    rulesetVersion: 'xp-v1',
    status: 'ACTIVE',
    version: 0,
    currentNodeId: 'flood',
    narrativeState: state('UNDECIDED'),
    decisions: [],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    endedAt: null,
    outcome: null,
    party: {
      id: id(3),
      userId: id(2),
      campaignRunId: id(1),
      gold: 0,
      name: 'Party',
      characters: [{ id: id(4), ...createProtagonist({ name: 'Ada', classId: 'fighter' }) }],
    },
  };
}

function refuge(): Run {
  return {
    ...initial(),
    version: 3,
    updatedAt: new Date(3),
    currentNodeId: 'refuge',
    narrativeState: state('RESCUE'),
    decisions: [
      decision(0, 'flood', 'approach-sluice', 'sluice'),
      decision(1, 'sluice', 'rescue-ferrywoman', 'current'),
      decision(2, 'current', 'escort-ferrywoman', 'refuge'),
    ],
  };
}

it('reads an intact chain and preserves its original dates and state', () => {
  const run = refuge();
  const before = structuredClone(run);
  const detail = campaignDetail(run, pilot);
  expect(detail.narrative?.currentNodeId).toBe('refuge');
  expect(detail.narrative?.recap).toEqual([
    {
      versionAfter: 2,
      text: 'La barquera fue rescatada de la esclusa. El barrio quedó sin aviso.',
    },
  ]);
  expect(run).toStrictEqual(before);
});

it('requires a linked party from the same account', () => {
  expect(() => campaignDetail({ ...refuge(), party: null }, pilot)).toThrow(inconsistent);
});

it('requires both null columns and an empty ledger on a legacy run', () => {
  const run: Run = {
    ...initial(),
    contentVersion: '1.0.0',
    currentNodeId: null,
    narrativeState: null,
  };
  expect(campaignDetail(run, legacy).narrative).toBeNull();
  expect(() =>
    campaignDetail({ ...run, currentNodeId: 'flood', narrativeState: state('UNDECIDED') }, legacy),
  ).toThrow(inconsistent);
  run.decisions.push({
    ...decision(0, 'flood', 'approach-sluice', 'sluice'),
    contentVersion: '1.0.0',
  });
  expect(() => campaignDetail(run, legacy)).toThrow(inconsistent);
});

it('requires the exact root with no receipts at revision zero', () => {
  const run = initial();
  expect(() => campaignDetail({ ...run, currentNodeId: 'sluice' }, pilot)).toThrow(inconsistent);
  expect(() => campaignDetail({ ...run, narrativeState: state('RESCUE') }, pilot)).toThrow(
    inconsistent,
  );
  run.decisions.push(decision(0, 'flood', 'approach-sluice', 'sluice'));
  expect(() => campaignDetail(run, pilot)).toThrow(inconsistent);
});

const damage: [string, (run: Run) => void][] = [
  ['foreign party', (r) => (r.party.userId = id(5))],
  ['unrelated party', (r) => (r.party.campaignRunId = id(5))],
  ['no active hero', (r) => (r.party.characters = [])],
  ['unsupported active class', (r) => (r.party.characters[0].classId = 'bard')],
  ['unresolved edition', (r) => (r.contentVersion = '9.9.9')],
  [
    'missing pair',
    (r) => {
      r.currentNodeId = null;
      r.narrativeState = null;
    },
  ],
  ['missing node', (r) => (r.currentNodeId = null)],
  ['missing state', (r) => (r.narrativeState = null)],
  ['unknown node', (r) => (r.currentNodeId = 'elsewhere')],
  ['unknown field', (r) => (r.narrativeState = { ...state('RESCUE'), counters: {} })],
  ['text version', (r) => (r.narrativeState = { ...state('RESCUE'), schemaVersion: '1' })],
  [
    'extra variable',
    (r) =>
      (r.narrativeState = {
        schemaVersion: 1,
        variables: { ...state('RESCUE').variables, extra: true },
      }),
  ],
  [
    'missing variable',
    (r) => (r.narrativeState = { schemaVersion: 1, variables: { 'sluice-choice': 'RESCUE' } }),
  ],
  [
    'text boolean',
    (r) =>
      (r.narrativeState = {
        schemaVersion: 1,
        variables: { 'sluice-choice': 'RESCUE', 'heard-report': 'false' },
      }),
  ],
  ['unknown symbol', (r) => (r.narrativeState = state('DELAY'))],
  ['unreachable pair', (r) => (r.narrativeState = state('RESCUE', true))],
  ['reachable pair with the wrong assignments', (r) => (r.narrativeState = state('ALARM'))],
  ['reachable pair with the wrong node', (r) => (r.currentNodeId = 'current')],
  ['wrong final version', (r) => (r.version = 2)],
  ['missing receipt', (r) => r.decisions.splice(1, 1)],
  ['wrong campaign run', (r) => (r.decisions[0].campaignRunId = id(6))],
  ['wrong owner', (r) => (r.decisions[0].userId = id(6))],
  ['wrong edition', (r) => (r.decisions[1].contentVersion = '1.0.0')],
  ['broken fingerprint', (r) => (r.decisions[1].requestFingerprint = 'a'.repeat(64))],
  ['wrong initial source', (r) => (r.decisions[0].fromNodeId = 'refuge')],
  ['broken continuity', (r) => (r.decisions[2].fromNodeId = 'low-quarter')],
  ['invalid edge', (r) => (r.decisions[1] = decision(1, 'sluice', 'not-a-choice', 'current'))],
  ['wrong destination', (r) => (r.decisions[1].toNodeId = 'low-quarter')],
  ['broken revision pair', (r) => (r.decisions[1].versionAfter = 3)],
  [
    'revision gap',
    (r) =>
      (r.decisions[1] = {
        ...decision(4, 'sluice', 'rescue-ferrywoman', 'current'),
        createdAt: new Date(2),
      }),
  ],
  [
    'receipt after the end',
    (r) => {
      r.status = 'ENDED';
      r.outcome = 'closed';
      r.endedAt = new Date(2);
    },
  ],
  ['receipt before creation', (r) => (r.decisions[0].createdAt = new Date(-1))],
  ['non-monotonic receipt time', (r) => (r.decisions[1].createdAt = new Date(0))],
  ['receipt newer than the run', (r) => (r.decisions[2].createdAt = new Date(4))],
];

it.each(damage)('rejects %s without rewriting the aggregate', (_name, corrupt) => {
  const run = refuge();
  corrupt(run);
  const copy = structuredClone(run);
  expect(() => campaignDetail(run, pilot)).toThrow(inconsistent);
  expect(run).toStrictEqual(copy);
});

it('rejects a blocked report even if the final state is reachable on the other route', () => {
  const run = refuge();
  run.decisions.push(decision(3, 'refuge', 'hear-lookouts', 'lookouts'));
  run.version = 4;
  run.updatedAt = new Date(4);
  run.currentNodeId = 'lookouts';
  run.narrativeState = state('ALARM', true);
  expect(() => campaignDetail(run, pilot)).toThrow(inconsistent);
});

function passivate(run: Run, status: 'SUCCESSION_PENDING' | 'ENDED') {
  run.status = status;
  if (status === 'ENDED') {
    run.endedAt = run.updatedAt;
    run.outcome = 'closed';
  }
  const hero = run.party.characters[0];
  hero.isProtagonist = false;
  hero.partySlot = null;
}

it.each(['SUCCESSION_PENDING', 'ENDED'] as const)(
  'projects %s without an inferred class',
  (status) => {
    const run = initial();
    passivate(run, status);
    const detail = campaignDetail(run, pilot);
    expect(detail.currentProtagonistId).toBeNull();
    expect(detail.party.characters).toEqual([]);
    expect(detail.narrative?.choices).toEqual([]);
    expect(detail.narrative?.paragraphs).toEqual([
      'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
    ]);
  },
);

it('retains the real class after closing but never offers another choice', () => {
  const run = initial();
  run.status = 'ENDED';
  run.endedAt = run.updatedAt;
  run.outcome = 'closed';
  const detail = campaignDetail(run, pilot);
  expect(detail.currentProtagonistId).toBe(id(4));
  expect(detail.narrative?.choices).toEqual([]);
  expect(detail.narrative?.paragraphs[1]).toBe(
    'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
  );
  run.party.characters[0].classId = 'bard';
  expect(() => campaignDetail(run, pilot)).toThrow(inconsistent);
});

// Ambas clases pasan por los mismos nodos sin variables, pero cada una debe
// utilizar sus dos opciones. Validar cada recibo por separado aceptaría la mezcla.
function restrictedEdition(): CampaignEdition {
  const classes = ['fighter', 'wizard'] as const;
  const node = { title: 'Cruce', fragments: [{ text: 'Hay dos caminos.', when: [] }], tags: [] };
  function path(from: string, to: string, classId: NarrativeClassId) {
    return {
      choiceId: from + '-' + classId,
      label: 'Continuar',
      targetNodeId: to,
      when: [{ kind: 'CLASS_IS', classId }],
      unavailable: { mode: 'HIDE' },
      effects: [],
      tags: [],
      showInRecap: false,
      recap: 'Se cruzó el puente.',
    };
  }
  const graph = {
    initialNodeId: 'start',
    variables: [],
    nodes: [
      {
        ...node,
        kind: 'SCENE',
        nodeId: 'start',
        choices: classes.map((c) => path('enter', 'bridge', c)),
      },
      {
        ...node,
        kind: 'SCENE',
        nodeId: 'bridge',
        choices: classes.map((c) => path('cross', 'end', c)),
      },
      { ...node, kind: 'CHECKPOINT', nodeId: 'end', choices: [] },
    ],
  };
  return { ...pilot, classes, narrative: validateNarrativeGraph(graph, classes) };
}

it('requires one permitted class compatible with the entire passive history', () => {
  const edition = restrictedEdition();
  const run: Run = {
    ...initial(),
    currentNodeId: 'end',
    narrativeState: { schemaVersion: 1, variables: {} },
    version: 2,
    updatedAt: new Date(2),
    decisions: [
      decision(0, 'start', 'enter-wizard', 'bridge'),
      decision(1, 'bridge', 'cross-wizard', 'end'),
    ],
  };
  expect(() => campaignDetail(run, edition)).toThrow(inconsistent);
  run.party.characters[0].classId = 'wizard';
  expect(campaignDetail(run, edition).currentProtagonistId).toBe(id(4));
  run.party.characters[0].classId = 'cleric';
  expect(() => campaignDetail(run, edition)).toThrow(inconsistent);
  run.party.characters[0].classId = 'fighter';
  passivate(run, 'SUCCESSION_PENDING');
  expect(campaignDetail(run, edition).narrative?.currentNodeId).toBe('end');
  run.decisions[0] = decision(0, 'start', 'enter-fighter', 'bridge');
  expect(() => campaignDetail(run, edition)).toThrow(inconsistent);
});
