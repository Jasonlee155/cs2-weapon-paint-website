// Plugin identities are stable across releases and independent of locale and row order.
export function catalogKey(row) {
  if (row.weapon_defindex != null) return `${row.weapon_defindex}:${row.paint}`
  return String(row.model ?? row.id)
}
