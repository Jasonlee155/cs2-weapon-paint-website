import { type App, type Db, type Fields, badRequest, fields } from './core.js'

type Team = 2 | 3
type Agents = { agent_t: string | null; agent_ct: string | null }
type GloveModel = { weapon_team: number; weapon_defindex: number }
type GlovePaint = { weapon_paint_id: number; weapon_wear: number; weapon_seed: number }
type Equipment = Agents & {
  weapon_team: Team
  knife: string | null
  music_id: number | null
  pin_id: number | null
}

const defaultKnife = 'weapon_knife'
const paintColumns = ['weapon_paint_id', 'weapon_wear', 'weapon_seed']
const stickerColumns = Array.from({ length: 5 }, (_, i) => `weapon_sticker_${i}`)
const skinColumns = [
  ...paintColumns, 'weapon_nametag', 'weapon_stattrak', 'weapon_stattrak_count',
  ...stickerColumns, 'weapon_keychain',
]
const selectSkins = `SELECT weapon_defindex, ${skinColumns.join(', ')}
  FROM wp_player_skins WHERE steamid = ? AND weapon_team = ?`

// Only update the columns supplied by this editor. Glove saves must leave other details intact.
function skinUpsert(columns: string[]) {
  const placeholders = columns.map(() => '?').join(', ')
  const updates = columns.map(col => `${col} = VALUES(${col})`).join(', ')
  return `INSERT INTO wp_player_skins (steamid, weapon_team, weapon_defindex, ${columns.join(', ')})
    VALUES (?, ?, ?, ${placeholders}) ON DUPLICATE KEY UPDATE ${updates}`
}
const savePaint = skinUpsert(paintColumns)
const saveSkin = skinUpsert(skinColumns)

function teamId(value: string | undefined): Team {
  if (value === 'T') return 2
  if (value === 'CT') return 3
  return badRequest('Invalid team')
}

function numeric(value: string | undefined) {
  const n = Number.parseFloat(value ?? '')
  return Number.isFinite(n) ? n : 0
}

function integer(value: string | undefined) {
  return Math.trunc(numeric(value))
}

function sticker(value: string | undefined) {
  const raw = value?.trim()
  const id = integer(raw)
  if (!raw || id <= 0) return '0;0;0;0;0;0;0'
  // Legacy clients send just an ID. A missing scale means 1, not 0.
  const [, schema, x, y, wear, scale, rotation] = raw.split(';', 7)
  return `${id};${numeric(schema)};${numeric(x)};${numeric(y)};${numeric(wear)};${scale ? numeric(scale) : 1};${numeric(rotation)}`
}

async function readGloves(db: Db, steamId: string) {
  // A single-weapon reset can remove the paint without unequipping the glove model.
  const rows = await db.rows<GloveModel & (GlovePaint | { weapon_paint_id: null })>(
    `SELECT g.weapon_team, g.weapon_defindex, s.weapon_paint_id, s.weapon_wear, s.weapon_seed
     FROM wp_player_gloves g LEFT JOIN wp_player_skins s
       ON s.steamid = g.steamid AND s.weapon_team = g.weapon_team AND s.weapon_defindex = g.weapon_defindex
     WHERE g.steamid = ?`, [steamId],
  )
  const gloves_models: GloveModel[] = []
  const gloves_skins: (GloveModel & GlovePaint)[] = []
  for (const row of rows) {
    gloves_models.push({ weapon_team: row.weapon_team, weapon_defindex: row.weapon_defindex })
    if (row.weapon_paint_id !== null) gloves_skins.push(row)
  }
  return { gloves_models, gloves_skins }
}

