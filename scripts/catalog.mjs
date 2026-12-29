import { readdir, readFile, writeFile } from 'node:fs/promises'

// Keep upstream provenance in the source catalogs, not the browser payload.
const dir = new URL('../dist/data/', import.meta.url)
for (const name of await readdir(dir)) {
  if (!name.endsWith('_en.json')) continue
  const file = new URL(name, dir)
  const entries = JSON.parse(await readFile(file, 'utf8'))
  for (const entry of entries) {
    if (entry.image && !entry.image.startsWith('/img/')) {
      throw new Error(`${name}: run pnpm images:mirror and commit the normalized catalog before publishing`)
    }
    delete entry.image_remote
  }
  await writeFile(file, JSON.stringify(entries))
}
