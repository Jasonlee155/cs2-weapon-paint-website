import { useEffect, useState } from 'react'
import { fetchCatalog } from '../lib/dataCache'

// Optional catalogs enrich existing cards/slots, never gate the underlying data.
export function useCatalog(url, enabled) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetchCatalog(url).then(
      (data) => {
        if (!cancelled) setRows(data)
      },
      (error) => console.warn(`Could not load ${url}`, error),
    )
    return () => {
      cancelled = true
    }
  }, [url, enabled])
  return rows
}
