import { HTTPException } from 'hono/http-exception'
import { currentUser } from './session.js'
import { type App, type Context, type Db, type Fields, badRequest, fields } from './core.js'

const maxLoadouts = 20
const maxNameBytes = 48
const encoder = new TextEncoder()
const summary = `l.id, l.name, l.scope, l.weapon_team, l.is_public, l.thumb_url,
  l.thumb_defindex, l.thumb_paint_id, l.created_at, l.updated_at`
const skinColumns = `weapon_defindex, weapon_paint_id, weapon_wear, weapon_seed,
  weapon_nametag, weapon_stattrak, weapon_stattrak_count, weapon_sticker_0,
  weapon_sticker_1, weapon_sticker_2, weapon_sticker_3, weapon_sticker_4, weapon_keychain`
const emptySticker = '0;0;0;0;0;0;0'

type Team = 2 | 3
type Paint = {
  weapon_defindex: number
  weapon_paint_id?: number
  weapon_wear?: number
  weapon_seed?: number
}
type Skin = Paint & {
  weapon_nametag?: string | null
  weapon_stattrak?: number
  weapon_stattrak_count?: number
  weapon_sticker_0?: string
  weapon_sticker_1?: string
  weapon_sticker_2?: string
  weapon_sticker_3?: string
  weapon_sticker_4?: string
  weapon_keychain?: string
}
type Snapshot = {
  weapon_team: Team
  skins: Skin[]
  knife: string | null
  gloves: Paint | null
  agent: string | null
  music_id: number | null
  pin_id: number | null
}
type Payload = Partial<Snapshot> & {
  scope?: string
  team?: Snapshot
  t?: Snapshot
  ct?: Snapshot
}
type Metadata = {
  name: string
  scope: string
  weapon_team: Team | null
  is_public: number
  thumb_url: string
  thumb_defindex: number | null
  thumb_paint_id: number | null
}
type Saved = Metadata & { id: number; steamid: string; payload: string | Payload }

function teamCode(value: string | undefined): Team {
  if (value === 'T' || value === '2') return 2
  if (value === 'CT' || value === '3') return 3
  return badRequest('Invalid team')
}

function integer(value: string | undefined): number {
  return Number.parseInt(value ?? '', 10) || 0
}

function normalize(value: string | undefined) {
  const name = value?.trim().replace(/\s+/gu, ' ')
  return name && encoder.encode(name).length <= maxNameBytes ? name : null
}

function truncate(value: string, bytes: number) {
  const encoded = encoder.encode(value)
  if (encoded.length <= bytes) return value
  // Don't split a multibyte character at the byte limit.
  while (bytes > 0 && (encoded[bytes]! & 0xc0) === 0x80) bytes--
  return new TextDecoder().decode(encoded.subarray(0, bytes))
}

function notFound(): never {
  throw new HTTPException(404, { message: 'Not found' })
}

function decode(value: Saved['payload']): Payload | null {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value) as Payload | null
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

// Older installations may not have the music or pin table.
async function optionalTable<T>(operation: () => Promise<T>) {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ER_NO_SUCH_TABLE') return undefined
    throw error
  }
}

async function snapshot(db: Db, steamId: string, team: Team): Promise<Snapshot> {
  const args = [steamId, team]
  const skins = await db.rows<Skin>(`SELECT ${skinColumns} FROM wp_player_skins WHERE steamid = ? AND weapon_team = ?`, args)
  const agentColumn = team === 2 ? 'agent_t' : 'agent_ct'
  const [items] = await db.rows<{ knife: string | null; gloves: number | null; agent: string | null }>(
    `SELECT (SELECT knife FROM wp_player_knife WHERE steamid = ? AND weapon_team = ?) AS knife,
            (SELECT weapon_defindex FROM wp_player_gloves WHERE steamid = ? AND weapon_team = ?) AS gloves,
            (SELECT ${agentColumn} FROM wp_player_agents WHERE steamid = ?) AS agent`, [...args, ...args, steamId])
  const def = items?.gloves
  const paint = def == null ? undefined : skins.find(s => Number(s.weapon_defindex) === Number(def))
  const music = await optionalTable(() => db.rows<{ music_id: number }>(
    'SELECT music_id FROM wp_player_music WHERE steamid = ? AND weapon_team = ?', args))
  const pins = await optionalTable(() => db.rows<{ id: number }>(
    'SELECT id FROM wp_player_pins WHERE steamid = ? AND weapon_team = ?', args))
  return {
    weapon_team: team, skins, knife: items?.knife ?? null, agent: items?.agent || null,
    gloves: def == null ? null : {
      weapon_defindex: Number(def), weapon_paint_id: Number(paint?.weapon_paint_id ?? 0),
      weapon_wear: Number(paint?.weapon_wear ?? 0.000001), weapon_seed: Number(paint?.weapon_seed ?? 0),
    },
    music_id: music?.[0]?.music_id ?? null, pin_id: pins?.[0]?.id ?? null,
  }
}

