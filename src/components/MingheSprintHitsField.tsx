interface Props {
  operatorId: string;
  runtimeSkillId?: string;
  hits?: number;
  onChange: (hits?: number) => void;
}

export function MingheSprintHitsField({ operatorId, runtimeSkillId, hits, onChange }: Props) {
  if (operatorId !== 'chr_0037_minghe' || runtimeSkillId !== 'skill-Q-1') return null;
  return (
    <label className="timeline-mechanic-input">
      <span>裂天实际冲刺命中次数</span>
      <select value={hits ?? 7} aria-label="裂天实际冲刺命中次数"
        onChange={(event) => onChange(Number(event.currentTarget.value))}>
        {Array.from({ length: 8 }, (_, count) => <option key={count} value={count}>{count} 次</option>)}
      </select>
    </label>
  );
}
