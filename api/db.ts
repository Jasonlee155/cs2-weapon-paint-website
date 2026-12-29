import type { Connection, Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'

// One lazy connection per request. Node releases it to its pool; Workers
// closes it at the end of this request, leaving pooling to Hyperdrive.
export class Db {
  private pending?: Promise<Connection>
  constructor(private readonly source: Pool | (() => Promise<Connection>)) {}

  private connection() {
    return this.pending ??= typeof this.source === 'function' ? this.source() : this.source.getConnection()
  }

  async rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const conn = await this.connection()
    const [rows] = await conn.execute<RowDataPacket[]>(sql, params as Parameters<Connection['execute']>[1])
    return rows as T[]
  }

  async run(sql: string, params: unknown[] = []) {
    const conn = await this.connection()
    const [result] = await conn.execute<ResultSetHeader>(sql, params as Parameters<Connection['execute']>[1])
    return result
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const conn = await this.connection()
    await conn.beginTransaction()
    try {
      const result = await fn(this)
      await conn.commit()
      return result
    } catch (error) {
      await conn.rollback()
      throw error
    }
  }

  async close() {
    const connection = await this.pending?.catch(() => undefined)
    if (!connection) return
    if (typeof this.source === 'function') await connection.end()
    else this.source.releaseConnection(connection as PoolConnection)
  }
}

export const options = {
  supportBigNumbers: true,
  bigNumberStrings: true,
  dateStrings: true,
  jsonStrings: true,
  charset: 'utf8mb4',
  connectTimeout: 5000,
}
