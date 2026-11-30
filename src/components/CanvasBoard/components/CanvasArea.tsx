import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { MouseEvent } from 'react';
import { Character, SkillButton, CanvasConfig, SkillButtonSkillChangePayload, SkillButtonSkillOption } from '../../../types';
import { SkillButtonComponent } from '../SkillButton';
import { isInkSettlement } from '../../../core/calculators/timelineMechanics';
import type { TimelineData } from '../../../types';
import {
  getGridNodeCenterX,
  getGridLineCenterY,
  LINE_ROW_INDICES,
  GRID_ROW_HEIGHT,
  GRID_NODE_COUNT,
} from '../../../core/calculators/gridSnapLayout';
import { normalizeAssetUrl } from '../../../utils/assetResolver';
import { OptionalLiquidTideCanvasEffects } from '../../../platform/theme/OptionalLiquidTideEffects';

interface CanvasAreaProps {
  activeSkillButtonId?: string | null;
  config: CanvasConfig;
  staffCount: number;
  selectedCharacters: Character[];
  skillButtons: SkillButton[];
  onButtonMouseDown: (event: MouseEvent, buttonId: string) => void;
  onButtonContextMenu: (event: MouseEvent, buttonId: string) => void;
  onCanvasClick: () => void;
  onCanvasPlaceCopy: (e: MouseEvent) => void;
  timelineData?: TimelineData;
  contextMenuState?: { buttonId: string; position: { x: number; y: number } } | null;
  onConfirmRemove?: () => void;
  onCloseContextMenu?: () => void;
  onCopy?: () => void;
  onChangeSkillType?: (payload: SkillButtonSkillChangePayload) => void;
  getSkillChangeOptions?: (button: SkillButton) => SkillButtonSkillOption[];
  isDraggingActive?: boolean;
  isBrowseMode?: boolean;
  isInspectMode?: boolean;
  isDragDisabled?: boolean;
  resistanceRevision?: number;
}

// 表格行列标注：0行显示字母(A-O)，0列显示数字(1-8)
const columnLabels = Array.from({ length: 15 }, (_, index) => String.fromCharCode(65 + index));
const rowLabels = Array.from({ length: 8 }, (_, index) => String(index + 1));

