// Creates or updates a login user directly in the job_hunter MySQL database, and
// optionally sets/extends their access TTL and/or daily apply cap (admin-only
// controls — the user is never deleted, just blocked/limited; see electron/lib/auth.ts,
// electron/lib/autoApplyScheduler.ts, and electron/db/queries/users.ts).
//
// Usage:
//   npm run db:seed -- --email you@example.com --password yourpassword --name "Your Name"
//   npm run db:seed -- --email trial@example.com --password pw --name "Trial User" --ttl 3h
//   npm run db:seed -- --email bob@example.com --ttl 1w              (extend an existing user — password/name optional)
//   npm run db:seed -- --email bob@example.com --ttl none            (clear expiration — permanent access again)
//   npm run db:seed -- --email bob@example.com --daily-limit 25      (cap Bob at 25 applies/day)
//   npm run db:seed -- --email bob@example.com --daily-limit default (clear override — back to the global default)
import 'dotenv/config'
import bcrypt from 'bcryptjs'
import mysql from 'mysql2/promise'

const ER_DUP_FIELDNAME = 1060
const ONE_MINUTE_MS = 60 * 1000
const ONE_HOUR_MS = 60 * ONE_MINUTE_MS

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      args[argv[i].slice(2)] = argv[i + 1]
      i++
    }
  }
  return args
}

// undefined = --ttl not passed at all (leave any existing expiration untouched)
// null      = "none"/"clear"/etc. (explicitly remove expiration)
// Date      = expires that many minutes/hours/days/weeks from now
function parseTtl(raw) {
  if (raw === undefined) return undefined
  const lower = raw.trim().toLowerCase()
  if (['none', 'clear', 'never', 'permanent'].includes(lower)) return null
  const m = lower.match(/^(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|week|weeks)$/)
  if (!m) {
    console.error(`Invalid --ttl value "${raw}". Use e.g. "30m", "3h", "24h", "1d", "1w", or "none" to clear.`)
    process.exit(1)
  }
  const n = Number(m[1])
  const unit = m[2][0] // m / h / d / w
  const msPerUnit = { m: ONE_MINUTE_MS, h: ONE_HOUR_MS, d: ONE_HOUR_MS * 24, w: ONE_HOUR_MS * 24 * 7 }[unit]
  return new Date(Date.now() + n * msPerUnit)
}

// undefined = --daily-limit not passed at all (leave any existing override untouched)
// null      = "default"/"none"/"clear" (explicitly remove the override — falls back
//             to DEFAULT_DAILY_APPLY_LIMIT in electron/lib/constants.ts)
// number    = the user's new per-day apply cap
function parseDailyLimit(raw) {
  if (raw === undefined) return undefined
  const lower = raw.trim().toLowerCase()
  if (['default', 'none', 'clear'].includes(lower)) return null
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0) {
    console.error(`Invalid --daily-limit value "${raw}". Use a non-negative integer, or "default" to clear the override.`)
    process.exit(1)
  }
  return n
}

const args = parseArgs(process.argv.slice(2))
const { email, password, name, ttl: ttlRaw } = args
const dailyLimitRaw = args['daily-limit']

if (!email) {
  console.error('Usage: npm run db:seed -- --email you@example.com [--password pw] [--name "Your Name"] [--ttl 24h|1d|1w|none] [--daily-limit N|default]')
  process.exit(1)
}

const expiresAt = parseTtl(ttlRaw)
const dailyLimit = parseDailyLimit(dailyLimitRaw)

const pool = mysql.createPool({
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 3307),
  user: process.env.DB_USER ?? 'job_hunter',
  password: process.env.DB_PASSWORD ?? 'job_hunter',
  database: process.env.DB_NAME ?? 'job_hunter',
})

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT PRIMARY KEY AUTO_INCREMENT,
      full_name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      access_expires_at DATETIME NULL,
      daily_apply_limit INT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `)
  // In case this ran once before these columns existed — same idempotent
  // pattern as electron/db/schema.ts's MIGRATION_STATEMENTS.
  for (const stmt of [
    'ALTER TABLE users ADD COLUMN access_expires_at DATETIME NULL',
    'ALTER TABLE users ADD COLUMN daily_apply_limit INT NULL',
  ]) {
    try {
      await pool.query(stmt)
    } catch (err) {
      if (err.errno !== ER_DUP_FIELDNAME) throw err
    }
  }

  const [existingRows] = await pool.query(
    'SELECT id, full_name, password_hash FROM users WHERE email = ?', [email]
  )
  const existing = existingRows[0]

  if (!existing && (!password || !name)) {
    console.error('Creating a new user requires both --password and --name.')
    process.exit(1)
  }

  const finalName = name ?? existing.full_name
  const passwordHash = password ? await bcrypt.hash(password, 10) : existing.password_hash

  if (existing) {
    const sets = ['full_name=?', 'password_hash=?']
    const params = [finalName, passwordHash]
    if (expiresAt !== undefined) {
      sets.push('access_expires_at=?')
      params.push(expiresAt)
    }
    if (dailyLimit !== undefined) {
      sets.push('daily_apply_limit=?')
      params.push(dailyLimit)
    }
    params.push(email)
    await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE email=?`, params)
  } else {
    await pool.query(
      'INSERT INTO users (full_name, email, password_hash, access_expires_at, daily_apply_limit) VALUES (?,?,?,?,?)',
      [finalName, email, passwordHash, expiresAt ?? null, dailyLimit ?? null]
    )
  }

  const expiryMsg = expiresAt === undefined
    ? (existing ? 'TTL unchanged' : 'no expiration')
    : expiresAt === null
      ? 'no expiration'
      : `access expires ${expiresAt.toISOString()}`
  const limitMsg = dailyLimit === undefined
    ? (existing ? 'daily limit unchanged' : 'default daily limit')
    : dailyLimit === null
      ? 'default daily limit'
      : `daily limit ${dailyLimit}/day`
  console.log(`✓ User ready: ${email} (${expiryMsg}, ${limitMsg})`)
} finally {
  await pool.end()
}
