import { AVAILABLE_CATALOG } from '../../platform/data/officialCatalog';
import { useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../../context/AppContext';
import {
  applySelectionWorkspaceTransition,
  createDetachedSelectionWorkspace,
} from '../../core/services/selectionWorkspaceTransition';
import {
  isLocalOperatorLibraryStorageKey,
  loadLocalOperatorCharacters,
} from '../../core/services/localOperatorAdapter';
import { LOCAL_LIBRARY_CHANGED_EVENT } from '../../constants/events';
import { Character } from '../../types';
import { normalizeAssetUrl } from '../../utils/assetResolver';
import { APP_ROUTE_PATHS, isDeveloperMode, navigateToAppPath } from '../../utils/appRoute';
import { useTimelineSession } from '../../agentKernel/timelineRepository/useTimelineSession';
import './SelectionPanel.css';

const ELEMENT_LABELS: Record<string, string> = {
  physical: '物理',
  fire: '火',
  ice: '冰',
  electric: '电',
  nature: '自然',
};

const ELEMENT_COLORS: Record<string, string> = {
  physical: '#8a8f98',
  fire: '#d86a3a',
  ice: '#3c91b7',
  electric: '#c59a19',
  nature: '#3b8b5a',
};

export function SelectionPanel() {
  const { state, dispatch } = useAppContext();
  const { selectedCharacters } = state;
  const { activeTimelineId, activeTimelineIsTemporary } = useTimelineSession();
  const [localCharacters, setLocalCharacters] = useState<Character[]>([]);
  const [draftCharacterIds, setDraftCharacterIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [pendingWorkspaceAction, setPendingWorkspaceAction] = useState<'apply' | 'detached' | null>(null);
  const [workspaceError, setWorkspaceError] = useState('');

  const refreshLocalCharacters = () => {
    setLocalCharacters(loadLocalOperatorCharacters(AVAILABLE_CATALOG));
  };

  useEffect(() => {
    refreshLocalCharacters();
    // web-cli 保存到本地主库后派发的同页事件
    const handleLocalChanged = () => refreshLocalCharacters();
    window.addEventListener(LOCAL_LIBRARY_CHANGED_EVENT, handleLocalChanged);
    window.addEventListener('dmg-resource-status-changed', handleLocalChanged);
    // 跨页签：其他标签页写 localStorage 时触发的原生 storage 事件
    const handleStorage = (event: StorageEvent) => {
      if (isLocalOperatorLibraryStorageKey(event.key)) {
        refreshLocalCharacters();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(LOCAL_LIBRARY_CHANGED_EVENT, handleLocalChanged);
      window.removeEventListener('dmg-resource-status-changed', handleLocalChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    setDraftCharacterIds(
      selectedCharacters.map((character) => character.id).slice(0, 4)
    );
  }, [selectedCharacters]);

  const availableCharacterMap = useMemo(
    () => new Map([...selectedCharacters, ...localCharacters].map((character) => [character.id, character])),
    [localCharacters, selectedCharacters],
  );

  const draftCharacters = useMemo(
    () =>
      draftCharacterIds
        .map((characterId) => availableCharacterMap.get(characterId))
        .filter((character): character is Character => Boolean(character)),
    [availableCharacterMap, draftCharacterIds]
  );

  const filteredCharacters = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) {
      return localCharacters;
    }
    return localCharacters.filter((character) => {
      const fields = [
        character.name,
        character.id,
        character.profession,
        character.element,
        ELEMENT_LABELS[character.element],
      ];
      return fields.some((field) => String(field || '').toLowerCase().includes(keyword));
    });
  }, [localCharacters, query]);

  const isSelected = (characterId: string) => draftCharacterIds.includes(characterId);
  const isFull = draftCharacterIds.length >= 4;
  const hasExistingWorkspace = selectedCharacters.length > 0;

  const toggleCharacter = (character: Character) => {
    if (isSelected(character.id)) {
      setDraftCharacterIds((prev) => prev.filter((characterId) => characterId !== character.id));
      return;
    }
    if (!isFull) {
      setDraftCharacterIds((prev) => [...prev, character.id].slice(0, 4));
    }
  };

  const removeSelected = (characterId: string) => {
    setDraftCharacterIds((prev) => prev.filter((id) => id !== characterId));
  };

  const clearSelected = () => {
    setDraftCharacterIds([]);
  };

  const applyDraftWorkspace = async (action: 'apply' | 'detached') => {
    if (draftCharacters.length === 0) {
      return;
    }

    setPendingWorkspaceAction(action);
    setWorkspaceError('');
    try {
      const input = {
        activeTimelineId,
        activeTimelineIsTemporary,
        previousCharacters: selectedCharacters,
        nextCharacters: draftCharacters,
        actor: 'user' as const,
      };
      if (action === 'detached') {
        await createDetachedSelectionWorkspace(input);
      } else {
        await applySelectionWorkspaceTransition(input);
      }
      const applied = new Map(loadLocalOperatorCharacters().map(character => [character.id, character]));
      dispatch({ type: 'SET_SELECTED_CHARACTERS', characters: draftCharacters.map(character => applied.get(character.id) ?? character) });
      dispatch({ type: 'SET_VIEW', view: 'canvas' });
    } catch (error) {
      const operation = action === 'detached' ? '新建存档' : '应用选人结果';
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`${operation}失败：${message}`);
    } finally {
      setPendingWorkspaceAction(null);
    }
  };

  const handleConfirm = () => applyDraftWorkspace('apply');
  const handleCreateDetachedWorkspace = () => applyDraftWorkspace('detached');

  const openOperatorDraft = () => {
    navigateToAppPath(APP_ROUTE_PATHS.draft);
  };

  const renderAvatar = (character: Character) => (
    <div className="selection-character-avatar">
      {character.avatarUrl ? (
        <img
          className="selection-character-avatar-image"
          src={normalizeAssetUrl(character.avatarUrl)}
          alt={`${character.name} 头像`}
        />
      ) : (
        <span>{character.name.charAt(0)}</span>
      )}
    </div>
  );

  return (
    <div className="selection-panel">
      <section className="selection-shell">
        <header className="selection-header">
          <div>
            <h1 className="selection-title">选择干员</h1>
            <p className="selection-subtitle">已选 {draftCharacterIds.length}/4</p>
          </div>
          <div className="selection-header-actions">
            <button type="button" className="selection-ghost-button" onClick={refreshLocalCharacters}>
              刷新
            </button>
            {isDeveloperMode() && <button type="button" className="selection-ghost-button" onClick={openOperatorDraft}>
              编辑干员
            </button>}
          </div>
        </header>

        <div className="selection-workspace">
          <aside className="selection-roster">
            <div className="selection-section-header">
              <span>出战队列</span>
              <button type="button" onClick={clearSelected} disabled={draftCharacterIds.length === 0}>
                清空
              </button>
            </div>

            <div className="selection-slots">
              {Array.from({ length: 4 }, (_, index) => {
                const character = draftCharacters[index];
                return (
                  <div key={character?.id || `empty-${index}`} className={`selection-slot${character ? ' is-filled' : ''}`}>
                    {character ? (
                      <>
                        {renderAvatar(character)}
                        <div className="selection-slot-text">
                          <strong>{character.name}</strong>
                          <span>{character.profession || '-'}</span>
                        </div>
                        <button type="button" className="selection-slot-remove" onClick={() => removeSelected(character.id)}>
                          移除
                        </button>
                      </>
                    ) : (
                      <span className="selection-slot-empty">空位 {index + 1}</span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className={`selection-workspace-actions${hasExistingWorkspace ? '' : ' is-single'}`}>
              {hasExistingWorkspace && (
                <button
                  type="button"
                  className="selection-new-archive-button"
                  onClick={handleCreateDetachedWorkspace}
                  disabled={draftCharacters.length === 0 || pendingWorkspaceAction !== null}
                  title="先自动保存当前排轴，再以所选队伍创建独立排轴"
                >
                  {pendingWorkspaceAction === 'detached' ? '正在新建…' : '新建存档'}
                </button>
              )}
              <button
                type="button"
                className="selection-confirm-button"
                onClick={handleConfirm}
                disabled={draftCharacters.length === 0 || pendingWorkspaceAction !== null}
                title={hasExistingWorkspace ? '自动保存当前排轴，并按所选队伍继续' : '以所选队伍开始排轴'}
              >
                {pendingWorkspaceAction === 'apply'
                  ? '正在应用…'
                  : hasExistingWorkspace ? '继续排轴' : '开始排轴'}
              </button>
            </div>
            {workspaceError && <p className="selection-error">{workspaceError}</p>}
          </aside>

          <section className="selection-library">
            <div className="selection-toolbar">
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索名称 / 职业 / 属性"
              />
              <span>{filteredCharacters.length} / {localCharacters.length}</span>
            </div>

            {localCharacters.length === 0 ? (
              <div className="selection-empty">
                <strong>干员资料尚未载入</strong>
                {isDeveloperMode() ? <button type="button" className="selection-ghost-button" onClick={openOperatorDraft}>
                  新建干员
                </button> : <button type="button" className="selection-ghost-button" onClick={() => navigateToAppPath(APP_ROUTE_PATHS.dataWorkspace)}>打开官方资料更新</button>}
              </div>
            ) : (
              <div className="selection-character-grid">
                {filteredCharacters.map((character) => {
                  const selected = isSelected(character.id);
                  const disabled = !selected && isFull;
                  return (
                    <button
                      key={character.id}
                      type="button"
                      className={`selection-character-card${selected ? ' is-selected' : ''}`}
                      onClick={() => toggleCharacter(character)}
                      disabled={disabled}
                      title={disabled ? '最多选择 4 位干员' : character.name}
                    >
                      {renderAvatar(character)}
                      <span className="selection-character-main">
                        <strong>{character.name}</strong>
                        <span>{character.profession || '-'}</span>
                      </span>
                      <span
                        className="selection-element-pill"
                        style={{ borderColor: ELEMENT_COLORS[character.element] || '#8a8f98' }}
                      >
                        {ELEMENT_LABELS[character.element] || character.element || '-'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
