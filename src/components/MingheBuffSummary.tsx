import type { SkillButtonBuff } from '../types/storage';

export function MingheBuffSummary({cards, counts, segmentFor}: {
  cards: SkillButtonBuff[];
  counts: Record<string, number>;
  segmentFor: (id: string) => { baseDamageFormulaText?: string; expectedText: string } | undefined;
}) {
  const selected = cards.filter((card) => card.extraHitConfig?.mingheThunder && counts[card.id] !== 0);
  if (!selected.length) return null;
  return <section className="timeline-detail-card timeline-mechanic-panel" data-minghe-manual-buffs>
    <h3>殷雷引爆</h3>
    {selected.map((card) => {
      const segment = segmentFor(card.id);
      return <div key={card.id}>
        <p>{card.displayName} · {counts[card.id] ?? card.maxStacks ?? 1} / 12 层</p>
        <output>电磁基础伤害 · {segment?.baseDamageFormulaText ?? '请在队伍里配置明河。'}</output>
        {segment && <p>计入排轴 · {segment.expectedText}</p>}
      </div>;
    })}
  </section>;
}
