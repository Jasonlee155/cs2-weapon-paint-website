import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { encode } from 'fast-png'
import qrcode from 'qrcode-generator'
import type { App, Context } from './core.js'
import { finishLogin } from './steam.js'

// Derive the same opaque token on every instance without persisting the PNG
// or the token itself. Only its digest goes into the existing plugin table.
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

async function issue(c: Context) {
  const { config, db } = c.var
  const expected = Buffer.from(config.GAME_SERVER_API_KEY)
  const supplied = Buffer.from(c.req.header('Authorization')?.match(/^Bearer (.+)$/i)?.[1] ?? '')
  const failure = { success: false, qr_url: null }
  if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) return c.json(failure, 401)
  const id = c.req.query('qr') ?? ''
  if (!/^\d{17,18}$/.test(id) || BigInt(id) === 0n) return c.json(failure, 400)
  const session = `sess_${randomBytes(24).toString('hex')}`
  const digest = createHash('sha256').update(tokenFor(c, session)).digest('hex')
  try {
    await db.transaction(async tx => {
      await tx.run('DELETE FROM qr_login_sessions WHERE expires_at <= NOW() OR (steam_id = ? AND consumed_at IS NULL)', [id])
      await tx.run(`INSERT INTO qr_login_sessions (session_id, token_hash, steam_id, expires_at)
        VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`, [session, digest, id, config.QR_LOGIN_TTL])
    })
  } catch (error) {
    console.error('QR issuance failed', error instanceof Error ? error.name : 'MySQL')
    return c.json(failure, 503)
  }
  return c.json({ success: true, qr_url: `${config.DOMAIN_NAME}/images_qr/${session}.png` })
}

async function image(c: Context) {
  const file = c.req.param('file')
  const session = file ? file.match(/^(sess_[\w-]+)\.png$/)?.[1] ?? '' : c.req.query('session_id') ?? ''
  if (!/^sess_[A-Za-z0-9_-]+$/.test(session)) return c.body(null, 400)
  const token = tokenFor(c, session)
  const [row] = await c.var.db.rows(`SELECT 1 FROM qr_login_sessions
    WHERE session_id = ? AND token_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
    [session, createHash('sha256').update(token).digest('hex')])
  if (!row) return c.body(null, 404)
  const data = renderPng(`${c.var.config.DOMAIN_NAME}/qr-login?token=${token}`)
  return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'image/png' })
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
  app.get('/', issue)
  app.get('/api/qr.php', issue)
  app.get('/images_qr/:file', image)
  app.get('/api/qr-image.php', image)
  app.get('/qr-login', consume)
  app.get('/api/qr-login.php', consume)
}
