import { calculateSuiInkDamage } from './operatorMechanics';

export const SUI_OPERATOR = 'chr_0036_jsspsi';
export const INK_SETTLEMENT_SKILL = 'skill-B-4';
export const INK_SETTLEMENT_NAME = '笔意结算';
export const INK_SETTLEMENT_ELEMENT = 'ice';

export interface DamageTotals {
  expected: number;
  crit: number;
  nonCrit: number;
}

export interface InkHitRef {
  actionId: string;
  hitKey: string;
}

export const targetLayerMarkerLabels = {
  fracture: '破防', fire: '灼热附着', electric: '电磁附着', ice: '寒冷附着', nature: '自然附着',
} as const;
export type TargetLayerMarker = keyof typeof targetLayerMarkerLabels;

export interface TimelineCombatFacts {
  manualOperatorBuffs?: true;
  atSeconds?: number;
  mingheSprintHits?: number;
  currentUltimateRotation?: true;
  currentPeriodicDamage?: true;
  inkSelection?: InkHitRef[];
  inkExcludedActors?: string[];
  inkOverride?: number;
  targetLayerMarkers?: Partial<Record<TargetLayerMarker, number>>;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function inkHitRefKey(ref: InkHitRef): string {
  return JSON.stringify([ref.actionId, ref.hitKey]);
}

export function normalizeCombatFacts(raw: unknown): TimelineCombatFacts | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const result: TimelineCombatFacts = {};
  if (src.manualOperatorBuffs === true) result.manualOperatorBuffs = true;
  if (src.currentUltimateRotation === true) result.currentUltimateRotation = true;
  if (src.currentPeriodicDamage === true) result.currentPeriodicDamage = true;
  const sprintHits = finite(src.mingheSprintHits);
  if (sprintHits !== undefined && Number.isSafeInteger(sprintHits) && sprintHits <= 7) {
    result.mingheSprintHits = sprintHits;
  }
  const atSeconds = finite(src.atSeconds);
  if (atSeconds !== undefined) result.atSeconds = atSeconds;
  const override = finite(src.inkOverride);
  if (override !== undefined) result.inkOverride = override;
  if (src.targetLayerMarkers && typeof src.targetLayerMarkers === 'object') {
    const rawMarkers = src.targetLayerMarkers as Record<string, unknown>;
    const entries = Object.keys(targetLayerMarkerLabels).flatMap((key) => {
      const count = finite(rawMarkers[key]);
      return count !== undefined && Number.isInteger(count) && count <= 4 ? [[key, count]] : [];
    });
    if (entries.length) result.targetLayerMarkers = Object.fromEntries(entries);
  }
  if (Array.isArray(src.inkSelection)) {
    const unique = new Map<string, InkHitRef>();
    for (const entry of src.inkSelection) {
      if (!entry || typeof entry !== 'object') continue;
      const {actionId, hitKey} = entry as Record<string, unknown>;
      if (typeof actionId !== 'string' || !actionId.trim() || typeof hitKey !== 'string' || !hitKey.trim()) continue;
      const ref = { actionId, hitKey };
      unique.set(inkHitRefKey(ref), ref);
    }
    if (unique.size) result.inkSelection = [...unique.values()];
  }
  if (Array.isArray(src.inkExcludedActors)) {
    const ids = new Set(src.inkExcludedActors.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())));
    if (ids.size) result.inkExcludedActors = [...ids];
  }
  return Object.keys(result).length ? result : undefined;
}

export function isInkSettlement(characterId?: string, skillId?: string): boolean {
  return characterId === SUI_OPERATOR && skillId === INK_SETTLEMENT_SKILL;
}

export interface MechanicAction {
  id: string;
  characterId: string;
  runtimeSkillId?: string;
  nodeNumber?: number;
  facts?: TimelineCombatFacts;
  characterName?: string;
  skillName?: string;
  skillLevel?: string;
  potential?: number;
  inkRateBonus?: number;
  hits: (DamageTotals & { key: string; name?: string; disabled?: boolean })[];
}

export interface InkRecordedHit extends DamageTotals, InkHitRef {
  characterId: string;
  characterName: string;
  label: string;
  node: number;
}

