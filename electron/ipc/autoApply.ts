import { ipcMain } from 'electron'
import { requireAuth } from '../lib/auth.js'
import { startAutoApply, stopAutoApply, isAutoApplyRunning, getNextRunAt, runOneCycle } from '../lib/autoApplyScheduler.js'

export function registerAutoApplyIpc() {
  ipcMain.handle('autoapply:start', () => {
    startAutoApply(requireAuth())
    return { success: true }
  })

  ipcMain.handle('autoapply:stop', () => {
    stopAutoApply()
    return { success: true }
  })

  ipcMain.handle('autoapply:status', () => ({
    running: isAutoApplyRunning(),
    nextRunAt: getNextRunAt(),
  }))

  ipcMain.handle('autoapply:run-once', () => runOneCycle(requireAuth()))
}
