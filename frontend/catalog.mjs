import { readFile } from 'node:fs/promises'
import { catalogKey } from './catalog-key.mjs'

// Node only: Vite dev middleware and the production build share this join.
const metadata = JSON.parse(await readFile(new URL('./catalog-zh.json', import.meta.url), 'utf8'))
export async function renderCatalog(file, type) {
  const entries = JSON.parse(await readFile(file, 'utf8'))
  const names = metadata[type === 'music_kits' ? 'music' : type]
  for (const entry of entries) {
    if (entry.image && !entry.image.startsWith('/img/')) {
      throw new Error(`${type}: run pnpm images:mirror and commit the normalized catalog before publishing`)
    }
    delete entry.image_remote
    const label = names?.[catalogKey(entry)]
    if (label) {
      entry.zh = label[0]
      if (label[1]) entry.rarity = label[1]
    }
  }
  return JSON.stringify(entries)
}