export const CanvasArea = forwardRef<HTMLDivElement, CanvasAreaProps>(({
  activeSkillButtonId = null,
  config,
  staffCount,
  selectedCharacters,
  skillButtons,
  onButtonMouseDown,
  onButtonContextMenu,
  onCanvasPlaceCopy,
  timelineData,
  contextMenuState,
  onConfirmRemove,
  onCloseContextMenu,
  onCopy,
  onChangeSkillType,
  getSkillChangeOptions,
  isDraggingActive = false,
  isBrowseMode = false,
  isInspectMode = false,
  isDragDisabled = false,
  resistanceRevision = 0,
}, canvasRef) => {
  const localCanvasRef = useRef<HTMLDivElement | null>(null);
  const [inkRevision, setInkRevision] = useState(0);
  const [inkPreview, setInkPreview] = useState<ReadonlySet<string> | null>(null);
  const hasInk = timelineData?.staffLines.some((line) => line.buttons.some((b) => isInkSettlement(b.characterId, b.runtimeSkillId)));
  useEffect(() => {
    if (!hasInk) return;
    let frame: number | undefined;
    const refresh = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => { frame = undefined; setInkRevision((r) => r + 1); });
    };
    window.addEventListener('timeline-ink-input-changed',refresh);
    window.addEventListener('focus',refresh);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener('timeline-ink-input-changed',refresh);
      window.removeEventListener('focus',refresh);
    };
  },[hasInk]);
  const setCanvasRef = useCallback((node: HTMLDivElement | null) => {
    localCanvasRef.current = node;
    if (typeof canvasRef === 'function') {
      canvasRef(node);
    } else if (canvasRef) {
      (canvasRef as MutableRefObject<HTMLDivElement | null>).current = node;
    }
  }, [canvasRef]);

  const glassElementSignature = useMemo(
    () => [
      isBrowseMode ? 'browse' : 'edit',
      isInspectMode ? 'inspect' : 'normal',
      ...skillButtons.map((button) => `${button.id}:${button.skillType}`),
    ].join('|'),
    [isBrowseMode, isInspectMode, skillButtons],
  );
  const glassRenderSignature = useMemo(
    () => [
      activeSkillButtonId ?? '',
      isDraggingActive ? 'dragging' : 'still',
      isBrowseMode ? 'browse' : 'edit',
      isInspectMode ? 'inspect' : 'normal',
      ...skillButtons.map((button) => [
        button.id,
        button.position.x,
        button.position.y,
        button.skillType,
        button.skillDisplayName ?? '',
        button.skillIconUrl ?? '',
      ].join(':')),
    ].join('|'),
    [activeSkillButtonId, isBrowseMode, isDraggingActive, isInspectMode, skillButtons],
  );

  const renderSkillButtons = () => {
    return skillButtons
      .map((button) => (
        <SkillButtonComponent
          key={button.id}
          isDetailRouteActive={activeSkillButtonId === button.id}
          button={button}
          size={config.skillButtonSize}
          onMouseDown={(event) => onButtonMouseDown(event, button.id)}
          onContextMenu={(event) => onButtonContextMenu(event, button.id)}
          isBrowseMode={isBrowseMode}
          isInspectMode={isInspectMode}
          isDragDisabled={isDragDisabled}
          resistanceRevision={resistanceRevision}
          inkRevision={inkRevision}
          inkPreviewActive={inkPreview !== null}
          inkPreviewSelected={inkPreview?.has(button.id)}
          onInkPreviewChange={setInkPreview}
          timelineData={timelineData}
          contextMenuState={contextMenuState}
          onConfirmRemove={onConfirmRemove}
          onCloseContextMenu={onCloseContextMenu}
          onCopy={onCopy}
          onChangeSkillType={onChangeSkillType}
          skillChangeOptions={getSkillChangeOptions?.(button) ?? []}
        />
      ));
  };

  
  const renderGridGroups = () => {
    return Array.from({ length: staffCount }, (_, index) => (
      <div key={`grid-row-${index}`} className="canvas-grid-row">
        <div className="canvas-grid-group">
          <div className="canvas-grid-header-bg" aria-hidden="true" />
          <div className="canvas-grid-background" aria-hidden="true" />
          <div className="canvas-grid-labels" aria-hidden="true">
            <div className="canvas-grid-corner" />
            <div className="canvas-grid-column-labels">
              {columnLabels.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
            <div className="canvas-grid-row-labels">
              {rowLabels.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
          </div>
        </div>
        {renderStaffVisualGroup(index)}
      </div>
    ));
  };

  // 渲染谱线视觉层 - 独立UI层覆盖在表格背景上方
  const renderStaffVisualGroup = (staffIndex: number) => {
    return (
      <div key={`staff-visual-${staffIndex}`} className="canvas-staff-visual-group" role="group" aria-label={`第 ${staffIndex + 1} 组排轴位置`}>
        {LINE_ROW_INDICES.map((_, lineIndex) => {
          const character = selectedCharacters[lineIndex];
          const lineCenterY = getGridLineCenterY(lineIndex);
          
          return (
            <div
              key={`staff-line-${staffIndex}-${lineIndex}`}
              className="canvas-staff-visual-line"
              role="group"
              aria-label={character ? `${character.name} 排轴行` : `第 ${lineIndex + 1} 行空位`}
              data-line-index={lineIndex}
              style={{ top: lineCenterY }}
            >
              <div className="canvas-staff-line" aria-hidden="true" />
              
              <div className="canvas-staff-line-label">
                {character?.avatarUrl && (
                  <img
                    className="canvas-staff-avatar"
                    src={normalizeAssetUrl(character.avatarUrl)}
                    alt=""
                    onError={(event) => {
                      (event.target as HTMLImageElement).style.display = 'none';
                    }}
                  />
                )}
              </div>
              
              <div className="canvas-damage-nodes">
                {Array.from({ length: GRID_NODE_COUNT }, (_, nodeIndex) => {
                  const nodeCenterX = getGridNodeCenterX(nodeIndex);
                  return (
                    <div
                      key={`node-${staffIndex}-${lineIndex}-${nodeIndex}`}
                      className="canvas-damage-node"
                      role="group"
                      aria-label={`第 ${staffIndex + 1} 组 ${character?.name ?? `第 ${lineIndex + 1} 行`} 节点 ${nodeIndex + 1}`}
                      style={{ left: nodeCenterX - 1, top:  GRID_ROW_HEIGHT / 2 - 3 }}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="canvas-area" role="region" aria-label="排轴画布">
      <div
        ref={setCanvasRef}
        className={`canvas-container${isDraggingActive ? ' is-dragging-active' : ''}`}
        onClick={onCanvasPlaceCopy}
      >
        <OptionalLiquidTideCanvasEffects
          rootRef={localCanvasRef}
          elementSignature={glassElementSignature}
          renderSignature={glassRenderSignature}
        />
        <img
          className="liquid-tide-capture-image"
          src="/assets/themes/liquid-tide/anmi-anniversary.jpg"
          alt=""
          aria-hidden="true"
          crossOrigin="anonymous"
          draggable={false}
        />
        <div className="liquid-tide-capture-overlay" aria-hidden="true" />
        <div className="canvas-grid-shell">
          <div className="canvas-grid-stack">
            <div className="canvas-left-top-spacer" aria-hidden="true" />
            {renderGridGroups()}
          </div>
        </div>
        {renderSkillButtons()}
      </div>
    </div>
  );
});
