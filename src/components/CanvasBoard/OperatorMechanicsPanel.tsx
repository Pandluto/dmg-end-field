import { useState } from 'react';
import type { SkillType } from '../../types';
import {
  calculateMingheThundertrigger,
  calculatePurrcheGifts,
  calculateSuiInkDamage,
  calculateSweetpieSkill,
} from '../../core/calculators/operatorMechanics';

const amount = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 });

interface MechanicInputProps {
  label: string;
  onChange: (value: number) => void;
  value: number;
  max?: number;
}

function MechanicInput({ label, onChange, value, max }: MechanicInputProps) {
  return (
    <label className="timeline-mechanic-input">
      <span>{label}</span>
      <input
        type="number"
        min={0}
        max={max}
        step={max === undefined ? 'any' : 1}
        value={value || ''}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

function SuiInk({ level }: { level: string }) {
  const [damage, setDamage] = useState(0);
  const [potentialOne, setPotentialOne] = useState(false);
  const result = calculateSuiInkDamage(damage, level, potentialOne);
  return (
    <details className="timeline-detail-card timeline-mechanic-panel">
      <summary>笔意爆发</summary>
      <p>统计目标在笔意期间实际承受的伤害。提前收笔时统计到收笔为止。一次攻击同时命中墨魂和本体时只记录一次。</p>
      <MechanicInput label="笔意期间实际受伤" value={damage} onChange={setDamage} />
      <label><input type="checkbox" checked={potentialOne} onChange={(event) => setPotentialOne(event.currentTarget.checked)} />潜能 1</label>
      <output aria-live="polite">固定伤害 {amount.format(result.fixedDamage)} · 记录 {percent.format(result.rate)} · {result.duration} 秒</output>
    </details>
  );
}

function MingheThundertrigger() {
  const [attack, setAttack] = useState(0);
  const [sourceSkill, setSourceSkill] = useState(0);
  const [layers, setLayers] = useState(0);
  const [upgradedTalent, setUpgradedTalent] = useState(true);
  const [potential, setPotential] = useState(0);
  const result = calculateMingheThundertrigger({ attack, sourceSkill, layers, upgradedTalent, potentialOne: potential >= 1, potentialFive: potential >= 5 });
  return (
    <details className="timeline-detail-card timeline-mechanic-panel">
      <summary>殷雷引爆</summary>
      <p>明河施加导电时按导电等级叠层。猛击引爆目标现有殷雷并清空层数。</p>
      <div className="timeline-mechanic-grid">
        <MechanicInput label="引爆前殷雷层数" value={layers} onChange={setLayers} max={12} />
        <MechanicInput label="明河引爆时的攻击力" value={attack} onChange={setAttack} />
        <MechanicInput label="明河引爆时的源石技艺" value={sourceSkill} onChange={setSourceSkill} />
      </div>
      <div className="timeline-mechanic-options">
        <label><input type="checkbox" checked={upgradedTalent} onChange={(event) => setUpgradedTalent(event.currentTarget.checked)} />天赋二阶</label>
        <label>潜能 <select value={potential} onChange={(event) => setPotential(Number(event.currentTarget.value))}>
          <option value={0}>0 潜</option><option value={1}>1–4 潜</option><option value={5}>5 潜</option>
        </select></label>
      </div>
      <output aria-live="polite">主目标基础伤害 {amount.format(result.targetBaseDamage)} · 周围目标 {amount.format(result.nearbyBaseDamage)}</output>
      <p>电磁基础伤害尚需目标乘区。触发的猛击倍率 ×{result.crushMultiplier}。</p>
    </details>
  );
}

function SweetpieLayers({ level }: { level: string }) {
  const [priorLayers, setPriorLayers] = useState(0);
  const [returnedWeapons, setReturnedWeapons] = useState(0);
  const [potentialThree, setPotentialThree] = useState(false);
  const result = calculateSweetpieSkill(level, priorLayers, returnedWeapons, potentialThree);
  return (
    <details className="timeline-detail-card timeline-mechanic-panel">
      <summary>热切天性</summary>
      <div className="timeline-mechanic-grid">
        <MechanicInput label="施放前已有层数" value={priorLayers} onChange={setPriorLayers} />
        <MechanicInput label="战技回收武器数" value={returnedWeapons} onChange={setReturnedWeapons} max={3} />
      </div>
      <label><input type="checkbox" checked={potentialThree} onChange={(event) => setPotentialThree(event.currentTarget.checked)} />潜能 3</label>
      <output aria-live="polite">自然伤害倍率 {percent.format(result.multiplier)} · 计入 {result.effectiveLayers} 层</output>
      <p>施放后清空 {result.consumedLayers} 层。{result.burns ? '强制施加燃烧。' : '满 3 层时强制施加燃烧。'}</p>
    </details>
  );
}

function PurrcheGifts({ level }: { level: string }) {
  const [bombs, setBombs] = useState(0);
  const [specialGift, setSpecialGift] = useState(false);
  const [potentialFive, setPotentialFive] = useState(false);
  const result = calculatePurrcheGifts(level, bombs, specialGift, potentialFive);
  return (
    <details className="timeline-detail-card timeline-mechanic-panel">
      <summary>终结技礼盒</summary>
      <MechanicInput label="三个礼盒中的炸弹数" value={bombs} onChange={setBombs} max={3} />
      <label><input type="checkbox" checked={specialGift} onChange={(event) => setSpecialGift(event.currentTarget.checked)} />开出特殊赠礼</label>
      <label><input type="checkbox" checked={potentialFive} onChange={(event) => setPotentialFive(event.currentTarget.checked)} />潜能 5</label>
      <output aria-live="polite">物理伤害倍率 {percent.format(result.multiplier)} · 手工作业 {result.crafts} 个</output>
    </details>
  );
}

export function OperatorMechanicsPanel({ id, skillType, level }: { id: string; skillType: SkillType; level: string }) {
  if (id === 'chr_0036_jsspsi' && skillType === 'B') return <SuiInk level={level} />;
  if (id === 'chr_0037_minghe' && (skillType === 'B' || skillType === 'Q')) return <MingheThundertrigger />;
  if (id === 'chr_0040_sweetpie' && skillType === 'B') return <SweetpieLayers level={level} />;
  if (id === 'chr_0038_purrche' && skillType === 'Q') return <PurrcheGifts level={level} />;
  return null;
}