async function applyTeam(db: Db, steamId: string, team: Team, data: Partial<Snapshot> | undefined) {
  if (!data || typeof data !== 'object') throw new HTTPException(500, { message: 'Corrupt payload' })
  const args = [steamId, team]
  for (const table of ['skins', 'knife', 'gloves']) {
    await db.run(`DELETE FROM wp_player_${table} WHERE steamid = ? AND weapon_team = ?`, args)
  }
  const values: unknown[] = []
  const groups: string[] = []
  function addSkin(s: Skin) {
    groups.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    values.push(steamId, team, Number(s.weapon_defindex), Number(s.weapon_paint_id ?? 0),
      Number(s.weapon_wear ?? 0.000001), Number(s.weapon_seed ?? 0), s.weapon_nametag ?? null,
      Number(s.weapon_stattrak ?? 0), Number(s.weapon_stattrak_count ?? 0),
      s.weapon_sticker_0 ?? emptySticker, s.weapon_sticker_1 ?? emptySticker,
      s.weapon_sticker_2 ?? emptySticker, s.weapon_sticker_3 ?? emptySticker,
      s.weapon_sticker_4 ?? emptySticker, s.weapon_keychain ?? '0;0;0;0;0')
  }
  const gloves = data.gloves
  let hasGloves = false
  for (const skin of data.skins ?? []) {
    if (skin?.weapon_defindex == null) continue
    if (gloves && Number(skin.weapon_defindex) === Number(gloves.weapon_defindex)) hasGloves = true
    addSkin(skin)
  }
  if (gloves?.weapon_defindex != null) {
    await db.run('INSERT INTO wp_player_gloves (steamid, weapon_team, weapon_defindex) VALUES (?, ?, ?)',
      [...args, Number(gloves.weapon_defindex)])
    if (!hasGloves) addSkin(gloves)
  }
  if (groups.length) {
    await db.run(`INSERT INTO wp_player_skins (steamid, weapon_team, ${skinColumns}) VALUES ${groups.join(',')}`, values)
  }
  if (data.knife) {
    await db.run('INSERT INTO wp_player_knife (steamid, weapon_team, knife) VALUES (?, ?, ?)', [...args, data.knife])
  }
  if (data.agent) {
    const column = team === 2 ? 'agent_t' : 'agent_ct'
    await db.run(`INSERT INTO wp_player_agents (steamid, ${column}) VALUES (?, ?) ON DUPLICATE KEY UPDATE ${column} = ?`,
      [steamId, data.agent, data.agent])
  }
  for (const [table, column, value] of [['music', 'music_id', data.music_id], ['pins', 'id', data.pin_id]] as const) {
    await optionalTable(async () => {
      await db.run(`DELETE FROM wp_player_${table} WHERE steamid = ? AND weapon_team = ?`, args)
      if (value != null) {
        await db.run(`INSERT INTO wp_player_${table} (steamid, weapon_team, ${column}) VALUES (?, ?, ?)`, [...args, Number(value)])
      }
    })
  }
}

async function store(db: Db, steamId: string, meta: Metadata, payload: Saved['payload'], id?: number) {
  const args = [meta.scope, meta.weapon_team, meta.is_public, meta.thumb_url, meta.thumb_defindex,
    meta.thumb_paint_id, typeof payload === 'string' ? payload : JSON.stringify(payload)]
  if (id != null) {
    await db.run(`UPDATE wp_saved_loadouts SET scope = ?, weapon_team = ?, is_public = ?, thumb_url = ?,
      thumb_defindex = ?, thumb_paint_id = ?, payload = ?, updated_at = NOW() WHERE id = ? AND steamid = ?`,
    [...args, id, steamId])
    return Number(id)
  }
  const result = await db.run(`INSERT INTO wp_saved_loadouts
    (steamid, name, scope, weapon_team, is_public, thumb_url, thumb_defindex, thumb_paint_id, payload, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`, [steamId, meta.name, ...args])
  return result.insertId
}

