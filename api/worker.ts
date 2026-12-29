import { createConnection } from 'mysql2/promise'
import app, { localLimit } from './app.js'
import { settings } from './core.js'
import { Db, options } from './db.js'
import { mysqlTransport } from './mysql-options.js'

type Bindings = Parameters<typeof settings>[0] & {
  DB_SERVER_PUBLIC_KEY?: string
  ASSETS: { fetch(request: Request): Promise<Response> }
  HYPERDRIVE: { host: string; port: number; user: string; password: string; database: string }
  LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> }
}
const isolateLimit = localLimit(120, 60)

export default {
  fetch(request: Request, env: Bindings, ctx: { waitUntil(task: Promise<void>): void }) {
    return app.fetch(request, {
      config: settings(env),
      database: () => new Db(async () => {
        const { host, port, user, password, database } = env.HYPERDRIVE
        return createConnection({ ...options, ...mysqlTransport(env), host, port, user, password, database, disableEval: true })
      }),
      waitUntil: task => ctx.waitUntil(task),
      allowed: async key => env.LIMITER ? (await env.LIMITER.limit({ key })).success : isolateLimit(key),
      assets: req => env.ASSETS.fetch(req),
    })
  },
}
