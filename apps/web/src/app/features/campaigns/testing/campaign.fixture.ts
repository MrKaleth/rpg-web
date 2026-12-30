import { heroFixture } from '../../party/testing/party.fixture';
import type {
  Campaign,
  CampaignDetail,
  CampaignSummary,
  DecisionReceipt,
  NarrativeChoice,
} from '../models/campaign.model';

export const campaignFixture: Campaign = {
  campaignId: 'last-bell',
  title: 'La última campanada',
  description:
    'Cada noche, la campana de una torre vacía dobla por alguien que aún vive. Hoy ha sonado por ti.',
  contentVersion: '1.1.0',
  rulesetVersion: 'xp-v1',
  progressionMode: 'XP',
  initialLevel: 1,
  levelCap: 2,
  maxSuccessions: 1,
  classes: [
    {
      classId: 'fighter',
      name: 'Guerrero',
      description: 'Resiste los golpes en primera línea y ataca con su espada.',
      maxHp: 12,
      attributes: {
        strength: 16,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 13,
        charisma: 8,
      },
      resourceLimits: {},
    },
    {
      classId: 'cleric',
      name: 'Clérigo',
      description: 'Cura a sus aliados y refuerza sus defensas.',
      maxHp: 10,
      attributes: {
        strength: 10,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 16,
        charisma: 13,
      },
      resourceLimits: { spell_slot_1: 2 },
    },
    {
      classId: 'wizard',
      name: 'Mago',
      description: 'Lanza fuego a un enemigo o alcanza a varios con una explosión arcana.',
      maxHp: 8,
      attributes: {
        strength: 8,
        dexterity: 14,
        constitution: 14,
        intelligence: 16,
        wisdom: 12,
        charisma: 10,
      },
      resourceLimits: { spell_slot_1: 2 },
    },
  ],
};

export const historicalCampaignFixture: Campaign = { ...campaignFixture, contentVersion: '1.0.0' };

function choice(
  choiceId: string,
  label: string,
  blockedReason: string | null = null,
): NarrativeChoice {
  return { choiceId, label, enabled: blockedReason === null, blockedReason };
}

const header = {
  campaignRunId: 'af54cf34-a78d-4272-8114-fa0e40331ba4',
  campaignId: campaignFixture.campaignId,
  title: campaignFixture.title,
  contentVersion: campaignFixture.contentVersion,
  status: 'ACTIVE',
  outcome: null,
  version: 0,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  endedAt: null,
} as const;
const protagonist = {
  id: 'ac1619ec-9f4b-4a64-a057-66a24fab96d9',
  name: 'Dario',
  classId: 'fighter',
  level: 1,
};
export const summaryFixture: CampaignSummary = { ...header, protagonist };
export const detailFixture: CampaignDetail = {
  ...header,
  rulesetVersion: 'xp-v1',
  progressionMode: 'XP',
  currentProtagonistId: protagonist.id,
  narrative: {
    currentNodeId: 'flood',
    kind: 'SCENE',
    title: 'La crecida',
    paragraphs: [
      'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
      'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
    ],
    choices: [choice('approach-sluice', 'Acercarse a la esclusa')],
    recap: [],
  },
  party: {
    id: '3994cf34-648a-4a7c-9a9c-421233136ba4',
    name: 'Grupo de campaña',
    characters: [
      {
        ...heroFixture(1, 0),
        ...protagonist,
        protagonistOrdinal: 1,
        attributes: campaignFixture.classes[0].attributes,
      },
    ],
  },
};

function otherRun(campaignRunId: string, partyId: string, heroId: string): CampaignDetail {
  return {
    ...detailFixture,
    campaignRunId,
    currentProtagonistId: heroId,
    party: {
      ...detailFixture.party,
      id: partyId,
      characters: [{ ...detailFixture.party.characters[0], id: heroId }],
    },
  };
}

export const historicalFixture: CampaignDetail = {
  ...otherRun(
    '13fcbb8c-5400-4b13-802c-5fd167549016',
    'e38086b7-7ce1-4274-8380-938fc3ea26d9',
    '1c8824a7-32bf-4306-9567-1c44fe89ee7e',
  ),
  contentVersion: historicalCampaignFixture.contentVersion,
  narrative: null,
};

const refuge = {
  currentNodeId: 'refuge',
  kind: 'SCENE',
  title: 'El refugio',
} as const;
const chapel =
  'En la capilla han tendido mantas sobre los bancos. Antes de cerrar las puertas queda tiempo para escuchar un relato o ayudar en la enfermería.';
const aid = choice('aid-wounded', 'Atender a los heridos');
const rescue = {
  versionAfter: 2,
  text: 'La barquera fue rescatada de la esclusa. El barrio quedó sin aviso.',
};
const alarm = {
  versionAfter: 2,
  text: 'La alarma de la esclusa permitió evacuar el barrio. Se perdió de vista a la barquera.',
};
const help = {
  versionAfter: 4,
  text: 'Se atendió a los heridos del refugio mientras se guardaban los mapas.',
};

