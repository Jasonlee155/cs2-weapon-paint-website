import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { encode } from 'fast-png'
import qrcode from 'qrcode-generator'
import type { App, Context } from './core.js'
import { finishLogin } from './steam.js'

function tokenFor(c: Context, session: string) {
  return createHmac('sha256', c.var.config.SESSION_SECRET).update(`wp:qr:${session}`).digest('base64url')
}

function renderPng(url: string) {
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const count = qr.getModuleCount()
  const scale = 6
  const size = (count + 8) * scale
  const pixels = new Uint8Array(size * size).fill(255)
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (!qr.isDark(row, col)) continue
      let start = ((row + 4) * size + col + 4) * scale
      for (let y = 0; y < scale; y++, start += size) pixels.fill(0, start, start + scale)
    }
  }
  return encode({ width: size, height: size, channels: 1, data: pixels })
}

function authorized(c: Context) {
  const expected = Buffer.from(c.var.config.GAME_SERVER_API_KEY)
  const supplied = Buffer.from(c.req.header('Authorization')?.match(/^Bearer (.+)$/i)?.[1] ?? '')
  return expected.length > 0 && supplied.length === expected.length && timingSafeEqual(expected, supplied)
}

async function issue(c: Context) {
  if (!authorized(c)) return c.json({ error: 'Invalid game server credentials' }, 401)
  const body = await c.req.json<{ steam_id?: string }>().catch((): { steam_id?: string } => ({}))
  const id = body.steam_id ?? ''
  if (!/^\d{17,18}$/.test(id) || BigInt(id) === 0n) return c.json({ error: 'Invalid SteamID' }, 400)
  const { config, db } = c.var
  const session = `sess_${randomBytes(24).toString('hex')}`
  const token = tokenFor(c, session)
  const digest = createHash('sha256').update(token).digest('hex')
  try {
    await db.transaction(async tx => {
      await tx.run('DELETE FROM qr_login_sessions WHERE expires_at <= NOW() OR (steam_id = ? AND consumed_at IS NULL)', [id])
      await tx.run(`INSERT INTO qr_login_sessions (session_id, token_hash, steam_id, expires_at)
        VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`, [session, digest, id, config.QR_LOGIN_TTL])
    })
  } catch (error) {
    console.error('QR issuance failed', error instanceof Error ? error.name : 'MySQL')
    return c.json({ error: 'Unable to create QR login' }, 503)
  }
  return c.json({
    success: true,
    session_id: session,
    qr_url: `${config.DOMAIN_NAME}/api/v1/auth/qr/${session}.png`,
    login_url: `${config.DOMAIN_NAME}/api/v1/auth/qr/login?token=${token}`,
    expires_in: config.QR_LOGIN_TTL,
  })
}

async function image(c: Context) {
  const file = c.req.param('file') ?? ''
  const session = file.match(/^(sess_[A-Za-z0-9_-]+)\.png$/)?.[1] ?? ''
  if (!session) return c.body(null, 400)
  const token = tokenFor(c, session)
  const [row] = await c.var.db.rows(`SELECT 1 FROM qr_login_sessions
    WHERE session_id = ? AND token_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
    [session, createHash('sha256').update(token).digest('hex')])
  if (!row) return c.body(null, 404)
  const data = renderPng(`${c.var.config.DOMAIN_NAME}/api/v1/auth/qr/login?token=${token}`)
  return c.body(data as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'private, no-store',
  })
}

async function consume(c: Context) {
  c.header('Referrer-Policy', 'no-referrer')
  const token = c.req.query('token') ?? ''
  const retry = '请在游戏内输入 !cskin 获取新二维码。'
  if (!/^[\w-]{43}$/.test(token)) return c.text(`二维码链接无效。${retry}`, 400)
  const hash = createHash('sha256').update(token).digest('hex')
  const id = await c.var.db.transaction(async tx => {
    const result = await tx.run(`UPDATE qr_login_sessions SET consumed_at = NOW()
      WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`, [hash])
    if (result.affectedRows !== 1) return null
    const [row] = await tx.rows<{ steam_id: string }>('SELECT steam_id FROM qr_login_sessions WHERE token_hash = ?', [hash])
    return row.steam_id
  })
  if (!id) return c.text(`二维码已过期或已使用。${retry}`, 401)
  return finishLogin(c, id)
}

export function registerQr(app: App) {
  app.post('/api/v1/auth/qr/issue', issue)
  app.get('/api/v1/auth/qr/login', consume)
  app.get('/api/v1/auth/qr/:file', image)
}
