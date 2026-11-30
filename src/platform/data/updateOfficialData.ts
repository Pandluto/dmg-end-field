import { resolvePublicPath } from '../../utils/assetResolver';
import { fetchCurrentResourceRelease } from '../resources/resourceChannel';
import { fetchResourcePackageManifest, readInstalledResourcePackage, stageResourcePackage } from '../resources/resourcePackage';
import { fetchImagePackageManifest, readInstalledImagePackage, stageImagePackage } from '../resources/imagePackage';
import { activeSlot, DATA_CACHE, IMAGE_CACHE, publishRelease, readRelease, slotCache } from '../resources/releaseCache';
import { normalizeLocalDataArchive, restoreOfficialCatalog } from './localDataPackages';
import { hasCatalog, latestCatalogVersion, setLatestCatalogVersion, storeOfficialCatalog } from './officialCatalog';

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
  if (!current) {
    const installed = await readInstalledResourcePackage();
    if (installed) await restoreOfficialCatalog(installed.version, true);
  }
  if (channel.source === 'bundled' && latestCatalogVersion() > dataManifest.version) {
    throw new Error('暂时无法取得最新资料，请稍后重试。');
  }
  if (current) {
    const previous = await readRelease(current);
    if (previous?.data.version === dataManifest.version && previous.images.version === imageManifest.version
        && previous.images.manifest.archive.sha256 === imageManifest.archive.sha256
        && previous.data.manifest.files.every((entry, index) => entry.sha256 === dataManifest.files[index]?.sha256)
        && previous.data.manifest.files.length === dataManifest.files.length
        && hasCatalog(dataManifest.version)) {
      const [data, images] = await Promise.all([readInstalledResourcePackage(), readInstalledImagePackage()]);
      if (data && images) return;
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
  await storeOfficialCatalog(data.version, archive.storage.local);
  await publishRelease(next, { data, images });
  setLatestCatalogVersion(data.version);
  window.dispatchEvent(new Event('dmg-resource-status-changed'));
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
