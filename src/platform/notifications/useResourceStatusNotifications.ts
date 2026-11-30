import { useCallback, useEffect, useRef, useState } from 'react';
import { latestCatalogVersion } from '../data/officialCatalog';
import { readActiveLocalDataVersion } from '../data/localDataPackages';
import { fetchImagePackageManifest, readInstalledImagePackage } from '../resources/imagePackage';
import {
  fetchResourcePackageManifest,
  readInstalledResourcePackage,
} from '../resources/resourcePackage';
import { useNotificationCenter } from './NotificationCenterProvider';
import { fetchCurrentResourceRelease } from '../resources/resourceChannel';
import {
  getOfficialDataUpdate,
  OFFICIAL_DATA_UPDATE_DISMISS_KEY,
  OFFICIAL_DATA_UPDATE_FOCUS_INTERVAL_MS,
} from './officialDataUpdate';

const RESOURCE_CHECK_INTERVAL_MS = 30 * 60 * 1_000;
const RESOURCE_STATUS_EVENT = 'dmg-resource-status-changed';
export function useResourceStatusNotifications() {
  const { ready } = useNotificationCenter();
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
      if (!releaseContext?.channel || releaseContext.source !== 'server') {
        setCandidate(null);
        return;
      }
      const [latest, imageManifest, images, applied, installed] = await Promise.all([
        fetchResourcePackageManifest(), fetchImagePackageManifest(), readInstalledImagePackage(),
        readActiveLocalDataVersion(), readInstalledResourcePackage(),
      ]);
      const current = latestCatalogVersion() || applied || installed?.version || '';
      const release = releaseContext.channel.releaseVersion;
      const notes = releaseContext.deployment?.notes;
      const dataUpdate = getOfficialDataUpdate(current, latest.version, release, notes);
      setCandidate(dataUpdate || (images?.version !== imageManifest.version || !current
        ? { currentVersion: current, latestVersion: latest.version, releaseVersion: release, notes } : null));
    } catch {
      setCandidate(null);
    } finally {
      checkingRef.current = false;
    }
  }, [ready]);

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
