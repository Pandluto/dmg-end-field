import { useEffect, useState } from 'react';
import { persistentLocalStorage, persistentWorkspaceStorage } from '../../platform/storage/persistentStorage';
import { timelineCatalogVersion } from '../../platform/data/officialCatalog';
import { OFFICIAL_LIBRARY_KEYS } from '../../platform/resources/resourceReleaseCore';
import { timelineCatalogWarnings } from '../../platform/data/timelineCatalogWarnings';
import { getSelectedCharacterIds, getSkillButtonTable, getCharacterInputMap, getOperatorConfigPageCache, getAllBuffList } from '../../utils/storage';

export function CatalogCompatibilityNotice() {
  const [messages, setMessages] = useState<string[]>([]);
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const version = timelineCatalogVersion();
        try {
          setMessages(timelineCatalogWarnings({
            officialDataVersion: version, selectedCharacters: getSelectedCharacterIds(),
            skillButtonTable: getSkillButtonTable(), characterInputMap: getCharacterInputMap(),
            operatorConfigPageCache: getOperatorConfigPageCache(), allBuffList: getAllBuffList(),
          }));
        } catch {
          setMessages(['这条排轴的原资料不完整，无法核对与新版的差异。']);
        }
      }, 160);
    };
    const unsubscribe = persistentWorkspaceStorage.subscribe(refresh);
    const unsubscribeLocal = persistentLocalStorage.subscribe(keys => {
      if (OFFICIAL_LIBRARY_KEYS.some(key => keys.includes(key))) refresh();
    });
    window.addEventListener('dmg-resource-status-changed', refresh);
    refresh();
    return () => {
      unsubscribe();
      unsubscribeLocal();
      window.clearTimeout(timer);
      window.removeEventListener('dmg-resource-status-changed', refresh);
    };
  }, []);
  if (!messages.length) return null;
  return <details className="rotation-migration-note catalog-compatibility">
    <summary>资料兼容提醒 · {messages[0]}{messages.length > 1 ? `（共 ${messages.length} 项）` : ''}</summary>
    {messages.slice(1).map(message => <p key={message}>{message}</p>)}
  </details>;
}
