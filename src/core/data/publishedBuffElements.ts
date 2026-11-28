import type { ElementType } from '../../types';

/** Identifiers from the 1.7.2 published archives, before Buff metadata described the second damage bonus. */
export const publishedBuffElements: Record<string, Record<string, { type: string; element: ElementType }>> = {
  chr_0040_sweetpie: {
    'weapon-return': { type: 'magicDmgBonus', element: 'nature' },
    'talent-1-2-weapon-return': { type: 'magicDmgBonus', element: 'nature' },
  },
};
