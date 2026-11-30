import { useEffect, useRef, useState } from 'react';
import { createTimelineRepositoryClient } from '../../agentKernel/timelineRepository/localTimelineClient';
import { downloadBrowserBackup } from '../../platform/data/browserBackup';
import { makePortableTimelineFile, parsePortableTimelineFile } from '../../platform/timeline/portableTimelineFile';
import { setTimelineWritePending, timelineWritePending } from '../../platform/timeline/timelineWriteStatus';
import { buildTimelineShareFileName } from '../../utils/timelineSnapshotStorage';
import { activateTimelineSession, getTimelineSessionSnapshot } from '../../agentKernel/timelineRepository/timelineSession';
import { APP_ROUTE_PATHS, navigateToAppPath } from '../../utils/appRoute';
import { downloadJsonFile } from '../../utils/browserFile';
import { decodeMobileShareIdFromImage } from '../../mobile/mobileShare';
import { buildDesktopWorktreeShareBundle, checkpointCurrentWorkspaceBeforeImport, importDesktopTimelineBundle } from '../desktopTacticalShare';

type TimelineRepository = ReturnType<typeof createTimelineRepositoryClient>;
type Saves = {
  documents: Awaited<ReturnType<TimelineRepository['listSqliteWorkspaces']>>;
  archives: Awaited<ReturnType<TimelineRepository['listTimelineArchives']>>;
};

export async function downloadCurrentTimelineFile() {
  const session = getTimelineSessionSnapshot();
  const bundle = await buildDesktopWorktreeShareBundle({ timelineId: session.activeTimelineId, label: session.activeTimelineLabel });
  const file = await makePortableTimelineFile(bundle);
  downloadJsonFile(buildTimelineShareFileName(bundle.manifest.label, bundle.manifest.exportedAt), file);
}

