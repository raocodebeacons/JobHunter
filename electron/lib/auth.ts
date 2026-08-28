import { randomBytes } from 'crypto'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { findUserById } from '../db/queries/users.js'

interface Session {
  token: string
  userId: number
  // Epoch ms — admin-set access TTL, cached from the DB at login/restore time so
  // requireAuth() can reject synchronously without a DB round-trip on every IPC call.
  // null = no expiration.
  expiresAt: number | null
}

let _session: Session | null = null

function sessionFilePath(): string {
  return join(app.getPath('userData'), 'session.json')
}

/** Clears the in-memory + persisted session if its cached expiry has passed. */
function pruneIfExpired(): void {
  if (_session?.expiresAt !== null && _session?.expiresAt !== undefined && Date.now() >= _session.expiresAt) {
    clearSession()
  }
}

export async function restoreSession(): Promise<void> {
  const path = sessionFilePath()
  if (!existsSync(path)) return

  try {
    const saved = JSON.parse(readFileSync(path, 'utf-8')) as Session
    const user = await findUserById(saved.userId)
    if (!user) {
      unlinkSync(path)
      return
    }
    // Re-read the live expiry from the DB rather than trusting the cached value in the
    // session file — an admin may have changed it (via `npm run db:seed -- --ttl`)
    // since this session was last written.
    const liveExpiresAt = user.access_expires_at ? new Date(user.access_expires_at).getTime() : null
    if (liveExpiresAt !== null && Date.now() >= liveExpiresAt) {
      unlinkSync(path)
      return
    }
    _session = { ...saved, expiresAt: liveExpiresAt }
  } catch {
    if (existsSync(path)) unlinkSync(path)
  }
}

export function setSession(userId: number, expiresAt: number | null = null): void {
  _session = { token: randomBytes(32).toString('hex'), userId, expiresAt }
  writeFileSync(sessionFilePath(), JSON.stringify(_session))
}

export function clearSession(): void {
  _session = null
  const path = sessionFilePath()
  if (existsSync(path)) unlinkSync(path)
}

export function getSessionUserId(): number | null {
  pruneIfExpired()
  return _session?.userId ?? null
}

export function requireAuth(): number {
  const userId = getSessionUserId()
  if (userId === null) throw new Error('Not authenticated — your access may have expired')
  return userId
}
