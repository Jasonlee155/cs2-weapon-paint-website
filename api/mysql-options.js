// @ts-check
/** @param {{ DB_SSL?: string, DB_SSL_CA?: string, DB_SERVER_PUBLIC_KEY?: string }} env */
export function mysqlTransport(env) {
  if (env.DB_SSL === 'true' || env.DB_SSL_CA) {
    return { ssl: { ca: env.DB_SSL_CA?.replaceAll('\\n', '\n'), rejectUnauthorized: true, verifyIdentity: true } }
  }
  if (env.DB_SERVER_PUBLIC_KEY) return { serverPublicKey: env.DB_SERVER_PUBLIC_KEY.replaceAll('\\n', '\n') }
  return {}
}
