import { ipcMain, dialog, app } from 'electron'
import { copyFileSync, mkdirSync } from 'fs'
import { join, basename } from 'path'
import { getProfile, saveProfile } from '../db/queries/profile.js'
import { requireAuth } from '../lib/auth.js'

export function registerProfileIpc() {
  ipcMain.handle('profile:get', () => getProfile(requireAuth()))

  ipcMain.handle('profile:save', async (_, data) => {
    await saveProfile(requireAuth(), data)
    return { success: true }
  })

  ipcMain.handle('profile:upload-resume', async (event) => {
    const win = event.sender.getOwnerBrowserWindow()
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      title: 'Select your Resume (PDF)',
    })
    if (result.canceled || !result.filePaths[0]) return null

    const dest = join(app.getPath('userData'), 'uploads')
    mkdirSync(dest, { recursive: true })
    const destPath = join(dest, `resume_${Date.now()}_${basename(result.filePaths[0])}`)
    copyFileSync(result.filePaths[0], destPath)
    return destPath
  })

  ipcMain.handle('profile:upload-cover-letter', async (event) => {
    const win = event.sender.getOwnerBrowserWindow()
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      title: 'Select your Cover Letter (PDF)',
    })
    if (result.canceled || !result.filePaths[0]) return null

    const dest = join(app.getPath('userData'), 'uploads')
    mkdirSync(dest, { recursive: true })
    const destPath = join(dest, `cover_${Date.now()}_${basename(result.filePaths[0])}`)
    copyFileSync(result.filePaths[0], destPath)
    return destPath
  })
}