async function save(db: Db, steamId: string, body: Fields, isPublic: number, copy?: Saved, target?: Saved) {
  const name = normalize(body.name) ?? (copy ? normalize(`${copy.name} copy`) ?? 'Loadout' : target?.name ?? badRequest('Invalid name'))
  const scope = copy?.scope ?? body.scope ?? target?.scope ?? 'team'
  if (scope !== 'team' && scope !== 'both') return badRequest('Invalid scope')
  const team = scope === 'both' ? null : copy ? copy.weapon_team : body.team ? teamCode(body.team) : target?.weapon_team ?? teamCode(body.team)
  // Let MySQL compare names using the same collation as the unique index.
  const owned = await db.rows<{ id: number; matches_name: number }>(
    'SELECT id, name = ? AS matches_name FROM wp_saved_loadouts WHERE steamid = ? FOR UPDATE', [name, steamId])
  const existing = target ?? owned.find(row => Number(row.matches_name) === 1)
  if ((copy || (!target && !existing)) && owned.length >= maxLoadouts) return null
  if (copy) {
    let candidate = name
    if (existing) {
      for (let n = 2; ; n++) {
        const suffix = ` (${n})`
        candidate = truncate(name, maxNameBytes - suffix.length) + suffix
        const [taken] = await db.rows('SELECT id FROM wp_saved_loadouts WHERE steamid = ? AND name = ?', [steamId, candidate])
        if (!taken) break
      }
    }
    const id = await store(db, steamId, { ...copy, name: candidate, is_public: 0 }, copy.payload)
    return { success: true, id, name: candidate, is_public: 0, copied_from: Number(copy.id) }
  }
  const first = await snapshot(db, steamId, team ?? 2)
  const payload = team == null ? { scope, t: first, ct: await snapshot(db, steamId, 3) } : { scope, team: first }
  const url = body.thumb_url?.trim()
  let def = body.thumb_defindex ? integer(body.thumb_defindex) : null
  let paint = body.thumb_paint_id ? integer(body.thumb_paint_id) : null
  if (!url && (def == null || paint == null)) {
    const skin = first.skins[0]
    def = skin ? Number(skin.weapon_defindex) : null
    paint = skin ? Number(skin.weapon_paint_id ?? 0) : null
  }
  const meta = { name, scope, weapon_team: team, is_public: isPublic, thumb_url: url ? truncate(url, 512) : 'pending',
    thumb_defindex: def, thumb_paint_id: paint }
  const id = await store(db, steamId, meta, payload, existing?.id)
  return { success: true, id, ...meta }
}

async function requireUser(c: Context) {
  const id = await currentUser(c)
  if (!id) return c.json({ error: 'Not logged in' }, 401)
  c.set('steamId', id)
  return null
}

