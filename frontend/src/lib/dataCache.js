// Share the parsed catalog for this page only. On reload the browser can
// revalidate with ETags without synchronously serializing MBs to Web Storage.
const mem = new Map()

export function fetchJsonCached(url) {
  if (mem.has(url)) return mem.get(url)
  const pending = fetch(url, { cache: 'no-cache' })
    .then((response) => {
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
      return response.json()
    })
    .catch((error) => {
      mem.delete(url)
      throw error
    })
  mem.set(url, pending)
  return pending
}

export async function fetchCatalog(url) {
  const rows = await fetchJsonCached(url)
  if (!Array.isArray(rows)) {
    mem.delete(url)
    throw new Error(`Invalid catalog: ${url}`)
  }
  return rows
}

export function preloadImages(urls, { concurrency = 8, limit = 48 } = {}) {
  const list = Array.from(new Set((urls || []).filter(Boolean))).slice(0, limit)
  if (!list.length) return Promise.resolve()

  let i = 0
  const workers = Array.from({ length: Math.min(concurrency, list.length) }, async () => {
    while (i < list.length) {
      const url = list[i++]
      await new Promise((resolve) => {
        const img = new Image()
        img.onload = img.onerror = () => resolve()
        img.src = url
      })
    }
  })
  return Promise.all(workers)
}

export function preloadImagesIdle(urls, opts) {
  const run = () => {
    preloadImages(urls, opts)
  }
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 1200 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(run, 40)
  return () => clearTimeout(id)
}
