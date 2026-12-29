// Generate only the metadata used by the plugin catalogs. No network on build or page load.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { catalogKey } from '../frontend/catalog-key.mjs'

const revision = 'a1e46c76694ba51e0f9baede63c2f8e98494ebc9'
const source = `https://raw.githubusercontent.com/ByMykel/CSGO-API/${revision}/public/api/zh-CN/`
const frontend = new URL('../frontend/', import.meta.url)
const cache = new Map()
async function upstream(type) {
  if (!cache.has(type)) {
    const file = `${type}.json`
    let rows
    if (process.env.CSGO_API_ZH_DIR) {
      rows = JSON.parse(await readFile(resolve(process.env.CSGO_API_ZH_DIR, file), 'utf8'))
    } else {
      const response = await fetch(source + file, { signal: AbortSignal.timeout(90000) })
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
      rows = await response.json()
    }
    const index = new Map()
    for (const row of rows) {
      const key = type === 'music_kits' ? row.id
        : type === 'skins' ? `${row.weapon.weapon_id}:${row.paint_index ?? 0}`
        : type === 'agents' ? row.model_player.replace(/^agents\/models\//, '').replace(/\.vmdl$/, '')
        : String(row.def_index)
      if (index.has(key)) throw new Error(`Ambiguous ${type} identifier ${key}`)
      index.set(key, row)
    }
    cache.set(type, index)
  }
  return cache.get(type)
}

const base = await upstream('base_weapons')
const weapons = {}
const rarities = {}
const items = {}
const featured = []
const featuredKeys = ['7:1171', '9:279', '60:984', '507:417', '1:962', '7:801', '61:504', '4:38']
for (const type of ['skins', 'gloves', 'agents', 'keychains', 'music', 'music_kits', 'collectibles', 'stickers']) {
  const rows = JSON.parse(await readFile(new URL(`public/data/${type}_en.json`, frontend), 'utf8'))
  const sourceType = type === 'gloves' ? 'skins' : type === 'music' ? 'music_kits' : type
  const lookup = await upstream(sourceType)
  const entries = {}
  for (const row of rows) {
    const key = catalogKey(row)
    const upstreamKey = sourceType === 'music_kits'
      ? `music_kit-${key}${row.name.startsWith('StatTrak') ? '_st' : ''}` : key
    // Some kits only have a StatTrak release; the secondary catalog omits that prefix.
    const hit = lookup.get(upstreamKey) ?? (sourceType === 'music_kits' && lookup.get(`music_kit-${key}_st`))
    let zh = hit?.name
    let rarity = hit?.rarity
    if (type === 'skins' && Number(row.paint) === 0) {
      const weapon = base.get(String(row.weapon_defindex))
      if (!weapon) throw new Error(`Unknown weapon ${row.weapon_name}`)
      weapons[row.weapon_name.slice(7)] = weapon.name
      zh = `${weapon.name} | 默认外观`
      rarity ??= weapon.rarity
    } else if (type === 'gloves' && row.weapon_defindex === 0) {
      zh = '默认手套'
    } else if (type === 'agents' && row.model === 'null') {
      zh = '默认探员'
    } else if (!hit?.name || !rarity) {
      throw new Error(`Missing ${type} metadata for ${key}; check the pinned CSGO-API snapshot`)
    }
    const grade = rarity?.id.replace(/^rarity_/, '') ?? null
    if (grade) rarities[grade] = { zh: rarity.name, color: rarity.color }
    entries[key] = [zh, grade]
    if (type === 'skins' && featuredKeys.includes(key)) {
      featured[featuredKeys.indexOf(key)] = {
        weapon: row.weapon_name, paint: row.paint, paint_name: row.paint_name,
        image: row.image, zh, rarity: grade,
      }
    }
  }
  if (type !== 'music_kits') items[type] = entries
  else for (const [key, value] of Object.entries(entries)) {
    if (items.music[key]?.[0] !== value[0]) throw new Error(`Inconsistent music kit ${key}`)
  }
  console.log(`${type}: ${rows.length} entries`)
}
if (featuredKeys.some((_, i) => !featured[i])) throw new Error('Showcase references a missing finish')
// One record per line keeps catalog updates reviewable without shipping the index to clients.
const groups = Object.entries(items).map(([type, entries]) => {
  const lines = Object.entries(entries).map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
  return `  "${type}": {\n${lines.join(',\n')}\n  }`
})
await writeFile(new URL('catalog-zh.json', frontend), `{\n${groups.join(',\n')}\n}\n`)
await writeFile(new URL('src/lib/itemLabels.json', frontend), JSON.stringify({ weapons, rarities, featured }, null, 2) + '\n')
