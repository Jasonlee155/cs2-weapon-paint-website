import labels from './itemLabels.json' with { type: 'json' }
const { rarities } = labels

const rarityEnglish = {
  default_weapon: 'Base Grade', common_weapon: 'Consumer Grade', uncommon_weapon: 'Industrial Grade',
  rare_weapon: 'Mil-Spec Grade', mythical_weapon: 'Restricted', legendary_weapon: 'Classified',
  ancient_weapon: 'Covert', contraband_weapon: 'Contraband',
  default: 'Default', common: 'Base Grade', rare: 'High Grade', mythical: 'Remarkable',
  legendary: 'Exotic', ancient: 'Extraordinary', contraband: 'Contraband',
  rare_character: 'Distinguished', mythical_character: 'Exceptional',
  legendary_character: 'Superior', ancient_character: 'Master',
}

export function itemName(item, locale) {
  if (!item) return ''
  if (locale === 'zh' && item.zh) return item.zh
  return item.paint_name || item.agent_name || item.name || ''
}

export function matchesItem(item, terms) {
  const text = `${itemName(item)} ${item.zh || ''} ${item.weapon_name || ''} ${item.paint ?? item.id ?? ''}`.toLowerCase()
  return terms.every(term => text.includes(term))
}

export function rarityLabel(item, locale) {
  const grade = item?.rarity
  if (!grade) return ''
  return locale === 'zh' ? rarities[grade]?.zh : rarityEnglish[grade]
}

// Keep the original name available on hover and never infer rarity from a name or slot.
export function itemProps(item, locale) {
  if (!item) return undefined
  const name = itemName(item, locale)
  const english = itemName(item)
  const grade = rarityLabel(item, locale)
  const color = rarities[item.rarity]?.color
  return {
    title: [name, name !== english && english, grade].filter(Boolean).join(' · '),
    'data-rarity': grade || undefined,
    style: color ? { '--rarity': color } : undefined,
  }
}
