import { useEffect, useRef, useState } from 'react';
import { applyLocalDataPackage, importLocalDataPackageFile, listLocalDataPackages, readLocalDataPackage, type LocalDataPackageSummary } from '../../platform/data/localDataPackages';
import { downloadJsonFile } from '../../utils/browserFile';

export function LocalDataRecovery({ updateBusy }: { updateBusy: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [backups, setBackups] = useState<LocalDataPackageSummary[]>([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!updateBusy) void listLocalDataPackages('local').then(setBackups).catch(cause => setError(String(cause)));
  }, [updateBusy]);

  const perform = async (task: () => Promise<void>) => {
    if (busy || updateBusy) return;
    setBusy(true);
    setError('');
    try { await task(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  return <details className="data-package-panel">
    <summary>恢复更新前的资料</summary>
    <p>备份可找回浏览器原有的自定义干员、装备、武器、Buff 和图片。</p>
    {error && <p role="alert">{error}</p>}
    {backups.length ? <label>选择本地备份 <select value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">选择一份备份</option>
      {backups.map(backup => <option key={backup.packageId} value={backup.packageId}>{backup.name}</option>)}
    </select></label> : <p>此浏览器暂时没有资料备份。</p>}
    <div className="dashboard-actions">
      <button type="button" disabled={busy || updateBusy} onClick={() => input.current?.click()}>导入旧资料备份</button>
      <button type="button" disabled={!selected || busy || updateBusy} onClick={() => void perform(async () => {
        if (!window.confirm('应用这份备份中的自定义资料？当前资料会另存一份备份。')) return;
        await applyLocalDataPackage({ scope: 'local', packageId: selected });
        window.location.reload();
      })}>恢复所选备份</button>
      <button type="button" disabled={!selected || busy || updateBusy} onClick={() => void perform(async () => {
        const archive = await readLocalDataPackage('local', selected);
        downloadJsonFile(`${archive.name}.json`, archive);
      })}>下载所选备份</button>
    </div>
    <input ref={input} type="file" hidden accept="application/json,.json" onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void perform(async () => {
        const { summary } = await importLocalDataPackageFile('local', file);
        setBackups(await listLocalDataPackages('local'));
        setSelected(summary.packageId);
      });
    }} />
  </details>;
}