export const rescueFixture: CampaignDetail = {
  ...detailFixture,
  version: 3,
  updatedAt: '2026-12-30T00:03:00.000Z',
  narrative: {
    ...refuge,
    paragraphs: [
      chapel,
      'La barquera espera junto al fuego. Los vigías siguen buscando vecinos en el barrio.',
    ],
    choices: [
      choice('hear-ferrywoman', 'Escuchar a la barquera'),
      choice(
        'hear-lookouts',
        'Escuchar a los vigías',
        'Los vigías siguen buscando vecinos en el barrio',
      ),
      aid,
    ],
    recap: [rescue],
  },
};

export const alarmFixture: CampaignDetail = {
  ...otherRun(
    '866c697e-8e53-4bf3-a4e1-877843133006',
    'ed5f089e-2257-4af0-821b-249098f10d56',
    '68d361ab-da44-4c8f-b83a-da712ea9bc7b',
  ),
  version: 3,
  updatedAt: '2026-12-30T00:03:00.000Z',
  narrative: {
    ...refuge,
    paragraphs: [
      chapel,
      'Los vigías han llegado con el primer grupo de familias. Entre los recién llegados nadie reconoce a la barquera.',
    ],
    choices: [choice('hear-lookouts', 'Escuchar a los vigías'), aid],
    recap: [alarm],
  },
};

export const lookoutsFixture: CampaignDetail = {
  ...alarmFixture,
  version: 4,
  updatedAt: '2026-12-30T00:04:00.000Z',
  narrative: {
    kind: 'SCENE',
    currentNodeId: 'lookouts',
    title: 'Los vigías',
    paragraphs: [
      'Uno de los vigías extiende un plano sobre el altar. Dos luces recorren el acceso a la torre y se cruzan en el portillo norte a cada campanada.',
    ],
    choices: [choice('secure-after-watch', 'Asegurar la puerta')],
    recap: [
      alarm,
      { versionAfter: 4, text: 'Los vigías explicaron la ronda del portillo norte de la torre.' },
    ],
  },
};

export const testimonyFixture: CampaignDetail = {
  ...rescueFixture,
  version: 4,
  updatedAt: '2026-12-30T00:04:00.000Z',
  narrative: {
    kind: 'SCENE',
    currentNodeId: 'testimony',
    title: 'El testimonio',
    paragraphs: [
      'La barquera dibuja con agua una curva bajo la torre. «Es el viejo canal de desagüe. A esta hora aún se puede pasar».',
    ],
    choices: [choice('secure-after-testimony', 'Asegurar la puerta')],
    recap: [
      rescue,
      {
        versionAfter: 4,
        text: 'La barquera reveló un paso bajo la torre por el canal de desagüe.',
      },
    ],
  },
};

export const infirmaryFixture: CampaignDetail = {
  ...rescueFixture,
  version: 4,
  updatedAt: '2026-12-30T00:04:00.000Z',
  narrative: {
    kind: 'SCENE',
    currentNodeId: 'infirmary',
    title: 'La enfermería',
    paragraphs: [
      'Una mano sostiene la lámpara mientras otra aprieta el vendaje. Cuando la última camilla queda libre, ya han guardado los mapas.',
    ],
    choices: [choice('secure-after-aid', 'Asegurar la puerta')],
    recap: [rescue, help],
  },
};

export const checkpointFixture: CampaignDetail = {
  ...infirmaryFixture,
  version: 5,
  updatedAt: '2026-12-30T00:05:00.000Z',
  narrative: {
    kind: 'CHECKPOINT',
    currentNodeId: 'refuge-secured',
    title: 'Refugio asegurado',
    paragraphs: [
      'La tranca encaja. Afuera vuelve a sonar la torre. Esta vez, desde el fondo de la capilla, alguien contesta en voz baja.',
      'La barquera está a salvo y la enfermería puede recibir a más vecinos. Sigue sin conocerse un paso hacia la torre.',
    ],
    choices: [],
    recap: [rescue, help],
  },
};

export const inactiveFixture: CampaignDetail = {
  ...detailFixture,
  status: 'SUCCESSION_PENDING',
  currentProtagonistId: null,
  party: { ...detailFixture.party, characters: [] },
  narrative: {
    ...detailFixture.narrative!,
    paragraphs: detailFixture.narrative!.paragraphs.slice(0, 1),
    choices: [],
  },
};

export const receiptFixture: DecisionReceipt = {
  decisionId: '77a0126f-4f2b-43f0-a339-314644e237a1',
  campaignRunId: rescueFixture.campaignRunId,
  choiceId: aid.choiceId,
  versionBefore: rescueFixture.version,
  versionAfter: infirmaryFixture.version,
  committedAt: infirmaryFixture.updatedAt,
};
