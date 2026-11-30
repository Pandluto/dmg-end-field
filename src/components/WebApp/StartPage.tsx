import { useEffect, useState } from 'react';
import { webDatabase } from '../../platform/database/webDatabase';
import {
  readInstalledResourcePackage,
  type InstalledResourcePackage,
} from '../../platform/resources/resourcePackage';
import { APP_ROUTE_PATHS, navigateToAppPath } from '../../utils/appRoute';
import { WorkbenchReferenceLink } from './WorkbenchReferenceLink';

type TimelineOverview = {
  documentCount: number;
  snapshotCount: number;
  latestLabel: string;
  latestUpdatedAt: number;
};

function formatDate(value: number): string {
  if (!value) return '尚未建立';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(value);
}

export function StartPage({ onRequestOfficialUpdate }: { onRequestOfficialUpdate: () => void }) {
  const [resourcePackage, setResourcePackage] = useState<InstalledResourcePackage | null>(null);
  const [overview, setOverview] = useState<TimelineOverview>({
    documentCount: 0,
    snapshotCount: 0,
    latestLabel: '尚无排轴',
    latestUpdatedAt: 0,
  });

  useEffect(() => {
    void readInstalledResourcePackage().then(setResourcePackage);
    void Promise.all([
      webDatabase.query<{ count: number }>('SELECT COUNT(*) AS count FROM timeline_documents'),
      webDatabase.query<{ count: number }>('SELECT COUNT(*) AS count FROM timeline_snapshots WHERE archived = 0'),
      webDatabase.query<{ label: string; updated_at: number }>(
        'SELECT label, updated_at FROM timeline_documents ORDER BY updated_at DESC LIMIT 1',
      ),
    ]).then(([documents, snapshots, latest]) => {
      setOverview({
        documentCount: Number(documents[0]?.count || 0),
        snapshotCount: Number(snapshots[0]?.count || 0),
        latestLabel: String(latest[0]?.label || '尚无排轴'),
        latestUpdatedAt: Number(latest[0]?.updated_at || 0),
      });
    });
  }, []);

  return (
    <div className="web-dashboard-page">
      <section className="dashboard-hero">
        <div>
          <p className="dashboard-kicker">最近工作</p>
          <h2>{overview.latestLabel === '尚无排轴' ? '建立第一份排轴' : overview.latestLabel}</h2>
          <p>
            {overview.latestUpdatedAt
              ? `上次编辑于 ${formatDate(overview.latestUpdatedAt)}。排轴、配置与快照都保存在此浏览器。`
              : '从选择队伍开始建立排轴。配置、时间轴与快照只保存在此浏览器。'}
          </p>
          <div className="dashboard-actions">
            <button
              className="dashboard-primary-button"
              type="button"
              onClick={() => navigateToAppPath(APP_ROUTE_PATHS.timelineWorkspace)}
            >
              排轴
            </button>
            <button type="button" onClick={onRequestOfficialUpdate}>
              数据与更新
            </button>
            <WorkbenchReferenceLink />
          </div>
        </div>
        <div className="dashboard-signal" aria-hidden="true">
          <span className="signal-halo" />
          <span className="signal-core"><img src="./app-icon.png" alt="" /></span>
        </div>
      </section>

      <section className="dashboard-stat-grid">
        <article>
          <span>排轴文档</span>
          <strong>{overview.documentCount}</strong>
          <small>浏览器本地工作区</small>
        </article>
        <article>
          <span>有效快照</span>
          <strong>{overview.snapshotCount}</strong>
          <small>可恢复的方案节点</small>
        </article>
        <article>
          <span>基础资料</span>
          <strong>{resourcePackage?.version || '—'}</strong>
          <small>{resourcePackage ? `${resourcePackage.manifest.files.length} 个校验文件` : '尚未安装'}</small>
        </article>
        <article>
          <span>最近工作</span>
          <strong className="stat-label">{overview.latestLabel}</strong>
          <small>{formatDate(overview.latestUpdatedAt)}</small>
        </article>
      </section>


    </div>
  );
}
