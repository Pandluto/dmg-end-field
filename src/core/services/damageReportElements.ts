import type { DamageTotals } from '../calculators/timelineMechanics';

const reportElementLabels: Record<string, string> = {
  physical: '物理',
  fire: '灼热',
  electric: '电磁',
  ice: '寒冷',
  nature: '自然',
  magic: '法术',
  物理: '物理',
  火: '灼热',
  雷: '电磁',
  冰: '寒冷',
};

export function summarizeDamageReportElements(hits: readonly (DamageTotals & { element: string })[]) {
  const byElement = new Map<string, DamageTotals>();
  for (const hit of hits) {
    if (!hit.expected && !hit.crit && !hit.nonCrit) continue;
    const label = Object.prototype.hasOwnProperty.call(reportElementLabels, hit.element)
      ? reportElementLabels[hit.element] : hit.element || '未分类';
    const total = byElement.get(label) ?? { expected: 0, crit: 0, nonCrit: 0 };
    total.expected += hit.expected;
    total.crit += hit.crit;
    total.nonCrit += hit.nonCrit;
    byElement.set(label, total);
  }
  return [...byElement].map(([element, totals]) => ({ element, ...totals }));
}

export type DamageReportElementRow = ReturnType<typeof summarizeDamageReportElements>[number];
