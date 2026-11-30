export function normalizeWeaponType(value: unknown): string {
  const type = typeof value === 'string' ? value.trim() : '';
  return type === '施术单元' ? '法术单元' : type;
}
