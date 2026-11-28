import { useState } from 'react';
import { inkHitRefKey, type DamageTotals, type InkHitRef, type InkSettlementResult } from '../core/calculators/timelineMechanics';
import { normalizeAssetUrl } from '../utils/assetResolver';
import './InkWindowView.css';

const { format } = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });

function DamageValues({ expected, crit, nonCrit }: DamageTotals) {
  return <><td>{format(expected)}</td><td>{format(crit)}</td><td>{format(nonCrit)}</td></>;
}

export function InkSettlementDetail({ settlement, actors, onSelectionChange, onExcludedActorsChange, onOverride }: {
  settlement: InkSettlementResult;
  actors: readonly { id: string; name: string; avatarUrl?: string }[];
  onSelectionChange: (hits: InkHitRef[]) => void;
  onExcludedActorsChange: (ids: string[]) => void;
  onOverride: (value?: number) => void;
}) {
  const [rangeStart, setRangeStart] = useState<number>();
  const [rangeEnd, setRangeEnd] = useState<number>();
  const start = rangeStart !== undefined && settlement.nodes.includes(rangeStart) ? rangeStart : settlement.defaultStartNode;
  const end = rangeEnd !== undefined && settlement.nodes.includes(rangeEnd) ? rangeEnd : settlement.defaultEndNode;
  const selected = new Set(settlement.selection.map(inkHitRefKey));
  const excluded = new Set(settlement.excludedActors);
  const shownHits = settlement.candidates.filter((hit) => !excluded.has(hit.characterId));
  const knownActors = new Map(actors.map((actor) => [actor.id, actor]));
  const hitActors = [...new Map(settlement.candidates.map((hit) => [hit.characterId, hit.characterName]))];
  const toggle = (hit: InkHitRef, checked: boolean) => {
    const key = inkHitRefKey(hit);
    const next = settlement.selection.filter((candidate) => inkHitRefKey(candidate) !== key);
    if (checked) next.push(hit);
    onSelectionChange(next.map(({ actionId, hitKey }) => ({ actionId, hitKey })));
  };
  const selectRange = () => {
    if (start === undefined || end === undefined) return;
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    const added = shownHits
      .filter((hit) => hit.node >= low && hit.node <= high && !selected.has(inkHitRefKey(hit)))
      .map(({ actionId, hitKey }) => ({ actionId, hitKey }));
    onSelectionChange([...settlement.selection, ...added]);
  };

  return (
    <section className="ink-settlement" data-ink-settlement-detail>
      <h3>笔意结算</h3>
      <p>寒冷 · 笔意结算为真实伤害，不受 Buff 影响。</p>
      <fieldset className="ink-hit-selection" aria-label="选择笔意记录命中">
        <legend>选择记录的命中</legend>
        {settlement.nodes.length > 0 && (
          <div className="ink-hit-range">
            <label>起点
              <select value={start} onChange={(event) => setRangeStart(Number(event.currentTarget.value))}>
                {settlement.nodes.map((node) => <option key={node} value={node}>节点 {node}</option>)}
              </select>
            </label>
            <label>终点
              <select value={end} onChange={(event) => setRangeEnd(Number(event.currentTarget.value))}>
                {settlement.nodes.map((node) => <option key={node} value={node}>节点 {node}</option>)}
              </select>
            </label>
            <button type="button" onClick={selectRange}>选这一段</button>
          </div>
        )}
        {hitActors.length > 0 && (
          <div className="ink-hit-actors" role="group" aria-label="按干员筛选命中">
            {hitActors.map(([id, name]) => {
              const avatar = knownActors.get(id)?.avatarUrl;
              return (
                <button
                  key={id}
                  type="button"
                  role="switch"
                  aria-checked={!excluded.has(id)}
                  aria-label={`记录${name}的命中`}
                  onClick={() => onExcludedActorsChange(excluded.has(id)
                    ? settlement.excludedActors.filter((actor) => actor !== id)
                    : [...settlement.excludedActors, id])}
                >
                  {avatar && <img src={normalizeAssetUrl(avatar)} alt="" />}
                  {name}
                </button>
              );
            })}
          </div>
        )}
        {shownHits.length === 0 && <p>{settlement.candidates.length ? '当前筛选没有可选命中。' : '排轴暂无可选命中。'}</p>}
        <div className="ink-hit-options">
          {shownHits.map((hit) => (
            <label key={inkHitRefKey(hit)}>
              <input
                type="checkbox"
                checked={selected.has(inkHitRefKey(hit))}
                onChange={(event) => toggle(hit, event.currentTarget.checked)}
              />
              <span>节点 {hit.node} · {hit.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p>已选 {settlement.hits.length} 击 · 记录比例 <strong>{format(settlement.rate * 100)}%</strong></p>
      <table aria-label="笔意记录清单">
        <thead><tr><th scope="col">记录命中</th><th scope="col">期望</th><th scope="col">暴击</th><th scope="col">非暴</th></tr></thead>
        <tbody>
          {settlement.hits.map((hit) => (
            <tr key={inkHitRefKey(hit)}><th scope="row">节点 {hit.node} · {hit.label}</th><DamageValues {...hit} /></tr>
          ))}
        </tbody>
        <tfoot><tr data-ink-recorded><th scope="row">合计</th><DamageValues {...settlement.recorded} /></tr></tfoot>
      </table>
      <label className="ink-override">
        <span>手动覆盖固定伤害</span>
        <input
          aria-label="手动覆盖爆发伤害"
          type="number"
          min={0}
          step="any"
          placeholder="三列同值（选填）"
          value={settlement.override ?? ''}
          onChange={(event) => {
            const input = event.currentTarget;
            const value = input.valueAsNumber;
            if (!input.value) onOverride(undefined);
            else if (Number.isFinite(value) && value >= 0) onOverride(value);
          }}
        />
      </label>
      <table aria-label="笔意爆发三列">
        <thead><tr><th scope="col">固定伤害</th><th scope="col">期望</th><th scope="col">暴击</th><th scope="col">非暴</th></tr></thead>
        <tbody><tr data-ink-output><th scope="row">{settlement.override === undefined ? '结算' : '手动覆盖'}</th><DamageValues {...settlement.explosion} /></tr></tbody>
      </table>
    </section>
  );
}
