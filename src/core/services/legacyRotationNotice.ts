import type { SkillButtonBuff } from '../../types/storage';

interface RotationAction {
  id: string;
  characterId?: string;
  runtimeSkillId?: string;
  skillType: string;
  nodeIndex?: number;
  skillDisplayName?: string;
}

const migration = [
  {
    actor: 'yifeng',
    name: '冷冻射手',
    message: '伊冯的旧终结技现在只开启强化状态。请补强化普攻和最后重击，目标冻结时给重击挂冻结追加 Buff。',
  },
  {
    actor: 'tifeng',
    name: '冰山呼告',
    message: '提弗洛斯的旧终结技现在只计强力箭。请给之后的空中普攻挂箭雨 Buff，前四次用普通箭雨，第五次用强化箭雨。',
  },
];

export const OPEN_MIGRATION_BUFFS = 'timeline-open-migration-buffs';

export function isMigratedUltimate(action: Omit<RotationAction, 'id'>): boolean {
  const entry = migration.find(({ actor }) => actor === action.characterId);
  return Boolean(entry && action.skillType === 'Q' &&
    (action.runtimeSkillId === 'skill-Q-1' || action.skillDisplayName === entry.name));
}

function isAerialAttack(action: RotationAction): boolean {
  return action.runtimeSkillId === 'skill-A-2' || action.runtimeSkillId === 'skill-A-5' ||
    action.runtimeSkillId === 'skill-A-6' || /空中射击|浮空射击|浮空普攻/.test(action.skillDisplayName ?? '');
}

export function legacyRotationNotices(
  actions: readonly RotationAction[],
  getState: (id: string) => { current?: boolean; dismissed?: boolean },
  buffsOn: (id: string) => readonly SkillButtonBuff[],
) {
  const notices: { message: string; target: string; source: string; actor: string }[] = [];
  for (const { actor, message } of migration) {
    const team = actions.filter((action) => action.characterId === actor)
      .sort((a, b) => (a.nodeIndex ?? 0) - (b.nodeIndex ?? 0));
    const historicalOpeners = team.filter((action) => isMigratedUltimate(action) && !getState(action.id).current);
    if (historicalOpeners.some((action) => getState(action.id).dismissed)) continue;
    for (const opener of historicalOpeners) {
      const following = team.slice(team.indexOf(opener) + 1);
      const nextOpener = following.findIndex(isMigratedUltimate);
      const attacks = (nextOpener < 0 ? following : following.slice(0, nextOpener))
        .filter((action) => action.skillType === 'A');
      const candidates = actor === 'tifeng' ? attacks.filter(isAerialAttack) : attacks;
      const addressed = actor === 'yifeng'
        ? candidates.some((action) => action.runtimeSkillId === 'skill-A-4' || action.runtimeSkillId === 'skill-A-5')
        : candidates.some((action) => buffsOn(action.id).some((buff) => (
            buff.extraHitConfig?.attackOrder === 'rain' || buff.extraHitConfig?.attackOrder === 'finalRain'
          )));
      if (!addressed) {
        notices.push({ message, actor, source: opener.id, target: candidates[0]?.id ?? opener.id });
        break;
      }
    }
  }
  return notices;
}
