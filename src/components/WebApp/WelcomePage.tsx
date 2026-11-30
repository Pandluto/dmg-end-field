import { activeSlot } from '../../platform/resources/releaseCache';
import { updateOfficialData } from '../../platform/data/updateOfficialData';
import { useEffect, useMemo, useState } from 'react';
import {
  fetchResourcePackageManifest,
  readInstalledResourcePackage,
  installDefaultResourcePackage,
  type InstalledResourcePackage,
  type ResourceInstallProgress,
  type ResourcePackageManifest,
} from '../../platform/resources/resourcePackage';
import {
  fetchImagePackageManifest,
  installDefaultImagePackage,
  readInstalledImagePackage,
  type ImageInstallProgress,
  type InstalledImagePackage,
} from '../../platform/resources/imagePackage';
import {
  applyDefaultLocalDataPackage,
  restoreOfficialCatalog,
  hasAnyAppliedIndependentLibraries,
} from '../../platform/data/localDataPackages';
import {
  fetchCurrentResourceRelease,
  type ResourceReleaseContext,
} from '../../platform/resources/resourceChannel';
import { initializeWebImageLibrary } from '../../platform/resources/webImageLibrary';
import { WorkbenchReferenceLink } from './WorkbenchReferenceLink';

interface WelcomePageProps {
  onInstalled: (
    resourcePackage: InstalledResourcePackage,
    imagePackage: InstalledImagePackage,
  ) => void;
}

type CombinedProgress =
  | ({ packageLabel: '基础数据' } & ResourceInstallProgress)
  | ({ packageLabel: '图片资源' } & ImageInstallProgress);

function formatBytes(value: number): string {
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function WelcomePage({ onInstalled }: WelcomePageProps) {
  const [progress, setProgress] = useState<CombinedProgress | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [error, setError] = useState('');
  const [availablePackage, setAvailablePackage] = useState<ResourcePackageManifest | null>(null);
  const [availableSource, setAvailableSource] = useState<ResourceReleaseContext['source'] | null>(null);
  const percentage = useMemo(() => {
    if (!progress?.totalBytes) return 0;
    return Math.min(100, Math.round(progress.downloadedBytes / progress.totalBytes * 100));
  }, [progress]);

  useEffect(() => {
    let cancelled = false;
    void fetchCurrentResourceRelease()
      .then(async (context) => ({ context, manifest: await fetchResourcePackageManifest() }))
      .then(({ context, manifest }) => {
        if (!cancelled) {
          setAvailablePackage(manifest);
          setAvailableSource(context.source);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const handleInstall = async () => {
    setIsInstalling(true);
    setError('');
    try {
      if (await activeSlot() || hasAnyAppliedIndependentLibraries()) {
        await updateOfficialData();
        const [data, images] = await Promise.all([readInstalledResourcePackage(), readInstalledImagePackage()]);
        if (!data || !images) throw new Error('资料校验未完成，请重试。');
        await initializeWebImageLibrary();
        onInstalled(data, images);
        return;
      }
      const installed = await installDefaultResourcePackage((next) => {
        setProgress({ ...next, packageLabel: '基础数据' });
      });
      const [installedImages, latestImageManifest] = await Promise.all([
        readInstalledImagePackage(),
        fetchImagePackageManifest(),
      ]);
      const images = (
        installedImages?.version === latestImageManifest.version
        && installedImages.manifest.archive.sha256 === latestImageManifest.archive.sha256
      )
        ? installedImages
        : await installDefaultImagePackage((next) => {
          setProgress({ ...next, packageLabel: '图片资源' });
        });
      await initializeWebImageLibrary();
      await applyDefaultLocalDataPackage({ backup: false, replacePackage: true });
      await restoreOfficialCatalog(installed.version, true);
      onInstalled(installed, images);
    } catch (installError) {
      setError(installError instanceof Error ? installError.message : String(installError));
    } finally {
      setIsInstalling(false);
    }
  };

  return (
    <main className="web-entry-screen onboarding-screen">
      <section className="onboarding-card">
        <div className="onboarding-copy">
          <div className="brand-mark onboarding-brand-mark" aria-hidden="true">
            <img src="./app-icon.png" alt="" />
          </div>
          <p className="eyebrow">第一次使用</p>
          <h1>先把基础资料装进浏览器</h1>
          <p>
            下载官方资料和图片，即可开始排轴并离线使用。
          </p>
          <div className="onboarding-points">
            <div>
              <strong>浏览器本地</strong>
              <span>私人排轴不会上传</span>
            </div>
            <div>
              <strong>版本隔离</strong>
              <span>资料更新不覆盖用户方案</span>
            </div>
            <div>
              <strong>可完整备份</strong>
              <span>设置中可导出 SQLite</span>
            </div>
          </div>
        </div>
        <div className="install-panel">
          <div className="install-panel-header">
            <span>
              Web LTS 基础资料包
              {availablePackage?.version ? ` · ${availablePackage.version}` : ''}
            </span>
            <span className="status-chip">{isInstalling ? '正在安装' : '尚未安装'}</span>
          </div>
          <div className="package-contents">
            <span>
              {availablePackage?.summary
                ? `${availablePackage.summary.operators} 位本地干员`
                : '正在读取干员资料'}
            </span>
            <span>
              {availablePackage?.summary
                ? `${availablePackage.summary.weapons} 件本地武器`
                : '正在读取武器资料'}
            </span>
            <span>装备与 Buff 本地库</span>
            <span>
              {availablePackage?.summary
                ? `${availablePackage.summary.images} 个图片资源`
                : '正在读取图片清单'}
            </span>
          </div>
          {progress && (
            <div className="install-progress">
              <div className="progress-meta">
                <span>{progress.packageLabel} · {percentage}%</span>
                <span>{formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes)}</span>
              </div>
              <div className="progress-track"><span style={{ width: `${percentage}%` }} /></div>
              <p>{progress.currentPath}</p>
            </div>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-action" type="button" onClick={handleInstall} disabled={isInstalling}>
            {isInstalling ? '下载并校验中…' : '下载完整资料并开始'}
          </button>
          <p className="install-footnote">
            {availableSource === 'bundled'
              ? '当前使用内置版本；联网恢复后会重新读取服务器资源通道。'
              : availableSource === 'server'
                ? '当前资料来自服务器资源通道。'
                : '正在确认资料来源。'}
            {' '}本轮不会读取或迁移任何旧桌面 SQLite。
          </p>
          <WorkbenchReferenceLink />
        </div>
      </section>
    </main>
  );
}