export function TimelinePlayerFiles({ mode, onClose, onDownload }: {
  mode: 'saves' | 'export';
  onClose: () => void;
  onDownload?: () => Promise<boolean>;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [saves, setSaves] = useState<Saves | null>(null);
  const active = getTimelineSessionSnapshot().activeTimelineId;
  const isExport = mode === 'export';

  useEffect(() => {
    if (isExport) return;
    let alive = true;
    const repository = createTimelineRepositoryClient();
    void Promise.all([repository.listSqliteWorkspaces(), repository.listTimelineArchives('local'), repository.listTimelineArchives('shared')])
      .then(([documents, local, shared]) => { if (alive) setSaves({ documents, archives: [...local, ...shared] }); })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { alive = false; };
  }, [isExport]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || lock.current || timelineWritePending()) return;
      if (pendingFile) setPendingFile(null);
      else onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, pendingFile]);

  const run = async (task: () => Promise<void>, shared = true) => {
    if (lock.current || timelineWritePending()) return;
    lock.current = true;
    if (shared) setTimelineWritePending(true);
    setBusy(true);
    setError('');
    setMessage('');
    try { await task(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally {
      if (shared) setTimelineWritePending(false);
      lock.current = false;
      setBusy(false);
    }
  };

  const openWorkspace = (result: Awaited<ReturnType<TimelineRepository['applySqliteWorkspace']>>) => {
    activateTimelineSession({ document: result.document, checkoutRef: result.checkoutRef, workingPayload: result.payload });
    window.location.replace(`${window.location.pathname}${window.location.search}#${APP_ROUTE_PATHS.timelineWorkspace}`);
    window.location.reload();
  };

  return (
    <div className="timeline-snapshot-modal-overlay" onClick={() => { if (!busy) onClose(); }}>
      <section className="timeline-snapshot-modal" role="dialog" aria-modal="true" aria-label={isExport ? '导出' : '我的存档'} onClick={event => event.stopPropagation()}>
        <div className="timeline-snapshot-modal-head">
          <div>
            <h3>{isExport ? '导出' : '我的存档'}</h3>
            <p>{isExport ? '下载报表图片，或带走可再次导入的排轴。' : '打开浏览器里的排轴，或从文件导入一份新排轴。'}</p>
          </div>
          <button type="button" className="modal-close-btn" disabled={busy} onClick={onClose}>关闭</button>
        </div>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {isExport ? (
          <div className="timeline-snapshot-form-actions">
            <button type="button" className="btn-save" disabled={busy || !onDownload} onClick={() => void run(async () => {
              if (await onDownload?.()) setMessage('排轴文件已下载。');
            }, false)}>下载可再次导入的排轴文件</button>
            <button type="button" className="btn-calculate" disabled={busy || !onDownload} onClick={() => navigateToAppPath(APP_ROUTE_PATHS.damageReportExport)}>报表图片 PNG／可选二维码</button>
          </div>
        ) : (
          <>
            <div className="timeline-snapshot-form-actions">
              <button type="button" className="btn-save" disabled={busy} onClick={() => fileInput.current?.click()}>导入排轴文件</button>
              <button type="button" className="btn-calculate" disabled={busy} onClick={() => imageInput.current?.click()}>扫码导入</button>
            </div>
            <input ref={fileInput} aria-label="选择排轴文件" className="timeline-share-file-input" type="file" accept="application/json,.json" onChange={event => {
              setPendingFile(event.currentTarget.files?.[0] ?? null);
              event.currentTarget.value = '';
            }} />
            <input ref={imageInput} aria-label="选择二维码图片" className="timeline-share-file-input" type="file" accept="image/*" onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void run(async () => {
                const shareId = await decodeMobileShareIdFromImage(file);
                navigateToAppPath(`${APP_ROUTE_PATHS.tacticalShare}/${shareId}`);
              });
            }} />
            {pendingFile && <section className="timeline-snapshot-confirm-body" aria-label="确认导入排轴文件">
              <strong>{pendingFile.name}</strong>
              <span>导入会新建独立排轴，原有存档会保留。</span>
              <div className="timeline-snapshot-form-actions">
                <button type="button" disabled={busy} onClick={() => setPendingFile(null)}>取消</button>
                <button type="button" className="btn-save" disabled={busy} onClick={() => void run(async () => {
                  const bundle = await parsePortableTimelineFile(pendingFile);
                  const result = await importDesktopTimelineBundle({ source: 'desktop', fileName: pendingFile.name, label: bundle.manifest.label, bundle });
                  openWorkspace(result.converted);
                })}>{busy ? '正在导入…' : '导入为新排轴'}</button>
              </div>
            </section>}
            <div className="timeline-snapshot-list timeline-document-list">
              {!saves && !error && <p role="status">正在读取存档…</p>}
              {saves?.documents.filter(workspace => !workspace.document.isTemporary).map(workspace => (
                <div className="timeline-snapshot-item" key={workspace.document.id}>
                  <strong>{workspace.document.label}</strong>
                  {workspace.document.id === active ? <span>当前排轴</span> : <button type="button" className="btn-save" disabled={busy || Boolean(workspace.invalid)} onClick={() => void run(async () => {
                    await checkpointCurrentWorkspaceBeforeImport();
                    openWorkspace(await createTimelineRepositoryClient().applySqliteWorkspace(workspace.document.id));
                  })}>打开排轴</button>}
                </div>
              ))}
              {saves?.archives.map(archive => (
                <div className="timeline-snapshot-item" key={`${archive.library}:${archive.archiveId}`}>
                  <strong>{archive.label}</strong>
                  <span>{archive.library === 'shared' ? '示例或旧共享存档' : '浏览器存档'}</span>
                  {archive.invalid && <span>{archive.invalid.message}</span>}
                  <button type="button" className="btn-save" disabled={busy || Boolean(archive.invalid)} onClick={() => void run(async () => {
                    await checkpointCurrentWorkspaceBeforeImport();
                    openWorkspace(await createTimelineRepositoryClient().convertTimelineArchive({ source: archive.library, archiveId: archive.archiveId }));
                  })}>打开存档</button>
                  {archive.worktreeDiagnostic && <button type="button" className="btn-calculate" disabled={busy} onClick={() => void run(async () => {
                    await checkpointCurrentWorkspaceBeforeImport();
                    openWorkspace(await createTimelineRepositoryClient().convertTimelineArchive({ source: archive.library, archiveId: archive.archiveId, payloadOnly: true }));
                  })}>只恢复当前排轴内容</button>}
                  {archive.library === 'local' && <button type="button" className="btn-calculate" disabled={busy} aria-label={`删除浏览器存档 ${archive.label}`} onClick={() => void run(async () => {
                    if (!window.confirm(`删除浏览器存档「${archive.label}」？`)) return;
                    await createTimelineRepositoryClient().deleteTimelineArchive({ library: 'local', archiveId: archive.archiveId });
                    setSaves(current => current && { ...current, archives: current.archives.filter(item => item !== archive) });
                  })}>删除</button>}
                </div>
              ))}
            </div>
            <details>
              <summary>完整备份</summary>
              <p>包含当前浏览器的排轴、资料和自定义图片。</p>
              <button type="button" className="btn-save" disabled={busy} onClick={() => void run(async () => {
                await downloadBrowserBackup();
                setMessage('完整备份已下载。');
              })}>下载整个工作台的备份文件</button>
            </details>
          </>
        )}
      </section>
    </div>
  );
}
