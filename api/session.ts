import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import type { Context } from './core.js'

// Keep plugin tables untouched. The cookie contains only a SteamID and
// absolute expiry; all instances use the same independent signing secret.
const name = 'wp_session'

export async function signIn(c: Context, steamId: string) {
  const { DOMAIN_NAME, SESSION_SECRET, SESSION_LIFETIME } = c.var.config
  const expires = Math.floor(Date.now() / 1000) + SESSION_LIFETIME
  await setSignedCookie(c, name, `${steamId}:${expires}`, SESSION_SECRET, {
    httpOnly: true, secure: DOMAIN_NAME.startsWith('https:'), sameSite: 'Lax',
    path: '/', maxAge: SESSION_LIFETIME,
  })
}

export async function currentUser(c: Context): Promise<string | null> {
  const value = await getSignedCookie(c, c.var.config.SESSION_SECRET, name)
  if (!value) return null
  const [steamId, expires] = value.split(':')
  return /^\d{17,20}$/.test(steamId) && Number(expires) > Date.now() / 1000 ? steamId : null
}

export function signOut(c: Context) {
  deleteCookie(c, name, { path: '/' })
}