async function bootstrap(db: Db, steamId: string, team: Team | null) {
  // Start from the requested teams so a new player needs no seeded equipment rows.
  const params: unknown[] = [steamId, steamId, steamId, steamId]
  if (team !== null) params.push(team)
  const rows = await db.rows<Equipment>(
    `SELECT t.weapon_team, k.knife, m.music_id, p.id AS pin_id, a.agent_t, a.agent_ct
     FROM (SELECT 2 AS weapon_team UNION ALL SELECT 3) t
     LEFT JOIN wp_player_knife k ON k.steamid = ? AND k.weapon_team = t.weapon_team
     LEFT JOIN wp_player_music m ON m.steamid = ? AND m.weapon_team = t.weapon_team
     LEFT JOIN wp_player_pins p ON p.steamid = ? AND p.weapon_team = t.weapon_team
     LEFT JOIN wp_player_agents a ON a.steamid = ?
     ${team === null ? '' : 'WHERE t.weapon_team = ?'}`, params,
  )
  const agents = { agent_t: rows[0]?.agent_t ?? null, agent_ct: rows[0]?.agent_ct ?? null }
  const gloves = await readGloves(db, steamId)
  async function loadout(id: Team) {
    const row = rows.find(r => Number(r.weapon_team) === id)
    return {
      knife: row?.knife || defaultKnife,
      skins: await db.rows(selectSkins, [steamId, id]),
      music_id: row?.music_id ?? null,
      pin_id: row?.pin_id ?? null,
    }
  }
  if (team === null) return { agents, t: await loadout(2), ct: await loadout(3), gloves }
  return { ...await loadout(team), agents, gloves }
}

async function writeSkin(db: Db, steamId: string, team: Team, form: Fields) {
  const defindex = form.weapon_defindex ?? ''
  const stattrak = integer(form.stattrak) ? 1 : 0
  const count = stattrak ? Math.max(0, integer(form.stattrak_count)) : 0
  const keychain = [form.keychainId ?? 0, form.offsetX ?? 0, form.offsetY ?? 0, form.offsetZ ?? 0, form.keychainSeed ?? 0].join(';')
  await db.run(saveSkin, [
    steamId, team, defindex, form.paint ?? 0, form.wear ?? 0, form.seed ?? 0,
    form.nametag ?? null, stattrak, count, ...stickerColumns.map(col => sticker(form[col])), keychain,
  ])
}

async function writeGloves(db: Db, steamId: string, team: Team, form: Fields) {
  const defindex = form.weapon_defindex ?? ''
  await db.transaction(async tx => {
    await tx.run(savePaint, [steamId, team, defindex, form.paint ?? 0, form.wear ?? 0, form.seed ?? 0])
    await tx.run(
      `INSERT INTO wp_player_gloves (steamid, weapon_team, weapon_defindex) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE weapon_defindex = VALUES(weapon_defindex)`, [steamId, team, defindex],
    )
  })
}

async function saveAddon(db: Db, steamId: string, team: Team, form: Fields) {
  const music = form.action === 'music_save'
  const table = music ? 'wp_player_music' : 'wp_player_pins'
  const column = music ? 'music_id' : 'id'
  const id = integer(music ? form.music_id : form.pin_id)
  const both = /^(1|true|yes|on)$/i.test(form.both_teams ?? '')
  const teams = both ? [2, 3] : [team]
  // One statement keeps a both-team change atomic.
  if (id <= 0) {
    await db.run(
      `DELETE FROM ${table} WHERE steamid = ? AND weapon_team IN (${both ? '?, ?' : '?'})`,
      [steamId, ...teams],
    )
  } else {
    await db.run(
      `INSERT INTO ${table} (steamid, weapon_team, ${column}) VALUES ${both ? '(?, ?, ?), (?, ?, ?)' : '(?, ?, ?)'}
       ON DUPLICATE KEY UPDATE ${column} = VALUES(${column})`,
      both ? [steamId, 2, id, steamId, 3, id] : [steamId, team, id],
    )
  }
  return { success: true, [music ? 'music_id' : 'pin_id']: id > 0 ? id : null, teams }
}

