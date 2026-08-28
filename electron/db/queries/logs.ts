import type { RowDataPacket } from 'mysql2'
import { getPool } from '../index.js'

export interface ScanLog {
  id?: number
  platform?: string
  level: 'info' | 'warn' | 'error'
  message: string
  phase?: 'fetch' | 'apply'
  created_at?: string
}

export async function insertLog(userId: number, log: ScanLog): Promise<void> {
  try {
    const pool = getPool()
    await pool.query('INSERT INTO scan_logs (user_id, platform, level, message, phase) VALUES (?,?,?,?,?)', [
      userId, log.platform ?? null, log.level, log.message, log.phase ?? null,
    ])
  } catch { /* best-effort */ }
}

export async function getRecentLogs(userId: number, limit = 100): Promise<ScanLog[]> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM scan_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, limit]
  )
  return (rows as ScanLog[]).reverse()
}
