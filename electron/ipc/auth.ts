import bcrypt from 'bcryptjs'
import { ipcMain } from 'electron'
import { findUserByEmail, findUserById } from '../db/queries/users.js'
import { clearSession, getSessionUserId, setSession } from '../lib/auth.js'

export function registerAuthIpc() {
  ipcMain.handle('auth:login', async (_, email: string, password: string) => {
    const user = await findUserByEmail(email)
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return { success: false, error: 'Invalid email or password' }
    }

    const expiresAt = user.access_expires_at ? new Date(user.access_expires_at).getTime() : null
    if (expiresAt !== null && Date.now() >= expiresAt) {
      return { success: false, error: 'Your access has expired' }
    }

    setSession(user.id, expiresAt)
    return { success: true, user: { id: user.id, fullName: user.full_name, email: user.email } }
  })

  ipcMain.handle('auth:logout', () => {
    clearSession()
    return { success: true }
  })

  ipcMain.handle('auth:me', async () => {
    const userId = getSessionUserId()
    if (userId === null) return null

    const user = await findUserById(userId)
    if (!user) return null
    return { id: user.id, fullName: user.full_name, email: user.email }
  })
}
