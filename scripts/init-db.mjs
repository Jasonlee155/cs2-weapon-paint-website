import { readFile } from 'node:fs/promises'
import { createConnection } from 'mysql2/promise'
import { mysqlTransport } from '../api/mysql-options.js'

// Explicit opt-in for a new installation. Never migrate the plugin schema on startup.
const { DB_HOST, DB_PORT, DB_USER, DB_PASS, DB_NAME } = process.env
if (!DB_HOST || !DB_USER || !DB_NAME) throw new Error('Set DB_HOST, DB_USER and DB_NAME')
const sql = await readFile(new URL('../api/schema.sql', import.meta.url), 'utf8')
const db = await createConnection({
  host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASS,
  database: DB_NAME, multipleStatements: true, ...mysqlTransport(process.env),
})
try {
  await db.query(sql)
  console.log('Missing Weapon Paints tables created. Existing tables were not altered.')
} finally {
  await db.end()
}
