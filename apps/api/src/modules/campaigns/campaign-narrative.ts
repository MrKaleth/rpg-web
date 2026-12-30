import { isDeepStrictEqual } from 'node:util';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  applyNarrativeChoice,
  createNarrativeState,
  NarrativeError,
  narrativePositionSchema,
  projectNarrative,
  type NarrativePosition,
  type ValidatedNarrativeGraph,
} from '@rpg/engine';
import type { CampaignDecision } from '../../generated/prisma/client.js';
import type { CampaignEdition, ClassId } from '../content/campaigns.js';
import { inconsistentCampaign } from './campaign-errors.js';
import { decisionFingerprint } from './campaign-request.js';
import type { CampaignRecord } from './campaign.repository.js';

type Graph = ValidatedNarrativeGraph;

// La posición persistida es la fuente de verdad. Solo se usan las transiciones históricas para contrastarla.
export function checkPosition(
  graph: Graph,
  { currentNodeId, narrativeState }: Pick<CampaignRecord, 'currentNodeId' | 'narrativeState'>,
  classId: ClassId | null,
) {
  const result = narrativePositionSchema.safeParse({ currentNodeId, narrativeState });
  if (!result.success || !graph.resolve(result.data, classId)) inconsistentCampaign();
  return result.data;
}

export function receiptChoice(graph: Graph, row: CampaignDecision) {
  const choice = graph.definition.nodes
    .find((n) => n.nodeId === row.fromNodeId)
    ?.choices.find((c) => c.choiceId === row.choiceId);
  if (
    !choice ||
    choice.targetNodeId !== row.toNodeId ||
    !Number.isInteger(row.versionBefore) ||
    row.versionBefore < 0 ||
    row.versionAfter > 2147483647 ||
    row.versionAfter !== row.versionBefore + 1 ||
    !Number.isFinite(row.createdAt.getTime()) ||
    row.requestFingerprint !==
      decisionFingerprint(row.campaignRunId, row.versionBefore, row.choiceId)
  )
    inconsistentCampaign();
  return choice;
}

function followsPath(
  graph: Graph,
  classId: ClassId,
  decisions: CampaignDecision[],
  current: NarrativePosition,
) {
  let cursor = createNarrativeState(graph);
  for (const row of decisions) {
    if (cursor.currentNodeId !== row.fromNodeId) return false;
    try {
      cursor = applyNarrativeChoice(graph, cursor, classId, row.choiceId).position;
    } catch (error) {
      if (error instanceof NarrativeError) return false;
      throw error;
    }
    if (cursor.currentNodeId !== row.toNodeId) return false;
  }
  return isDeepStrictEqual(cursor, current);
}

export function checkHistory(
  run: CampaignRecord,
  graph: Graph,
  position: NarrativePosition,
  classId: ClassId | null,
  decisions: CampaignDecision[],
) {
  if (run.version !== decisions.length || run.updatedAt < run.createdAt) inconsistentCampaign();
  const recap: { versionAfter: number; text: string }[] = [];
  let previous = run.createdAt;
  for (const [i, row] of decisions.entries()) {
    if (
      row.campaignRunId !== run.id ||
      row.userId !== run.userId ||
      row.contentVersion !== run.contentVersion ||
      row.versionBefore !== i ||
      row.createdAt < previous ||
      row.createdAt > run.updatedAt ||
      (run.endedAt !== null && row.createdAt > run.endedAt)
    )
      inconsistentCampaign();
    const choice = receiptChoice(graph, row);
    previous = row.createdAt;
    if (choice.showInRecap) recap.push({ versionAfter: row.versionAfter, text: choice.recap });
  }
  if (run.status === 'ACTIVE' && previous.getTime() !== run.updatedAt.getTime())
    inconsistentCampaign();
  // Sin ficha vigente, una misma clase permitida debe poder recorrer todo el historial.
  const candidates = classId === null ? graph.classes : [classId];
  if (!candidates.some((candidate) => followsPath(graph, candidate, decisions, position)))
    inconsistentCampaign();
  return recap;
}

export function narrativeDetail(
  run: CampaignRecord & { decisions: CampaignDecision[] },
  edition: CampaignEdition,
  classId: ClassId | null,
) {
  const graph = edition.narrative;
  if (!graph) {
    if (run.currentNodeId !== null || run.narrativeState !== null || run.decisions.length)
      inconsistentCampaign();
    return null;
  }
  const position = checkPosition(graph, run, classId);
  const recap = checkHistory(run, graph, position, classId, run.decisions);
  const { currentNodeId, kind, title, paragraphs, choices } = projectNarrative(
    graph,
    position,
    classId,
  );
  return {
    currentNodeId,
    kind,
    title,
    paragraphs,
    choices: run.status === 'ACTIVE' ? choices : [],
    recap,
  };
}

export function advance(
  graph: Graph,
  current: NarrativePosition,
  classId: ClassId,
  choiceId: string,
) {
  try {
    const next = applyNarrativeChoice(graph, current, classId, choiceId);
    checkPosition(graph, next.position, classId);
    return next;
  } catch (error) {
    if (error instanceof NarrativeError && error.code === 'CHOICE_NOT_AVAILABLE')
      throw new UnprocessableEntityException({ code: 'CHOICE_NOT_AVAILABLE' });
    if (error instanceof NarrativeError) inconsistentCampaign();
    throw error;
  }
}
