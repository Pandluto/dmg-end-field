import type { EquipmentItem, EquipmentLibrary, EquipmentPart } from '../core/services/operatorEquipmentLibrary';
import './EquipmentSetFilter.css';

// These two library groups collect pieces whose game EquipTable.suitID is empty.
const looseGearGroups = new Set(['gear-set-sheyuan', 'gear-set-shu-nan']);
const looseFilter = ':loose';

export function getEquipmentPickerChoices(
  library: EquipmentLibrary | null,
  part: EquipmentPart | undefined,
  preferredSet: string,
  query: string,
) {
  const groups = Object.values(library?.gearSets ?? {}).map((set) => ({
    id: set.gearSetId,
    name: set.name,
    items: Object.values(set.equipments).filter((item) => item.part === part),
  })).filter((group) => group.items.length > 0);
  const options = [
    { id: '', name: '全部' },
    ...groups.filter((group) => !looseGearGroups.has(group.id)).map(({ id, name }) => ({ id, name })),
  ];
  if (groups.some((group) => looseGearGroups.has(group.id))) {
    options.push({ id: looseFilter, name: '散件 / 无套装' });
  }
  const selected = options.some(({ id }) => id === preferredSet) ? preferredSet : '';
  const keyword = query.trim().toLowerCase();
  const matches = new Map<string, EquipmentItem>();
  for (const group of groups) {
    const filterId = looseGearGroups.has(group.id) ? looseFilter : group.id;
    if (selected && selected !== filterId) continue;
    for (const item of group.items) {
      if (!matches.has(item.equipmentId) &&
        [item.name, item.equipmentId, item.part, group.name].some((value) => value.toLowerCase().includes(keyword))) {
        matches.set(item.equipmentId, item);
      }
    }
  }
  const items = [...matches.values()].sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  return { options, selected, items };
}

export function EquipmentSetFilter({ options, selected, query, onSelect, onSearch }: {
  options: Array<{ id: string; name: string }>;
  selected: string;
  query: string;
  onSelect: (value: string) => void;
  onSearch: (value: string) => void;
}) {
  return (
    <div className="equipment-set-filter">
      <input type="search" placeholder="搜索装备" aria-label="搜索装备" value={query}
        onChange={(event) => onSearch(event.currentTarget.value)} />
      <div role="group" aria-label="按套装筛选" className="equipment-set-filter-options">
        {options.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={selected === id} onClick={() => onSelect(id)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
