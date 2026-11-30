import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { officialUpdateStatus, subscribeOfficialUpdate, updateOfficialData } from '../../platform/data/updateOfficialData';
import { latestCatalogVersion } from '../../platform/data/officialCatalog';
import { readActiveLocalDataVersion } from '../../platform/data/localDataPackages';
import { fetchResourcePackageManifest } from '../../platform/resources/resourcePackage';
import { readInstalledImagePackage, fetchImagePackageManifest } from '../../platform/resources/imagePackage';

export function DataWorkspacePage({ startUpdate = false }: { startUpdate?: boolean }) {
  const status = useSyncExternalStore(subscribeOfficialUpdate, officialUpdateStatus);
  const [availability, setAvailability] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (startUpdate && !started.current) {
      started.current = true;
      void updateOfficialData().catch(() => undefined);
    }
  }, [startUpdate]);
  useEffect(() => {
    let cancelled = false;
    if (status.phase === 'busy') setAvailability('');
    else {
      void Promise.all([readActiveLocalDataVersion(), fetchResourcePackageManifest({ fresh: true }),
        readInstalledImagePackage(), fetchImagePackageManifest()]).then(([local, data, images, latestImages]) => {
        if (!cancelled) setAvailability((latestCatalogVersion() || local) === data.version && images?.version === latestImages.version
          ? '已是最新' : '有更新');
      }).catch(() => { if (!cancelled) setAvailability('暂时无法检查更新'); });
    }
    return () => { cancelled = true; };
  }, [status.phase]);
  const message = status.phase === 'busy' || status.phase === 'failed' ? status.message : availability || status.message;
  return (
    <div className="data-workspace-page">
      <section className="data-package-panel">
        <div className="data-package-main">
          <div className="data-package-intro">
            <span className="data-package-icon" aria-hidden="true"><img src="./app-icon.png" alt="" /></span>
            <div>
              <h2>官方资料</h2>
              <p>官方资料由我们统一维护。更新后，新排轴使用新版，旧排轴沿用原版，有差异时会提醒。</p>
              <p>改过的官方条目不会带入新版。想保留修改，请先另存为自己的条目。自己建的条目修改后，会立即用于已有排轴。</p>
              <p role={status.phase === 'failed' ? 'alert' : 'status'}>{message}</p>
            </div>
          </div>
          <div className="data-package-actions">
            <button className="dashboard-primary-button" type="button" disabled={status.phase === 'busy'}
              onClick={() => { void updateOfficialData().catch(() => undefined); }}>
              {status.phase === 'busy' ? '正在更新…' : status.phase === 'failed' ? '重试' : '一键更新'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
