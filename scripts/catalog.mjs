import { readdir, writeFile } from 'node:fs/promises'
import { renderCatalog } from '../frontend/catalog.mjs'

const dir = new URL('../dist/data/', import.meta.url)
for (const name of await readdir(dir)) {
  if (!name.endsWith('_en.json')) continue
  const file = new URL(name, dir)
  await writeFile(file, await renderCatalog(file, name.slice(0, -'_en.json'.length)))
}
