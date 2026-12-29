import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { currentUser, signIn, signOut } from './session.js'
import type { App, Context, Db } from './core.js'

const OPENID_ENDPOINT = 'https://steamcommunity.com/openid/login'
const OPENID_NAMESPACE = 'http://specs.openid.net/auth/2.0'
const NONCE_MAX_AGE = 10 * 60 * 1000
const NONCE_FUTURE_SKEW = 60 * 1000
const stateCookie = 'wp_openid_state'

type SteamPlayer = {
  steamid?: unknown
  personaname?: unknown
  profileurl?: unknown
  avatar?: unknown
  avatarmedium?: unknown
  avatarfull?: unknown
  realname?: unknown
  loccountrycode?: unknown
  locstatecode?: unknown
  loccityid?: unknown
  personastate?: unknown
  communityvisibilitystate?: unknown
  profilestate?: unknown
  timecreated?: unknown
  lastlogoff?: unknown
  primaryclanid?: unknown
  gameextrainfo?: unknown
  gameid?: unknown
}

type SteamResponse = { response?: { players?: unknown } }
type CachedProfile = {
  steamid: string
  personaname: string | null
  profileurl: string | null
  avatar: string | null
  realname: string | null
  loccountrycode: string | null
  updated_at?: string | null
  avatarmedium?: string | null
  avatarfull?: string | null
}

function callbackUrl(c: Context, state: string) {
  return `${c.var.config.DOMAIN_NAME}/api/steamauth/steamlogin.php?state=${state}`
}

function steamId(value: string | undefined): string | null {
  if (!value || !/^\d{17,20}$/.test(value)) return null
  const normalized = value.replace(/^0+/, '') || '0'
  if (normalized.length > 20 || (normalized.length === 20 && normalized > '18446744073709551615')) return null
  return value
}

function profileValue(value: unknown, maxLength: number): string | null {
  return typeof value === 'string' && value.length <= maxLength ? value : null
}

function nullableInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  return null
}

function asPlayer(value: unknown): SteamPlayer | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as SteamPlayer : null
}

function publicProfile(row: Partial<CachedProfile>, id: string) {
  return {
    steamid: row.steamid || id,
    personaname: row.personaname || `Steam ${id.slice(-5)}`,
    avatar: row.avatarfull || row.avatarmedium || row.avatar || '/images/Steam_icon_logo.svg',
    profileurl: row.profileurl ?? null,
    loccountrycode: row.loccountrycode ?? null,
    realname: row.realname ?? null,
  }
}

function clientIp(c: Context): string | null {
  const raw = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? c.req.header('X-Real-IP')
  const value = raw?.split(',', 1)[0]?.trim()
  // This deliberately only records an address-shaped value. The header is
  // metadata, not an authentication input, and is not trusted elsewhere.
  return value && /^[0-9a-f:.]+$/i.test(value) && value.length <= 45 ? value : null
}