export function registerPresets(app: App) {
  const handler = async (c: Context) => {
    const denied = await requireUser(c)
    if (denied) return denied
    const { db, steamId } = c.var
    const queryFields = Object.fromEntries(new URL(c.req.url).searchParams)
    const requestBody: Fields = c.req.method === 'POST' || c.req.method === 'PUT' ? await fields(c) : {}
    const path = c.req.path
    const pathId = c.req.param('id')
    let action = requestBody.action ?? c.req.query('action')
    if (path === '/api/v1/presets' && c.req.method === 'GET') action = 'list'
    else if (path === '/api/v1/presets/public') action = 'list_public'
    else if (path === '/api/v1/presets/candidates') action = 'candidates'
    else if (path === '/api/v1/presets' && c.req.method === 'POST') action ||= 'save'
    else if (path.endsWith('/apply')) action = 'apply'
    else if (path.endsWith('/public')) action = 'set_public'
    else if (path.endsWith('/copy')) action = 'copy'
    else if (c.req.method === 'PUT') action = 'update'
    else if (c.req.method === 'DELETE') action = 'delete'
    const body: Fields = { ...queryFields, ...requestBody, ...(pathId ? { id: pathId } : {}) }
    const id = integer(body.id ?? (action === 'get' ? c.req.query('id') : undefined))
    const isPublic = body.is_public === '1' || body.is_public === 'true' || body.is_public === 'on' ? 1 : 0
    switch (action) {
      case 'list': {
        const loadouts = await db.rows<Metadata>(`SELECT ${summary} FROM wp_saved_loadouts l
          WHERE l.steamid = ? ORDER BY l.updated_at DESC`, [steamId])
        for (const row of loadouts) row.is_public = Number(row.is_public)
        return c.json({ loadouts })
      }
      case 'list_public': {
        const limit = Math.min(80, Math.max(1, integer(body.limit ?? c.req.query('limit') ?? '40')))
        const loadouts = await db.rows<Metadata & { steamid: string; owner_name: string }>(
          `SELECT ${summary}, l.steamid, u.personaname AS owner_name, u.avatarmedium AS owner_avatar
           FROM wp_saved_loadouts l LEFT JOIN wp_users_data u ON u.steamid = l.steamid
           WHERE l.is_public = 1 AND l.steamid <> ? ORDER BY l.updated_at DESC LIMIT ?`, [steamId, limit])
        for (const row of loadouts) {
          row.is_public = 1
          row.owner_name ||= `Steam ${row.steamid.slice(-5)}`
        }
        return c.json({ loadouts })
      }
      case 'candidates': {
        const both = body.scope === 'both'
        const skins = await db.rows<{ weapon_team: number; weapon_defindex: number; weapon_paint_id: number }>(
          `SELECT weapon_team, weapon_defindex, weapon_paint_id FROM wp_player_skins
           WHERE steamid = ? AND weapon_team ${both ? 'IN (2, 3)' : '= ?'} ORDER BY weapon_team`,
          both ? [steamId] : [steamId, teamCode(body.team)])
        return c.json({ skins })
      }
      case 'update': {
        const [source] = await db.rows<Saved>(`SELECT ${summary}, l.steamid, l.payload FROM wp_saved_loadouts l
          WHERE l.id = ? AND l.steamid = ?`, [id, steamId])
        if (!source) return notFound()
        const publicBody = body.is_public == null ? { ...body, is_public: String(source.is_public) } : body
        const updatePublic = publicBody.is_public === '1' || publicBody.is_public === 'true' || publicBody.is_public === 'on' ? 1 : 0
        const result = await db.transaction(tx => save(tx, steamId, publicBody, updatePublic, undefined, source))
        return result ? c.json(result) : c.json({ error: 'Loadout limit reached', max: maxLoadouts }, 400)
      }
      case 'save':
      case 'copy':
      case 'get': {
        let source: Saved | undefined
        if (action !== 'save') {
          const [row] = await db.rows<Saved>(`SELECT ${summary}, l.steamid, l.payload FROM wp_saved_loadouts l WHERE l.id = ?`, [id])
          if (!row) return notFound()
          const { steamid, ...details } = row
          const owner = steamid === steamId
          if (!owner && Number(row.is_public) !== 1) {
            if (action === 'get') return notFound()
            throw new HTTPException(403, { message: 'Loadout is not public' })
          }
          if (action === 'get') {
            return c.json({ ...details, payload: decode(row.payload), is_public: Number(row.is_public), is_owner: owner })
          }
          source = row
        }
        const result = await db.transaction(tx => save(tx, steamId, body, isPublic, source))
        return result ? c.json(result) : c.json({ error: 'Loadout limit reached', max: maxLoadouts }, 400)
      }
      case 'set_public': {
        const result = await db.run('UPDATE wp_saved_loadouts SET is_public = ?, updated_at = NOW() WHERE id = ? AND steamid = ?',
          [isPublic, id, steamId])
        if (!result.affectedRows) {
          const [owned] = await db.rows('SELECT id FROM wp_saved_loadouts WHERE id = ? AND steamid = ?', [id, steamId])
          if (!owned) return notFound()
        }
        return c.json({ success: true, id, is_public: isPublic })
      }
      case 'apply': {
        const [row] = await db.rows<Pick<Saved, 'scope' | 'weapon_team' | 'payload'>>(
          'SELECT scope, weapon_team, payload FROM wp_saved_loadouts WHERE id = ? AND steamid = ?', [id, steamId])
        if (!row) return notFound()
        const payload = decode(row.payload)
        if (!payload || typeof payload !== 'object') throw new HTTPException(500, { message: 'Corrupt payload' })
        await db.transaction(async tx => {
          if (row.scope === 'both' || payload.scope === 'both') {
            await applyTeam(tx, steamId, 2, payload.t)
            await applyTeam(tx, steamId, 3, payload.ct)
          } else {
            const team = Number(row.weapon_team ?? payload.team?.weapon_team ?? payload.weapon_team)
            if (team !== 2 && team !== 3) throw new HTTPException(500, { message: 'Apply failed: Invalid team in loadout' })
            await applyTeam(tx, steamId, team, payload.team ?? payload)
          }
        })
        return c.json({ success: true })
      }
      case 'delete': {
        const result = await db.run('DELETE FROM wp_saved_loadouts WHERE id = ? AND steamid = ?', [id, steamId])
        return c.json({ success: true, deleted: result.affectedRows })
      }
      default: return badRequest('Invalid action')
    }
  }
  app.get('/api/v1/presets', handler)
  app.get('/api/v1/presets/public', handler)
  app.get('/api/v1/presets/candidates', handler)
  app.post('/api/v1/presets', handler)
  app.put('/api/v1/presets/:id', handler)
  app.delete('/api/v1/presets/:id', handler)
  app.post('/api/v1/presets/:id/apply', handler)
  app.post('/api/v1/presets/:id/public', handler)
  app.post('/api/v1/presets/:id/copy', handler)
}
