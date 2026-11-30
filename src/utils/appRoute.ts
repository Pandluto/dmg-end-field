export const APP_ROUTE_PATHS = {
  root: '/',
  welcome: '/welcome',
  home: '/timeline',
  timelineWorkspace: '/timeline',
  dataWorkspace: '/data',
  developerLibrary: '/data/library',
  settings: '/settings',
  resourcePackager: '/settings/resource-packager',
  draft: '/data/operators',
  buffSheet: '/data/buffs',
  weaponSheet: '/data/weapons',
  equipmentSheet: '/data/equipments',
  imageManager: '/data/images',
  operatorConfig: '/timeline/operator-config',
  timelineSkillDetail: '/timeline/skill',
  timelineExport: '/timeline/export',
  damageReportPpt: '/timeline/report/presentation',
  damageReportExport: '/timeline/report/export',
  tacticalShare: '/share',
} as const;

const DEVELOPER_MODE_KEY = 'dmg-workbench-developer-mode';

export function isDeveloperMode(): boolean {
  if (typeof window === 'undefined') return false;
  const query = new URLSearchParams(window.location.search);
  const requested = query.get('dev')
    ?? new URLSearchParams(window.location.hash.split('?')[1]).get('dev');
  try {
    if (requested === '1') window.localStorage.setItem(DEVELOPER_MODE_KEY, '1');
    if (requested === '0') window.localStorage.removeItem(DEVELOPER_MODE_KEY);
    return requested === '1' || (requested !== '0' && window.localStorage.getItem(DEVELOPER_MODE_KEY) === '1');
  } catch {
    return requested === '1';
  }
}

export function playerAccessiblePath(path: string, developerMode: boolean): string {
  if (developerMode) return path;
  if ((path.startsWith('/data/') && path !== APP_ROUTE_PATHS.dataWorkspace)
    || (path.startsWith('/settings/') && path !== APP_ROUTE_PATHS.settings)
    || path === APP_ROUTE_PATHS.settings) return APP_ROUTE_PATHS.dataWorkspace;
  return path;
}

export function getTacticalShareId(path: string): string | null {
  const match = path.match(/^\/share\/([A-Za-z0-9_-]{16})$/);
  return match?.[1] ?? null;
}

export function getTimelineSkillDetailPath(buttonId: string): string {
  return `${APP_ROUTE_PATHS.timelineSkillDetail}/${encodeURIComponent(buttonId)}`;
}

export function getTimelineSkillDetailButtonId(path: string): string | null {
  const prefix = `${APP_ROUTE_PATHS.timelineSkillDetail}/`;
  if (!path.startsWith(prefix)) {
    return null;
  }

  const encodedButtonId = path.slice(prefix.length);
  if (!encodedButtonId) {
    return null;
  }

  try {
    return decodeURIComponent(encodedButtonId);
  } catch {
    return null;
  }
}

function normalizeRoutePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return APP_ROUTE_PATHS.home;
  }

  const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  const normalized = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;

  if (normalized === '/index.html' || /\/index\.html$/i.test(normalized)) {
    return APP_ROUTE_PATHS.home;
  }

  if (normalized.length > 1 && normalized.endsWith('/')) {
    return normalized.slice(0, -1);
  }

  return normalized;
}

export function getCurrentAppPath(locationLike: Pick<Location, 'hash' | 'pathname'>): string {
  if (locationLike.hash) {
    return normalizeRoutePath(locationLike.hash);
  }
  return normalizeRoutePath(locationLike.pathname);
}

export function navigateToAppPath(path: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  const normalized = normalizeRoutePath(path);
  const nextHash = `#${normalized}`;
  if (window.location.hash === nextHash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = nextHash;
}