async function fetchPlayer(apiKey: string, id: string): Promise<SteamPlayer | null> {
  if (!apiKey) return null
  const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(apiKey)}&steamids=${encodeURIComponent(id)}`
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) })
    if (!response.ok) return null
    const body = await response.json() as SteamResponse
    const players = body.response?.players
    if (!Array.isArray(players) || players.length === 0) return null
    const player = asPlayer(players[0])
    return player && player.steamid === id ? player : null
  } catch {
    return null
  }
}

async function syncProfile(
  db: Db,
  apiKey: string,
  id: string,
  bumpLogin: boolean,
  ip: string | null,
  userAgent: string | null,
) {
  // A failed Steam request must never erase the last known profile.
  const player = await fetchPlayer(apiKey, id)
  if (!player) {
    if (bumpLogin) {
      await db.run(`INSERT INTO wp_users_data (steamid, first_login_at, last_login_at, login_count, last_ip,
        last_user_agent, created_at, updated_at) VALUES (?, NOW(), NOW(), 1, ?, ?, NOW(), NOW())
        ON DUPLICATE KEY UPDATE last_login_at = NOW(), login_count = login_count + 1,
        last_ip = VALUES(last_ip), last_user_agent = VALUES(last_user_agent)`, [id, ip, userAgent])
    }
    return
  }

  const fields: Record<string, unknown> = {
    personaname: profileValue(player.personaname, 128),
    profileurl: profileValue(player.profileurl, 255),
    avatar: profileValue(player.avatar, 255),
    avatarmedium: profileValue(player.avatarmedium, 255),
    avatarfull: profileValue(player.avatarfull, 255),
    realname: profileValue(player.realname, 128),
    loccountrycode: profileValue(player.loccountrycode, 8),
    locstatecode: profileValue(player.locstatecode, 16),
    loccityid: nullableInt(player.loccityid),
    persona_state: nullableInt(player.personastate),
    communityvisibilitystate: nullableInt(player.communityvisibilitystate),
    profilestate: nullableInt(player.profilestate),
    timecreated: nullableInt(player.timecreated),
    lastlogoff: nullableInt(player.lastlogoff),
    primaryclanid: profileValue(player.primaryclanid, 32),
    gameextrainfo: profileValue(player.gameextrainfo, 128),
    gameid: profileValue(player.gameid, 32),
  }
  const columns = Object.keys(fields)
  const placeholders = columns.map(() => '?').join(', ')
  const values = columns.map(column => fields[column])
  const updates = columns.map(column => `\`${column}\` = VALUES(\`${column}\`)`)
  updates.push('`updated_at` = NOW()')
  if (bumpLogin) {
    updates.push('`last_login_at` = NOW()', '`login_count` = `login_count` + 1', '`last_ip` = VALUES(`last_ip`)', '`last_user_agent` = VALUES(`last_user_agent`)')
  }
  const loginColumns = bumpLogin ? ', first_login_at, last_login_at, login_count, last_ip, last_user_agent' : ''
  const loginValues = bumpLogin ? ', NOW(), NOW(), 1, ?, ?' : ''
  await db.run(`INSERT INTO wp_users_data (steamid, ${columns.map(column => `\`${column}\``).join(', ')}, created_at, updated_at${loginColumns})
    VALUES (?, ${placeholders}, NOW(), NOW()${loginValues})
    ON DUPLICATE KEY UPDATE ${updates.join(', ')}`, [id, ...values, ...(bumpLogin ? [ip, userAgent] : [])])
}

function nonceIsFresh(nonce: string | undefined): boolean {
  if (!nonce || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z[!-~]{0,235}$/.test(nonce)) return false
  const timestamp = Date.parse(nonce.slice(0, 20))
  const now = Date.now()
  return timestamp <= now + NONCE_FUTURE_SKEW && now - timestamp <= NONCE_MAX_AGE
}

function signedFields(params: URLSearchParams): Set<string> {
  return new Set((params.get('openid.signed') ?? '').split(',').map(value => value.trim()).filter(Boolean))
}

function strictOpenIdResponse(params: URLSearchParams, expectedReturn: string): string | null {
  const signed = signedFields(params)
  const required = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle']
  if (params.get('openid.mode') !== 'id_res' || required.some(field => !signed.has(field))) return null
  if (params.get('openid.ns') !== OPENID_NAMESPACE || params.get('openid.op_endpoint') !== OPENID_ENDPOINT) return null
  if (params.get('openid.return_to') !== expectedReturn || !nonceIsFresh(params.get('openid.response_nonce') ?? undefined)) return null
  const claimed = params.get('openid.claimed_id')
  if (!claimed || params.get('openid.identity') !== claimed) return null
  const match = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17,20})$/.exec(claimed)
  return match ? steamId(match[1]) : null
}

async function verifyOpenId(params: URLSearchParams): Promise<boolean> {
  const verification = new URLSearchParams()
  for (const [key, value] of params) if (key.startsWith('openid.')) verification.append(key, value)
  verification.set('openid.mode', 'check_authentication')
  try {
    const response = await fetch(OPENID_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: verification,
      signal: AbortSignal.timeout(6000),
    })
    if (!response.ok) return false
    const text = await response.text()
    return /^is_valid:\s*true\s*$/m.test(text)
  } catch {
    return false
  }
}

export async function finishLogin(c: Context, id: string): Promise<Response> {
  const validId = steamId(id)
  if (!validId) return c.text('Invalid SteamID', 400)
  await signIn(c, validId)
  const apiKey = c.var.config.STEAM_API_KEY
  const ip = clientIp(c)
  const userAgent = c.req.header('User-Agent')?.slice(0, 512) ?? null
  c.var.defer(db => syncProfile(db, apiKey, validId, true, ip, userAgent))
  return c.redirect(`${c.var.config.DOMAIN_NAME}/`)
}

async function beginLogin(c: Context) {
  const existing = await currentUser(c)
  if (existing) return c.redirect(`${c.var.config.DOMAIN_NAME}/?steamid=${encodeURIComponent(existing)}`)
  const state = crypto.randomUUID()
  await setSignedCookie(c, stateCookie, state, c.var.config.SESSION_SECRET, {
    httpOnly: true, secure: c.var.config.DOMAIN_NAME.startsWith('https:'), path: '/', sameSite: 'Lax', maxAge: 600,
  })
  const params = new URLSearchParams({
    'openid.ns': OPENID_NAMESPACE,
    'openid.mode': 'checkid_setup',
    'openid.return_to': callbackUrl(c, state),
    'openid.realm': `${c.var.config.DOMAIN_NAME}/`,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  })
  return c.redirect(`${OPENID_ENDPOINT}?${params}`)
}

async function steamCallback(c: Context) {
  const params = new URL(c.req.url).searchParams
  if (!params.has('openid.mode')) return beginLogin(c)
  const state = await getSignedCookie(c, c.var.config.SESSION_SECRET, stateCookie)
  if (!state || params.get('state') !== state) return c.text('Steam login expired', 400)
  deleteCookie(c, stateCookie, { path: '/' })
  if (params.get('openid.mode') === 'cancel') return c.redirect(`${c.var.config.DOMAIN_NAME}/?login=cancelled`)
  const id = strictOpenIdResponse(params, callbackUrl(c, state))
  if (!id || !(await verifyOpenId(params))) return c.text('Steam OpenID verification failed', 400)
  return finishLogin(c, id)
}

async function profile(c: Context) {
  const id = await currentUser(c)
  if (!id) return c.json({ error: 'Not logged in' })
  const [row] = await c.var.db.rows<CachedProfile & { stale: number }>(`SELECT steamid, personaname, profileurl, avatar, avatarmedium,
    avatarfull, realname, loccountrycode, updated_at < NOW() - INTERVAL 1 HOUR AS stale
    FROM wp_users_data WHERE steamid = ? LIMIT 1`, [id]).catch(() => [])
  if (row?.stale && c.var.config.STEAM_API_KEY) {
    c.var.defer(db => syncProfile(db, c.var.config.STEAM_API_KEY, id, false, null, null))
  }
  return c.json(publicProfile(row ?? {}, id))
}

export function registerSteam(app: App) {
  app.get('/api/login-steam.php', beginLogin)
  app.get('/api/steamauth/login.php', beginLogin)
  app.get('/api/steamauth/steamlogin.php', steamCallback)
  app.get('/api/steamauth/logout.php', c => {
    signOut(c)
    return c.redirect(`${c.var.config.DOMAIN_NAME}/`)
  })
  app.get('/api/logout.php', c => {
    signOut(c)
    return c.redirect(`${c.var.config.DOMAIN_NAME}/`)
  })
  app.get('/api/getUserProfile.php', profile)
}
