import { resolvePublicPath } from '../../utils/assetResolver';
import { fetchCurrentResourceRelease } from '../resources/resourceChannel';
import { fetchResourcePackageManifest, stageResourcePackage, verifyInstalledResourcePackageCache } from '../resources/resourcePackage';
import { fetchImagePackageManifest, stageImagePackage, verifyInstalledImagePackageCache } from '../resources/imagePackage';
import { activeSlot, clearLegacyReleaseCaches, DATA_CACHE, IMAGE_CACHE, publishRelease, readRelease, slotCache } from '../resources/releaseCache';
import { fetchDefaultLocalDataArchive, hasAnyAppliedIndependentLibraries, importNewOfficialExamples, normalizeLocalDataArchive, prepareLegacyOfficialCatalog, saveCurrentLocalDataPackage } from './localDataPackages';
import { activateOfficialCatalog, storeOfficialCatalog } from './officialCatalog';

type Status = { phase: 'idle' | 'busy' | 'done' | 'failed'; message: string };
let status: Status = { phase: 'idle', message: '' };
let running: Promise<void> | undefined;
const listeners = new Set<() => void>();
export const officialUpdateStatus = () => status;
export function subscribeOfficialUpdate(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function report(phase: Status['phase'], message: string) {
  status = { phase, message };
  listeners.forEach(listener => listener());
}

async function install() {
  report('busy', '正在检查更新…');
  const channel = await fetchCurrentResourceRelease({ fresh: true });
  const [dataManifest, imageManifest, current] = await Promise.all([
    fetchResourcePackageManifest({}, channel), fetchImagePackageManifest({}, channel), activeSlot(),
  ]);
  const previous = current && await readRelease(current);
  const previousVersion = current ? previous?.data.version : await prepareLegacyOfficialCatalog();
  if (channel.source === 'bundled' && previousVersion && previousVersion > dataManifest.version) {
    throw new Error('暂时无法取得最新资料，请稍后重试。');
  }
  // Repair the official SQLite copy only when the published manifest confirms the same bytes.
  const sameData = previous?.data.version === dataManifest.version
    && previous.data.manifest.files.length === dataManifest.files.length
    && previous.data.manifest.files.every((entry, index) => {
      const next = dataManifest.files[index];
      return entry.path === next.path && entry.size === next.size && entry.sha256 === next.sha256;
    });
  if (current && previous && sameData && previous.images.version === imageManifest.version
      && previous.images.manifest.archive.sha256 === imageManifest.archive.sha256) {
    report('busy', '正在校验已安装的资料和图片…');
    const [dataValid, imagesValid] = await Promise.all([
      verifyInstalledResourcePackageCache(previous.data, current, true),
      verifyInstalledImagePackageCache(previous.images, current, true),
    ]);
    if (dataValid && imagesValid) {
      const archive = await fetchDefaultLocalDataArchive();
      await storeOfficialCatalog(dataManifest.version, archive.storage.local, true);
      await activateOfficialCatalog(dataManifest.version);
      await clearLegacyReleaseCaches(current);
      await finishExamples(dataManifest.version, archive);
      return;
    }
  }
  const next = current === 'a' ? 'b' : 'a';
  const dataName = slotCache(DATA_CACHE, next);
  const imageName = slotCache(IMAGE_CACHE, next);
  // Discard only the inactive slot, including remnants of an interrupted attempt.
  await Promise.all([caches.delete(dataName), caches.delete(imageName)]);
  const dataCache = await caches.open(dataName);
  const data = await stageResourcePackage(dataManifest, dataCache, p => report('busy', `正在校验资料 ${p.completed}/${p.total}`));
  const response = await dataCache.match(resolvePublicPath('data/default-local-data.json'));
  if (!response) throw new Error('更新包缺少官方资料。');
  const archive = normalizeLocalDataArchive(await response.json());
  report('busy', '正在校验图片…');
  const images = await stageImagePackage(imageManifest, await caches.open(imageName), p => {
    report('busy', `正在更新图片 ${p.completed}/${p.total}`);
  });
  if (previousVersion !== data.version && hasAnyAppliedIndependentLibraries()) {
    report('busy', '正在保存更新前备份…');
    await saveCurrentLocalDataPackage('local', {
      name: `更新前备份 ${new Date().toLocaleString('zh-CN')}`,
      description: `应用 ${data.version} 前自动保存`,
    });
  }
  await storeOfficialCatalog(data.version, archive.storage.local, sameData);
  await publishRelease(next, { data, images });
  await activateOfficialCatalog(data.version);
  await clearLegacyReleaseCaches(next);
  window.dispatchEvent(new Event('dmg-resource-status-changed'));
  await finishExamples(data.version, archive);
}

// A tab may close after publication. A retry only fills missing examples.
async function finishExamples(version: string, archive: ReturnType<typeof normalizeLocalDataArchive>) {
  try {
    await importNewOfficialExamples(version, archive);
  } catch (error) {
    throw new Error(`官方资料已启用，示例排轴尚未导入完成。请重试。${error instanceof Error ? error.message : ''}`);
  }
}

export function updateOfficialData(): Promise<void> {
  if (!running) {
    const task = navigator.locks ? navigator.locks.request('dmg-official-data-update', install) : install();
    running = task.then(() => report('done', '已是最新')).catch(error => {
      report('failed', error instanceof DOMException && error.name === 'QuotaExceededError'
        ? '存储空间不足，本次更新未启用。释放空间后可重试。'
        : error instanceof Error ? error.message : String(error));
      throw error;
    }).finally(() => { running = undefined; });
  }
  return running;
}
