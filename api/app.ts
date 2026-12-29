import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { bodyLimit } from 'hono/body-limit'
import type { App, Runtime } from './core.js'
import { currentUser } from './session.js'
import { registerSteam } from './steam.js'
import { registerQr } from './qr.js'
import { registerEquipment } from './equipment.js'
import { registerPresets } from './presets.js'

const app: App = new Hono()
const protectedPaths = ['/api/skins.php', '/api/knife.php', '/api/loadouts.php']

app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status)
  const frames = error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 6)
  console.error('Request failed', c.req.path, 'code' in error ? error.code : error.name, frames)
  return c.json({ error: 'Service temporarily unavailable' }, 503)
})

app.use('*', async (c, next) => {
  const { path } = c.req
  const { config, database, assets } = c.env
  const isQr = path === '/' && c.req.query('qr') !== undefined
  if (!isQr && path !== '/qr-login' && !path.startsWith('/images_qr/') && !path.startsWith('/api/') && path !== '/api') {
    if (path.startsWith('/img/') && config.ASSET_BASE_URL) return c.redirect(config.ASSET_BASE_URL + path)
    const res = await assets(c.req.raw)
    if (res.ok && !res.headers.has('set-cookie')) {
      const headers = new Headers(res.headers)
      if (path.startsWith('/assets/')) headers.set('Cache-Control', 'public, max-age=31536000, immutable')
      else if (path.endsWith('.json') || path === '/sw.js' || headers.get('content-type')?.includes('text/html')) headers.set('Cache-Control', 'no-cache')
      else if (path.startsWith('/img/')) headers.set('Cache-Control', 'public, max-age=86400')
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
    }
    return res
  }

  c.header('Cache-Control', 'private, no-store')
  const origin = c.req.header('Origin')
  if (c.req.method === 'POST' && origin && origin !== config.DOMAIN_NAME) return c.json({ error: 'Invalid origin' }, 403)
  c.set('config', config)
  if (protectedPaths.includes(path)) {
    const id = await currentUser(c)
    if (!id) return c.json({ error: 'Not logged in' }, 401)
    if (!await c.env.allowed(id)) return c.json({ error: 'Rate limit exceeded' }, 429)
    c.set('steamId', id)
  }
  const db = database()
  c.set('db', db)
  c.set('defer', fn => {
    const background = database()
    c.env.waitUntil(fn(background).finally(() => background.close()).catch(error => {
      console.error('Profile refresh failed', error.code ?? error.name)
    }))
  })
  try {
    await next()
  } finally {
    await db.close()
  }
})
app.use('/api/*', bodyLimit({ maxSize: 64 * 1024 }))
app.get('/api', c => c.json({ status: 'OK' }))
app.get('/api/', c => c.json({ status: 'OK' }))
app.get('/api/ready', async c => {
  await c.var.db.rows('SELECT weapon_defindex FROM wp_player_skins LIMIT 0')
  return c.json({ status: 'OK' })
})
app.get('/api/site-config.php', c => c.json({
  beta_3d: c.var.config.BETA_3D,
  cache_version: c.var.config.RELEASE,
}))
registerSteam(app)
registerQr(app)
registerEquipment(app)
registerPresets(app)
app.notFound(c => c.json({ error: 'Not found' }, 404))

export function localLimit(limit: number, windowSeconds: number): Runtime['allowed'] {
  const hits = new Map<string, number>()
  let reset = 0
  return async key => {
    if (limit <= 0) return true
    const now = Date.now()
    if (now >= reset) {
      hits.clear()
      reset = now + windowSeconds * 1000
    }
    const count = (hits.get(key) ?? 0) + 1
    hits.set(key, count)
    return count <= limit
  }
}

export default app
