const sameRanks = (first, second) => first.length === second.length
  && first.every((value, index) => value === second[index]);

export function equipmentAffixSource(piece, modifier) {
  const getRows = index => piece.equipAttrModifiers.filter(row =>
    row.attrIndex === index && row.modifierType === modifier.modifierType);
  const direct = getRows(modifier.attrIndex).find(row => row.attrType === modifier.attrType)
    ?? getRows(modifier.enhancedAttrIndex).find(row => row.attrType === modifier.attrType);
  const composite = modifier.compositeAttr ? getRows(modifier.enhancedAttrIndex) : [];
  const source = direct ?? composite[0];
  if (!source || (!direct && !composite.every(row => sameRanks(source.attrValues, row.attrValues)))
      || source.attrValues.length !== 4 || !source.attrValues.every(Number.isFinite)) {
    throw new Error(`装备原表档值不完整或不唯一：${piece.itemId} / ${modifier.packAttrType}`);
  }
  const incoming = modifier.compositeAttr === 'AllDamageTakenScalar';
  return {
    source,
    incoming,
    values: incoming ? source.attrValues.map(value => 1 - value) : source.attrValues,
  };
}
