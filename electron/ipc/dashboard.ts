import { ipcMain } from 'electron'
import { getStats, getAppliedPerDay } from '../db/queries/jobs.js'
import { getRecentLogs } from '../db/queries/logs.js'
import { getDailyApplyLimit } from '../db/queries/users.js'
import { requireAuth } from '../lib/auth.js'
import { getBotStatus } from '../lib/automationState.js'

export function registerDashboardIpc() {
  ipcMain.handle('dashboard:stats', async () => {
    const userId = requireAuth()
    const [s, dailyApplyLimit] = await Promise.all([getStats(userId), getDailyApplyLimit(userId)])
    return {
      totalScanned:  s.total_scanned  ?? 0,
      inQueue:       s.in_queue       ?? 0,
      appliedToday:  s.applied_today  ?? 0,
      appliedTotal:  s.applied_total  ?? 0,
      dismissed:     s.dismissed      ?? 0,
      failed:        s.failed         ?? 0,
      botStatus:     getBotStatus(),
      dailyApplyLimit,
    }
  })

  ipcMain.handle('dashboard:logs', () => getRecentLogs(requireAuth(), 50))
  ipcMain.handle('dashboard:appliedPerDay', () => getAppliedPerDay(requireAuth(), 14))
}