async function resetEquipment(db: Db, steamId: string, team: Team | null) {
  const where = `WHERE steamid = ? AND weapon_team ${team === null ? 'IN (2, 3)' : '= ?'}`
  const params = team === null ? [steamId] : [steamId, team]
  const clearAgents = team === null ? 'agent_t = NULL, agent_ct = NULL'
    : team === 2 ? 'agent_t = NULL' : 'agent_ct = NULL'
  return db.transaction(async tx => {
    const { affectedRows } = await tx.run(`DELETE FROM wp_player_skins ${where}`, params)
    await tx.run(`UPDATE wp_player_knife SET knife = ? ${where}`, [defaultKnife, ...params])
    await tx.run(`DELETE FROM wp_player_gloves ${where}`, params)
    await tx.run(`DELETE FROM wp_player_music ${where}`, params)
    await tx.run(`DELETE FROM wp_player_pins ${where}`, params)
    await tx.run(`UPDATE wp_player_agents SET ${clearAgents} WHERE steamid = ?`, [steamId])
    return { success: true, deleted: affectedRows, loadouts_untouched: true }
  })
}

async function readKnife(db: Db, steamId: string, team: Team) {
  const [row] = await db.rows<{ knife: string }>(
    'SELECT knife FROM wp_player_knife WHERE steamid = ? AND weapon_team = ?', [steamId, team],
  )
  return row?.knife
}

export function registerEquipment(app: App) {
  app.post('/api/skins.php', async c => {
    const { db, steamId } = c.var
    const form = await fields(c)
    if (form.action === 'reset_both') return c.json(await resetEquipment(db, steamId, null))
    const team = teamId(form.team)
    switch (form.action) {
      case 'getall':
        return c.json(await db.rows(selectSkins, [steamId, team]))
      case 'bootstrap':
      case 'bootstrap_both':
        return c.json(await bootstrap(db, steamId, form.action === 'bootstrap' ? team : null))
      case 'save':
        await writeSkin(db, steamId, team, form)
        return c.json({ success: true })
      case 'agent_get': {
        const [agents] = await db.rows<Agents>(
          'SELECT agent_t, agent_ct FROM wp_player_agents WHERE steamid = ?', [steamId],
        )
        return c.json(agents ?? { agent_t: null, agent_ct: null })
      }
      case 'agent_save': {
        const target = Number(form.agent_team)
        if (target !== 2 && target !== 3) badRequest(`Invalid agent team ${form.agent_team ?? 0}`)
        const column = target === 2 ? 'agent_t' : 'agent_ct'
        await db.run(
          `INSERT INTO wp_player_agents (steamid, ${column}) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE ${column} = VALUES(${column})`, [steamId, form.agent_model ?? '0'],
        )
        return c.json({ success: true })
      }
      case 'gloves_addon_data':
        return c.json(await readGloves(db, steamId))
      case 'gloves_save':
        await writeGloves(db, steamId, team, form)
        return c.json({ success: true })
      case 'reset': {
        const defindex = integer(form.weapon_defindex)
        if (defindex <= 0) badRequest('Invalid weapon_defindex')
        const { affectedRows } = await db.run(
          'DELETE FROM wp_player_skins WHERE steamid = ? AND weapon_team = ? AND weapon_defindex = ?',
          [steamId, team, defindex],
        )
        return c.json({ success: true, deleted: affectedRows, weapon_defindex: defindex })
      }
      case 'reset_team':
        return c.json(await resetEquipment(db, steamId, team))
      case 'music_save':
      case 'pin_save':
        return c.json(await saveAddon(db, steamId, team, form))
      default:
        return badRequest('Invalid action')
    }
  })

  app.post('/api/knife.php', async c => {
    const { db, steamId } = c.var
    const form = await fields(c)
    const team = teamId(form.team)
    if (form.action === 'get') return c.json({ knife: await readKnife(db, steamId, team) || defaultKnife })
    if (form.action !== 'set') return c.json({ error: 'Invalid action' })
    const name = form.knife ?? ''
    const knife = name.startsWith('weapon_') ? name : `weapon_${name}`
    const stored = await db.transaction(async tx => {
      await tx.run(
        `INSERT INTO wp_player_knife (steamid, weapon_team, knife) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE knife = VALUES(knife)`, [steamId, team, knife],
      )
      return readKnife(tx, steamId, team)
    })
    return c.json({ success: true, knife: stored || knife })
  })
}
