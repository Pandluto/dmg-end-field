import { useEffect, useRef, useState } from 'react';
import { APP_ROUTE_PATHS, navigateToAppPath } from '../../utils/appRoute';
import { downloadJsonFile } from '../../utils/browserFile';
import {
  applyDefaultLocalDataPackage,
  applyLocalDataPackage,
  deleteLocalDataPackage,
  importLocalDataPackageFile,
  listLocalDataPackages,
  readLocalDataPackage,
  saveCurrentLocalDataPackage,
  type LocalDataPackageSummary,
  type LocalDataScope,
} from '../../platform/data/localDataPackages';
import { updateOfficialData } from '../../platform/data/updateOfficialData';

const LIBRARIES = [
  ['干员资料', APP_ROUTE_PATHS.draft], ['Buff 资料', APP_ROUTE_PATHS.buffSheet],
  ['武器资料', APP_ROUTE_PATHS.weaponSheet], ['装备资料', APP_ROUTE_PATHS.equipmentSheet],
  ['图片资源', APP_ROUTE_PATHS.imageManager], ['制作资源包', APP_ROUTE_PATHS.resourcePackager],
] as const;

export function DeveloperLibraryPage() {
  const [scope, setScope] = useState<LocalDataScope>('local');
  const [packages, setPackages] = useState<LocalDataPackageSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { void listLocalDataPackages().then(setPackages).catch(error => setStatus(String(error))); }, []);

  const run = async (action: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      setPackages(await listLocalDataPackages());
      setStatus(success);
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  return <div className="data-workspace-page">
    <section className="data-package-panel">
      <h2>资料维护</h2>
      <div className="dashboard-actions">
        {LIBRARIES.map(([label, path]) => <button type="button" key={path} onClick={() => navigateToAppPath(path)}>{label}</button>)}
      </div>
      <div className="dashboard-actions">
        <button type="button" disabled={busy} onClick={() => void run(updateOfficialData, '已校验官方资料。')}>校验并修复官方资料</button>
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          if (!window.confirm('备份当前资料并恢复官方默认值？')) return;
          await applyDefaultLocalDataPackage({ backup: true });
          window.location.reload();
        }, '')}>恢复默认资料</button>
      </div>
    </section>
    <section className="data-library-section">
      <h2>Local Data／Share Data</h2>
      <p role="status">{status}</p>
      <div className="dashboard-actions">
        <label>管理范围 <select value={scope} onChange={event => setScope(event.target.value === 'local' ? 'local' : 'share')}>
          <option value="local">Local Data</option><option value="share">Share Data</option>
        </select></label>
        <button type="button" disabled={busy} onClick={() => void run(() => saveCurrentLocalDataPackage(scope), '已保存当前资料。')}>保存当前资料</button>
        <button type="button" disabled={busy} onClick={() => input.current?.click()}>导入资料包</button>
      </div>
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void run(() => importLocalDataPackageFile(scope, file), '已导入资料包。');
      }} />
      {packages.filter(item => item.scope === scope).map(item => <div key={item.packageId} className="settings-action-row">
        <div><strong>{item.name}</strong><span>{item.dataVersion} · 干员 {item.counts.operators} · 武器 {item.counts.weapons} · 装备 {item.counts.equipments}</span></div>
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          if (!window.confirm(`备份当前资料并应用「${item.name}」？`)) return;
          await applyLocalDataPackage({ scope, packageId: item.packageId });
          window.location.reload();
        }, '')}>应用</button>
        <button type="button" disabled={busy} onClick={() => void run(async () => downloadJsonFile(`${item.name}.json`, await readLocalDataPackage(scope, item.packageId)), '资料包已导出。')}>下载资料包</button>
        <button type="button" disabled={busy} onClick={() => {
          if (window.confirm(`删除资料包「${item.name}」？`)) void run(() => deleteLocalDataPackage(scope, item.packageId), '已删除资料包。');
        }}>删除</button>
      </div>)}
    </section>
  </div>;
}
