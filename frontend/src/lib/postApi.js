import { apiUrl } from './api'

const inflight = new Map()
const ttlCache = new Map()
let knownCacheVersion = null

export function syncApiCacheVersion(version) {
  if (!version) return
  if (knownCacheVersion != null && knownCacheVersion !== version) ttlCache.clear()
  knownCacheVersion = version
}

function v1Request(endpoint, data) {
  const action = data.action
  const team = data.team || 'T'
  const teamPath = String(team).toLowerCase()
  const defindex = encodeURIComponent(data.weapon_defindex || '')
  const query = (entries) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(entries)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
    }
    const suffix = params.toString()
    return suffix ? `?${suffix}` : ''
  }
  const body = { ...data }
  delete body.action
  delete body.team

  if (endpoint === 'loadout') {
    if (action === 'bootstrap_both') return { method: 'GET', path: '/v1/loadout' }
    if (action === 'bootstrap') return { method: 'GET', path: `/v1/loadout${query({ team })}` }
    if (action === 'getall') return { method: 'GET', path: `/v1/loadout/${teamPath}/weapons` }
    if (action === 'reset_both') return { method: 'DELETE', path: '/v1/loadout' }
    if (action === 'reset_team') return { method: 'DELETE', path: `/v1/loadout/${teamPath}` }
    if (action === 'reset') return { method: 'DELETE', path: `/v1/loadout/${teamPath}/weapons/${defindex}` }
    if (action === 'agent_get') return { method: 'GET', path: `/v1/loadout/${teamPath}/agent` }
    if (action === 'agent_save') return { method: 'PUT', path: `/v1/loadout/${teamPath}/agent`, body }
    if (action === 'gloves_addon_data') return { method: 'GET', path: `/v1/loadout/${teamPath}/gloves` }
    if (action === 'gloves_save') return { method: 'PUT', path: `/v1/loadout/${teamPath}/gloves`, body }
    if (action === 'music_save') return { method: 'PUT', path: `/v1/loadout/${teamPath}/music`, body }
    if (action === 'pin_save') return { method: 'PUT', path: `/v1/loadout/${teamPath}/pin`, body }
    if (action === 'save') return { method: 'PUT', path: `/v1/loadout/${teamPath}/weapons/${defindex}`, body }
  }
  if (endpoint === 'knife') {
    if (action === 'get') return { method: 'GET', path: `/v1/loadout/${teamPath}/knife` }
    if (action === 'set') return { method: 'PUT', path: `/v1/loadout/${teamPath}/knife`, body }
  }
  if (endpoint === 'presets') {
    if (action === 'list') return { method: 'GET', path: '/v1/presets' }
    if (action === 'list_public') return { method: 'GET', path: `/v1/presets/public${query({ limit: data.limit })}` }
    if (action === 'candidates') return { method: 'GET', path: `/v1/presets/candidates${query({ scope: data.scope, team })}` }
    const id = encodeURIComponent(data.id || '')
    if (action === 'save') return { method: 'POST', path: '/v1/presets', body }
    if (action === 'apply') return { method: 'POST', path: `/v1/presets/${id}/apply` }
    if (action === 'delete') return { method: 'DELETE', path: `/v1/presets/${id}` }
    if (action === 'set_public') return { method: 'POST', path: `/v1/presets/${id}/public`, body: { is_public: data.is_public } }
    if (action === 'copy') return { method: 'POST', path: `/v1/presets/${id}/copy` }
  }
  throw new Error(`Unsupported API action: ${endpoint}:${action || 'none'}`)
}

/**
 * Normalized V1 request boundary for the catalog components.
 */
export async function postApi(endpoint, body = {}, opts = {}) {
  const { dedupe = true, ttlMs = 0, signal } = opts
  const payload = {}
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined && value !== null) payload[key] = String(value)
  }
  const plan = v1Request(endpoint, payload)
  const key = `${plan.method}:${plan.path}:${JSON.stringify(plan.body || {})}`
  if (ttlMs > 0) {
    const hit = ttlCache.get(key)
    if (hit && hit.expires > Date.now()) return structuredClone ? structuredClone(hit.data) : JSON.parse(JSON.stringify(hit.data))
  }
  if (dedupe && inflight.has(key)) return inflight.get(key)

  const run = (async () => {
    const init = { method: plan.method, credentials: 'include', signal, headers: {} }
    if (plan.body && Object.keys(plan.body).length) {
      init.headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(plan.body)
    }
    const res = await fetch(apiUrl(plan.path), init)
    const text = await res.text()
    let data
    try { data = JSON.parse(text) } catch { throw new Error(text.slice(0, 180) || `HTTP ${res.status}`) }
    if (!res.ok || data.error || data.errorDB) {
      const err = new Error(data.error || data.errorDB || `HTTP ${res.status}`)
      err.data = data
      err.status = res.status
      throw err
    }
    if (ttlMs > 0 && res.ok) ttlCache.set(key, { expires: Date.now() + ttlMs, data })
    return data
  })()

  if (dedupe) {
    inflight.set(key, run)
    const clear = () => { if (inflight.get(key) === run) inflight.delete(key) }
    run.then(clear, clear)
  }
  return run
}

export function invalidateApiCache(prefix = '') {
  if (prefix === 'loadout' || prefix === 'knife') prefix = '/v1/loadout'
  if (prefix === 'presets') prefix = '/v1/presets'
  if (!prefix) {
    ttlCache.clear()
    return
  }
  for (const key of ttlCache.keys()) if (key.includes(prefix)) ttlCache.delete(key)
}
