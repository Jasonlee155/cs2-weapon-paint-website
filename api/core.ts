import type { Hono, Context as HonoContext } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Db } from './db.js'
export type { Db } from './db.js'

export interface Settings {
  DOMAIN_NAME: string
  GAME_SERVER_API_KEY: string
  STEAM_API_KEY: string
  SESSION_SECRET: string
  SESSION_LIFETIME: number
  QR_LOGIN_TTL: number
  BETA_3D: boolean
  ASSET_BASE_URL: string
  RELEASE: string
}

type Env = Partial<Record<keyof Settings, string>>
export function settings(env: Env): Settings {
  const origin = new URL(env.DOMAIN_NAME || 'http://localhost:5173')
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) {
    throw new Error('DOMAIN_NAME must use HTTPS outside localhost')
  }
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('Set SESSION_SECRET to at least 32 random characters')
  const base = env.ASSET_BASE_URL?.replace(/\/+$/, '') || ''
  if (base && new URL(base).protocol !== 'https:') throw new Error('ASSET_BASE_URL must use HTTPS')
  return {
    DOMAIN_NAME: origin.origin,
    GAME_SERVER_API_KEY: env.GAME_SERVER_API_KEY || '',
    STEAM_API_KEY: env.STEAM_API_KEY || '',
    SESSION_SECRET: env.SESSION_SECRET,
    SESSION_LIFETIME: Math.max(60, Number(env.SESSION_LIFETIME) || 2592000),
    QR_LOGIN_TTL: Math.max(60, Number(env.QR_LOGIN_TTL) || 300),
    BETA_3D: /^(true|1|yes|on)$/i.test(env.BETA_3D || ''),
    ASSET_BASE_URL: base,
    RELEASE: env.RELEASE || 'v2',
  }
}

export type Runtime = {
  config: Settings
  database: () => Db
  waitUntil: (task: Promise<void>) => void
  allowed: (key: string) => Promise<boolean>
  assets: (request: Request) => Promise<Response>
}
type AppEnv = {
  Bindings: Runtime
  Variables: {
    db: Db
    steamId: string
    config: Settings
    defer: (fn: (db: Db) => Promise<void>) => void
  }
}
export type App = Hono<AppEnv>
export type Context = HonoContext<AppEnv>
export type Fields = Record<string, string>

export function badRequest(message: string): never {
  throw new HTTPException(400, { message })
}

export async function fields(c: Context): Promise<Fields> {
  if (c.req.header('content-type')?.includes('application/json')) {
    const body = await c.req.json().catch(() => badRequest('Invalid JSON'))
    if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('Expected an object')
    return Object.fromEntries(Object.entries(body).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))
  }
  return Object.fromEntries(new URLSearchParams(await c.req.text()))
}
