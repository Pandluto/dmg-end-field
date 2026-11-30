import type { SkillButtonBuff } from '../../types/storage';

interface TimelineBuffListPanelProps {
  buffs: SkillButtonBuff[];
  totalBuffCount: number;
  stackCounts: Record<string, number>;
  onRemove: (buffId: string) => void;
  onToggleDisabled: (buffId: string) => void;
  isDisabled: (buffId: string) => boolean;
  onDecrement: (buffId: string) => void;
  onIncrement: (buff: SkillButtonBuff) => void;
  onSetStacks: (buffId: string, count: number) => void;
  sourceFilter: string;
  sourceOptions: Array<{ key: string; label: string }>;
  onSourceFilterChange: (source: string) => void;
  onClearAll: () => void;
  onEnableAll: () => void;
  onDisableAll: () => void;
  onResetStacks: () => void;
}

function getMaxStacks(buff: SkillButtonBuff): number {
  return typeof buff.maxStacks === 'number' && Number.isFinite(buff.maxStacks)
    ? Math.max(1, Math.floor(buff.maxStacks))
    : 1;
}

export function TimelineBuffListPanel({
  buffs,
  totalBuffCount,
  stackCounts,
  onRemove,
  onToggleDisabled,
  isDisabled,
  onDecrement,
  onIncrement,
  onSetStacks,
  sourceFilter,
  sourceOptions,
  onSourceFilterChange,
  onClearAll,
  onEnableAll,
  onDisableAll,
  onResetStacks,
}: TimelineBuffListPanelProps) {
  const hasBuffs = totalBuffCount > 0;
  const hasCountableBuffs = buffs.some((buff) => buff.category === 'countable');
  return (
    <section className="timeline-detail-card timeline-buff-list-card">
      <header className="timeline-buff-list-head">
        <h3>已选 Buff</h3>
        <select
          value={sourceFilter}
          onChange={(event) => onSourceFilterChange(event.target.value)}
          disabled={!hasBuffs || sourceOptions.length <= 1}
          aria-label="按 Buff 来源筛选"
        >
          {sourceOptions.map((option) => (
            <option key={option.key} value={option.key}>{option.label}</option>
          ))}
        </select>
      </header>
      <div className="timeline-buff-bulk-actions" aria-label="Buff 批量操作">
        <button type="button" onClick={onEnableAll} disabled={!hasBuffs}>全启</button>
        <button type="button" onClick={onDisableAll} disabled={!hasBuffs}>全停</button>
        <button type="button" onClick={onResetStacks} disabled={!hasCountableBuffs}>重置层数</button>
        <button type="button" onClick={onClearAll} disabled={!hasBuffs}>清空</button>
      </div>
      <div className="timeline-buff-rows">
        {buffs.length === 0 ? <p className="timeline-detail-empty">暂无 Buff</p> : buffs.map((buff) => {
          const maxStacks = getMaxStacks(buff);
          const stackCount = Math.min(Math.max(stackCounts[buff.id] ?? maxStacks, 0), maxStacks);
          const label = buff.displayName || buff.name;
          const source = buff.sourceName || buff.source || '未知来源';
          return (
            <article className={`timeline-buff-row${isDisabled(buff.id) ? ' is-disabled' : ''}`} key={buff.id} aria-label={`${label}，${source}`}>
              <button
                type="button"
                className="timeline-buff-main"
                onContextMenu={(event) => {
                  event.preventDefault();
                  onToggleDisabled(buff.id);
                }}
              >
                <strong>{label}</strong>
                <span>{source}</span>
              </button>
              {buff.category === 'countable' ? (
                <div className="timeline-buff-stack">
                  <button type="button" aria-label={`减少 ${label} 层数`} onClick={() => onDecrement(buff.id)} disabled={stackCount <= 1}>−</button>
                  {buff.extraHitConfig?.mingheThunder ? (
                    <select aria-label={`设置 ${label} 层数`} value={stackCount}
                      onChange={(event) => onSetStacks(buff.id, Number(event.target.value))}>
                      {stackCount === 0 && <option value={0} disabled>0/{maxStacks}</option>}
                      {Array.from({ length: maxStacks }, (_, index) => index + 1).map((count) => (
                        <option key={count} value={count}>{count}/{maxStacks}</option>
                      ))}
                    </select>
                  ) : <span>{stackCount}/{maxStacks}</span>}
                  <button type="button" aria-label={`增加 ${label} 层数`} onClick={() => onIncrement(buff)} disabled={stackCount >= maxStacks}>＋</button>
                </div>
              ) : null}
              <button
                type="button"
                className="timeline-buff-delete"
                onClick={() => onRemove(buff.id)}
                title="删除 Buff"
                aria-label={`删除 ${label}`}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M8 4h8l1 2h4v2H3V6h4l1-2Zm1 6h2v7H9v-7Zm4 0h2v7h-2v-7Zm4-1h2l-1 11H6L5 9h2l.8 9h8.4L17 9Z" />
                </svg>
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