export interface InkSettlementResult {
  actionId: string;
  rate: number;
  selection: readonly InkHitRef[];
  excludedActors: readonly string[];
  candidates: InkRecordedHit[];
  nodes: number[];
  defaultStartNode?: number;
  defaultEndNode?: number;
  hits: InkRecordedHit[];
  recorded: DamageTotals;
  explosion: DamageTotals;
  override?: number;
}

export interface MechanicEvent extends DamageTotals {
  kind: 'ink';
  buttonId: string;
  ownerId: string;
  label: string;
  element: typeof INK_SETTLEMENT_ELEMENT;
}

export interface MechanicReplay {
  events: MechanicEvent[];
  settlements: InkSettlementResult[];
}

export function replayTimelineMechanics(actions: readonly MechanicAction[]): MechanicReplay {
  const positioned = actions.map((action, index) => ({ action, node: action.nodeNumber ?? index + 1 }));
  const sources = positioned.filter(({ action }) => isInkSettlement(action.characterId, action.runtimeSkillId));
  const result: MechanicReplay = { events: [], settlements: [] };
  if (!sources.length) return result;

  const candidatesByRef = new Map<string, InkRecordedHit>();
  for (const { action, node } of positioned) {
    if (isInkSettlement(action.characterId, action.runtimeSkillId)) continue;
    for (const hit of action.hits) {
      if (hit.disabled) continue;
      const candidate: InkRecordedHit = {
        actionId: action.id,
        hitKey: hit.key,
        characterId: action.characterId,
        characterName: action.characterName ?? action.characterId,
        label: [action.characterName ?? action.characterId, action.skillName, hit.name ?? hit.key].filter(Boolean).join(' · '),
        node,
        expected: hit.expected,
        crit: hit.crit,
        nonCrit: hit.nonCrit,
      };
      candidatesByRef.set(inkHitRefKey(candidate), candidate);
    }
  }
  const candidates = [...candidatesByRef.values()];

  for (const { action: source, node } of sources) {
    const selection = source.facts?.inkSelection ?? [];
    const excludedActors = source.facts?.inkExcludedActors ?? [];
    const selectedKeys = new Set(selection.map(inkHitRefKey));
    const excluded = new Set(excludedActors);
    const hits = candidates.filter((hit) => selectedKeys.has(inkHitRefKey(hit)) && !excluded.has(hit.characterId));
    const otherPositions = positioned.filter((entry) => entry.action.id !== source.id);
    const nodes = [...new Set(otherPositions.map((entry) => entry.node))].sort((a, b) => a - b);
    const previousNodes = nodes.filter((entry) => entry < node);
    const priorOpener = otherPositions.reduce<number | undefined>((latest, entry) => (
      entry.node < node && entry.node > (latest ?? 0) &&
      entry.action.characterId === SUI_OPERATOR && entry.action.runtimeSkillId === 'skill-B-1'
        ? entry.node : latest
    ), undefined);
    const recorded = { expected: 0, crit: 0, nonCrit: 0 };
    for (const hit of hits) {
      recorded.expected += hit.expected;
      recorded.crit += hit.crit;
      recorded.nonCrit += hit.nonCrit;
    }
    const rate = calculateSuiInkDamage(1, source.skillLevel ?? 'L9', source.inkRateBonus === undefined && (source.potential ?? 0) >= 1).rate + (source.inkRateBonus ?? 0);
    const override = source.facts?.inkOverride;
    const explosion = {
      expected: override ?? recorded.expected * rate,
      crit: override ?? recorded.crit * rate,
      nonCrit: override ?? recorded.nonCrit * rate,
    };
    result.settlements.push({
      actionId: source.id, selection, excludedActors, candidates, nodes, hits, rate, recorded, explosion, override,
      defaultStartNode: priorOpener ?? previousNodes[0] ?? nodes[0],
      defaultEndNode: previousNodes[previousNodes.length - 1] ?? nodes[0],
    });
    if (hits.length || override !== undefined) {
      result.events.push({
        ...explosion, kind: 'ink', buttonId: source.id, ownerId: source.characterId,
        label: INK_SETTLEMENT_NAME, element: INK_SETTLEMENT_ELEMENT,
      });
    }
  }
  return result;
}
