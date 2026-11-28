import { useCallback, useEffect, useRef, useState } from 'react';
import { listLocalDataPackages, readActiveLocalDataVersion } from '../data/localDataPackages';
import { fetchImagePackageManifest, readInstalledImagePackage } from '../resources/imagePackage';
import {
  fetchResourcePackageManifest,
  readInstalledResourcePackage,
} from '../resources/resourcePackage';
import { formatNotificationVersionLabel } from './notificationFormat';
import { useNotificationCenter } from './NotificationCenterProvider';
import { fetchCurrentResourceRelease } from '../resources/resourceChannel';
import {
  getOfficialDataUpdate,
  OFFICIAL_DATA_UPDATE_DISMISS_KEY,
  OFFICIAL_DATA_UPDATE_FOCUS_INTERVAL_MS,
} from './officialDataUpdate';

const RESOURCE_CHECK_INTERVAL_MS = 30 * 60 * 1_000;
const RESOURCE_STATUS_EVENT = 'dmg-resource-status-changed';
const OFFICIAL_PACKAGE_PREFIX = 'web-lts-official-';

function officialPackageLabel(version: string): string {
  return formatNotificationVersionLabel(version);
}

export function useResourceStatusNotifications() {
  const { ready, notify, markKindRead } = useNotificationCenter();
  const checkingRef = useRef(false);
  const lastCheckStartedRef = useRef(Number.NEGATIVE_INFINITY);
  const [candidate, setCandidate] = useState<ReturnType<typeof getOfficialDataUpdate>>(null);
  const [dismissedVersion, setDismissedVersion] = useState(() => {
    try {
      return window.localStorage.getItem(OFFICIAL_DATA_UPDATE_DISMISS_KEY);
    } catch {
      return null;
    }
  });
  const announcedRef = useRef<Set<string>>(new Set());
  const dataDownloadPendingRef = useRef(false);
  const imageDownloadPendingRef = useRef(false);
  const dataApplyPendingRef = useRef(false);

  const announce = useCallback(async (
    key: string,
    input: Parameters<typeof notify>[0],
  ) => {
    if (announcedRef.current.has(key)) return;
    announcedRef.current.add(key);
    await notify(input);
  }, [notify]);

  const resolveKind = useCallback(async (kind: 'data-download' | 'image-download' | 'data-apply') => {
    const prefix = `${kind}:`;
    for (const key of announcedRef.current) {
      if (key.startsWith(prefix)) announcedRef.current.delete(key);
    }
    await markKindRead(kind);
  }, [markKindRead]);

  const check = useCallback(async (fresh = true) => {
    if (checkingRef.current || !ready) return;
    if (!navigator.onLine) {
      setCandidate(null);
      return;
    }
    checkingRef.current = true;
    lastCheckStartedRef.current = Date.now();
    try {
      const releaseContext = await fetchCurrentResourceRelease({ fresh }).catch(() => null);
      const [
        installedData,
        installedImages,
        latestDataManifest,
        latestImageManifest,
        sharePackages,
        appliedVersion,
      ] = await Promise.all([
        readInstalledResourcePackage(),
        readInstalledImagePackage(),
        releaseContext ? fetchResourcePackageManifest().catch(() => null) : Promise.resolve(null),
        releaseContext ? fetchImagePackageManifest().catch(() => null) : Promise.resolve(null),
        listLocalDataPackages('share').catch(() => []),
        readActiveLocalDataVersion().catch(() => ''),
      ]);
      setCandidate(navigator.onLine && releaseContext?.source === 'server' && releaseContext.channel && latestDataManifest
        ? getOfficialDataUpdate(appliedVersion, latestDataManifest.version, releaseContext.channel.releaseVersion, releaseContext.deployment?.notes)
        : null);

      const dataUpdateAvailable = Boolean(
        installedData
        && latestDataManifest
        && installedData.version !== latestDataManifest.version,
      );
      const imageUpdateAvailable = Boolean(
        installedImages
        && latestImageManifest
        && installedImages.version !== latestImageManifest.version,
      );
      const officialPackages = sharePackages
        .filter((item) => item.packageId.startsWith(OFFICIAL_PACKAGE_PREFIX))
        .sort((left, right) => right.dataVersion.localeCompare(left.dataVersion));
      const latestOfficialPackage = officialPackages[0] || null;
      const applyPending = Boolean(
        installedData
        && latestOfficialPackage
        && !latestOfficialPackage.active
        && latestOfficialPackage.dataVersion === installedData.version,
      );
      const latestSourceLabel = releaseContext?.source === 'bundled'
        ? '当前程序内置版本'
        : '服务器最新';

      if (dataUpdateAvailable && latestDataManifest) {
        await announce(
          `data-download:${latestDataManifest.version}`,
          {
            dedupeKey: `data-download:${latestDataManifest.version}`,
            kind: 'data-download',
            severity: 'info',
            title: `资料有新版本 ${officialPackageLabel(latestDataManifest.version)}`,
            body: `已下载 ${officialPackageLabel(installedData?.version || '')}，${latestSourceLabel}为 `
              + `${officialPackageLabel(latestDataManifest.version)}。`,
            action: { label: '去数据页', handlerKey: 'data-workspace' },
          },
        );
        dataDownloadPendingRef.current = true;
      } else {
        if (dataDownloadPendingRef.current) {
          dataDownloadPendingRef.current = false;
          await resolveKind('data-download');
        }
      }

      if (imageUpdateAvailable && latestImageManifest) {
        await announce(
          `image-download:${latestImageManifest.version}`,
          {
            dedupeKey: `image-download:${latestImageManifest.version}`,
            kind: 'image-download',
            severity: 'info',
            title: `图片资源有新版本 ${officialPackageLabel(latestImageManifest.version)}`,
            body: '图片包可在数据页与资料一起更新。',
            action: { label: '去数据页', handlerKey: 'data-workspace' },
          },
        );
        imageDownloadPendingRef.current = true;
      } else {
        if (imageDownloadPendingRef.current) {
          imageDownloadPendingRef.current = false;
          await resolveKind('image-download');
        }
      }

      if (applyPending && latestOfficialPackage) {
        await announce(
          `data-apply:${latestOfficialPackage.packageId}`,
          {
            dedupeKey: `data-apply:${latestOfficialPackage.packageId}`,
            kind: 'data-apply',
            severity: 'warning',
            title: `已下载资料 ${officialPackageLabel(latestOfficialPackage.dataVersion)} 尚未应用`,
            body: '下载只更新了缓存与 Share Data；工作台仍在用旧的已应用资料。',
            action: { label: '去数据页应用', handlerKey: 'data-workspace' },
          },
        );
        dataApplyPendingRef.current = true;
      } else {
        if (dataApplyPendingRef.current) {
          dataApplyPendingRef.current = false;
          await resolveKind('data-apply');
        }
      }
    } catch {
      setCandidate(null);
    } finally {
      checkingRef.current = false;
    }
  }, [announce, ready, resolveKind]);

  useEffect(() => {
    if (!ready) return undefined;
    void check();
    const interval = window.setInterval(() => void check(), RESOURCE_CHECK_INTERVAL_MS);
    const handleFocus = () => {
      if (Date.now() - lastCheckStartedRef.current >= OFFICIAL_DATA_UPDATE_FOCUS_INTERVAL_MS) void check();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') handleFocus();
    };
    const handleOnline = () => void check();
    const handleOffline = () => setCandidate(null);
    const handleResourceStatusChanged = () => void check(false);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener(RESOURCE_STATUS_EVENT, handleResourceStatusChanged);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener(RESOURCE_STATUS_EVENT, handleResourceStatusChanged);
    };
  }, [check, ready]);

  const dismissOfficialDataUpdate = () => {
    if (!candidate) return;
    setDismissedVersion(candidate.releaseVersion);
    try {
      window.localStorage.setItem(OFFICIAL_DATA_UPDATE_DISMISS_KEY, candidate.releaseVersion);
    } catch {
      // 没有存储权限时，本次会话仍可关闭。
    }
  };

  return {
    officialDataUpdate: candidate?.releaseVersion === dismissedVersion ? null : candidate,
    dismissOfficialDataUpdate,
  };
}
