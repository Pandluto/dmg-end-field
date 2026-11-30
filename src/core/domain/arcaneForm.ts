type ArcaneForm = 'arcane-intellect' | 'arcane-will';

export const arcaneFormNames: Record<ArcaneForm, string> = {
  'arcane-intellect': '智识·诀',
  'arcane-will': '意志·诀',
};

export function arcaneFormStatus(id: string, panel?: { intelligence?: number; will?: number } | null) {
  if (id !== 'arcane-intellect' && id !== 'arcane-will') return undefined;
  const { intelligence, will } = panel ?? {};
  if (intelligence === undefined || will === undefined || !Number.isFinite(intelligence) || !Number.isFinite(will)) return undefined;
  const actual: ArcaneForm = will > intelligence ? 'arcane-will' : 'arcane-intellect';
  return { actual, matches: id === actual, label: `智识 ${intelligence}、意志 ${will}，实战为${arcaneFormNames[actual]}。` };
}
