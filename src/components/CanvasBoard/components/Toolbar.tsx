/**
 * Toolbar 工具栏组件
 *
 * 功能说明：
 * - 页面顶部的操作栏，提供返回、快照保存、快照恢复、排轴分享、伤害计算等功能
 * - 左侧：返回按钮
 * - 中间：干员组数量控制（2~5组）
 * - 右侧：保存按钮、恢复按钮、计算伤害按钮
 *
 * 使用场景：
 * - CanvasBoard 画布区域顶部
 */

interface ToolbarProps {
  /** 当前干员组数量（2~5） */
  staffCount: number;
  minimumStaffCount?: number;
  /** 返回按钮点击事件 */
  onBack: () => void;
  /** 增加干员组按钮点击事件 */
  onAddGroup: () => void;
  /** 减少干员组按钮点击事件 */
  onRemoveGroup: () => void;
  /** 导出本地存档按钮点击事件 */
  onSave?: () => void;
  savePending?: boolean;
  /** 恢复按钮点击事件 */
  onRestore?: () => void;
  /** 分享按钮点击事件 */
  onShare?: () => void;
  /** 计算伤害/生成报表点击事件 */
  onCalculate?: () => void;
}

/**
 * Toolbar 工具栏组件
 *
 * @param props - 组件属性
 * @param props.staffCount - 当前干员组数量
 * @param props.onBack - 返回按钮回调
 * @param props.onAddGroup - 增加干员组回调
 * @param props.onRemoveGroup - 减少干员组回调
 */
export function Toolbar({
  staffCount,
  minimumStaffCount = 2,
  onBack,
  onAddGroup,
  onRemoveGroup,
  onSave,
  savePending,
  onRestore,
  onShare,
  onCalculate,
}: ToolbarProps) {
  return (
    <div className="toolbar">
      {/* 左侧：返回按钮 */}
      <button className="btn-back" onClick={onBack}>
        返回
      </button>

      {/* 中间：干员组数量控制（加减按钮 + 当前组号显示） */}
      <div className="staff-group-controls">
        {/* 减少干员组按钮 - 最少2组时禁用 */}
        <button
          className="btn-remove-group"
          aria-label="减少排轴组"
          onClick={onRemoveGroup}
          disabled={staffCount <= minimumStaffCount}
        >
          -
        </button>

        {/* 当前组号显示 */}
        <span className="staff-group-count">第{staffCount}组</span>

        {/* 增加干员组按钮 - 最多5组时禁用 */}
        <button
          className="btn-add-group"
          aria-label="增加排轴组"
          onClick={onAddGroup}
          disabled={staffCount >= 5}
        >
          +
        </button>
      </div>

      {/* 右侧：保存和伤害计算按钮 */}
      <div className="toolbar-right">
        <button
          className="btn-save"
          onClick={onSave}
          disabled={savePending}
          title="保存到这个浏览器的存档库"
        >
          保存到浏览器
        </button>
        <button className="btn-save" onClick={onRestore} disabled={savePending}>我的存档</button>
        <button className="btn-save" onClick={onShare} disabled={savePending}>导出</button>
        <button className="btn-calculate" onClick={onCalculate} disabled={savePending}>看报表</button>
      </div>
    </div>
  );
}
