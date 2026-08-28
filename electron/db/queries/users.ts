import bcrypt from 'bcryptjs'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import { getPool } from '../index.js'

export interface UserRow {
  id: number
  full_name: string
  email: string
  access_expires_at: Date | null
}

interface UserWithHash extends UserRow {
  password_hash: string
}

export async function findUserByEmail(email: string): Promise<UserWithHash | null> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id, full_name, email, password_hash, access_expires_at FROM users WHERE email = ?',
    [email]
  )
  return (rows[0] as UserWithHash) ?? null
}

export async function findUserById(id: number): Promise<UserRow | null> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id, full_name, email, access_expires_at FROM users WHERE id = ?',
    [id]
  )
  return (rows[0] as UserRow) ?? null
}

/** Live TTL check used by the auto-apply scheduler — re-reads from the DB (rather than
 *  relying on any cached session value) so a background cycle notices an admin-set
 *  expiration even if it was set after the current app session started. */
export async function getAccessExpiresAt(userId: number): Promise<Date | null> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT access_expires_at FROM users WHERE id = ?',
    [userId]
  )
  const row = rows[0] as { access_expires_at: Date | null } | undefined
  return row?.access_expires_at ?? null
}

/** Per-user daily apply cap, set explicitly for every user via
 *  `npm run db:seed -- --daily-limit`. No fallback — a NULL here means the user
 *  was never given a limit and must be fixed with the seed script, not silently
 *  papered over at read time. */
export async function getDailyApplyLimit(userId: number): Promise<number> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT daily_apply_limit FROM users WHERE id = ?',
    [userId]
  )
  const row = rows[0] as { daily_apply_limit: number | null } | undefined
  if (row?.daily_apply_limit == null) {
    throw new Error(
      `User ${userId} has no daily_apply_limit set. Run: npm run db:seed -- --email <email> --daily-limit <N>`
    )
  }
  return row.daily_apply_limit
}

export async function createUser(
  fullName: string,
  email: string,
  password: string,
  dailyApplyLimit: number
): Promise<number> {
  const pool = getPool()
  const passwordHash = await bcrypt.hash(password, 10)
  const [result] = await pool.query<ResultSetHeader>(
    'INSERT INTO users (full_name, email, password_hash, daily_apply_limit) VALUES (?,?,?,?)',
    [fullName, email, passwordHash, dailyApplyLimit]
  )
  return result.insertId
}
