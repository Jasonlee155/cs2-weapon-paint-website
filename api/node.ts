import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createPool } from 'mysql2/promise'
import app, { localLimit } from './app.js'
import { settings, type Runtime } from './core.js'
import { Db, options } from './db.js'
import { mysqlTransport } from './mysql-options.js'

const env = process.env
const config = settings(env)
if (!env.DB_HOST || !env.DB_USER || !env.DB_NAME) throw new Error('Set DB_HOST, DB_USER and DB_NAME')
const pool = createPool({
  ...options, ...mysqlTransport(env), host: env.DB_HOST, port: Number(env.DB_PORT ?? 3306), user: env.DB_USER,
  database: env.DB_NAME, password: env.DB_PASS, connectionLimit: 10, queueLimit: 100,
})
const files = new Hono()
files.use('*', serveStatic({ root: './dist' }))
files.get('*', async (c, next) => {
  if (c.req.path.includes('.') || !c.req.header('Accept')?.includes('text/html')) return c.notFound()
  return serveStatic({ path: './dist/index.html' })(c, next)
})
const runtime: Runtime = {
  config,
  database: () => new Db(pool),
  waitUntil: task => { void task },
  allowed: localLimit(Number(env.API_RATE_LIMIT ?? 120), Number(env.API_RATE_WINDOW ?? 60)),
  assets: async request => files.fetch(request),
}
const server = serve({
  fetch: request => app.fetch(request, runtime),
  port: Number(env.PORT || 8080),
  hostname: env.HOST || '127.0.0.1',
}, info => console.log(`Weapon Paints listening on ${info.address}:${info.port}`))

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => { void pool.end() }))
}
