const DATA_VERSION_PATTERN = /^(\d{8}\.\d{6})\.([a-f0-9]{8})$/;

export const OFFICIAL_DATA_UPDATE_DISMISS_KEY = 'dmg-endfield.official-data-update-dismissed.v1';
export const OFFICIAL_DATA_UPDATE_FOCUS_INTERVAL_MS = 10 * 60 * 1_000;

export function getOfficialDataUpdate(
  currentVersion: string,
  latestVersion: string,
  releaseVersion: string,
  notes?: string,
) {
  const current = DATA_VERSION_PATTERN.exec(currentVersion);
  const latest = DATA_VERSION_PATTERN.exec(latestVersion);
  // 数据版本与 stable 使用不同哈希。只比较发布时间，重发相同资料也不提示。
  if (!current || !latest || current[1] > latest[1] || current[2] === latest[2]) return null;
  return { currentVersion, latestVersion, releaseVersion, notes };
}
