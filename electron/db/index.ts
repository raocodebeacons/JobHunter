import mysql from 'mysql2/promise'
import { SCHEMA_STATEMENTS, MIGRATION_STATEMENTS } from './schema.js'

const ER_DUP_FIELDNAME = 1060

let _pool: mysql.Pool | null = null

export async function initDb(): Promise<void> {
  const pool = mysql.createPool({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3307),
    user: process.env.DB_USER ?? 'job_hunter',
    password: process.env.DB_PASSWORD ?? 'job_hunter',
    database: process.env.DB_NAME ?? 'job_hunter',
    waitForConnections: true,
    connectionLimit: 5,
  })

  for (const statement of SCHEMA_STATEMENTS) {
    await pool.query(statement)
  }

  for (const statement of MIGRATION_STATEMENTS) {
    try {
      await pool.query(statement)
    } catch (err) {
      if ((err as { errno?: number }).errno !== ER_DUP_FIELDNAME) throw err
    }
  }

  _pool = pool
}

export function getPool(): mysql.Pool {
  if (!_pool) throw new Error('DB not initialized — call initDb() first')
  return _pool
}
