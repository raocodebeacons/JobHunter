import { ipcMain, BrowserWindow } from 'electron'
import { listJobs, updateJobStatus, resetAllJobs, restoreAllDismissed, dismissAllByStatus, countAppliedToday, markJobFailed } from '../db/queries/jobs.js'
import { getProfile } from '../db/queries/profile.js'
import { insertLog } from '../db/queries/logs.js'
import { DicePlatform } from '../platforms/dice/index.js'
import { requireAuth } from '../lib/auth.js'
import { isAutomationBusy, setAutomationBusy, setBotStatus } from '../lib/automationState.js'
import { getDailyApplyLimit } from '../db/queries/users.js'
import type { UserProfile } from '../platforms/base.js'

function win() { return BrowserWindow.getAllWindows()[0] ?? null }

export function registerJobsIpc() {
  ipcMain.handle('jobs:list', (_, filters) =>
    listJobs(requireAuth(), filters?.status ?? 'queued')
  )

  ipcMain.handle('jobs:history', (_, filters) =>
    listJobs(requireAuth(), filters?.status ?? 'applied')
  )

  ipcMain.handle('jobs:dismiss', async (_, jobId: number) => {
    await updateJobStatus(requireAuth(), jobId, 'dismissed')
    return { success: true }
  })

  ipcMain.handle('jobs:reset', async () => {
    const count = await resetAllJobs(requireAuth())
    return { success: true, count }
  })

  ipcMain.handle('jobs:restore-dismissed', async () => {
    const count = await restoreAllDismissed(requireAuth())
    return { success: true, count }
  })

  ipcMain.handle('jobs:dismiss-all', async (_, filters?: { status?: string }) => {
    // Only these two statuses make sense to bulk-clear from the Job Queue page —
    // anything else is rejected rather than silently defaulting.
    const status = filters?.status
    if (status !== 'queued' && status !== 'failed') {
      return { success: false, error: 'Invalid status' }
    }
    const count = await dismissAllByStatus(requireAuth(), status)
    return { success: true, count }
  })

  ipcMain.handle('jobs:retry', async (_, jobId: number) => {
    await updateJobStatus(requireAuth(), jobId, 'queued')
    return { success: true }
  })

  ipcMain.handle('jobs:apply', async (_, jobId: number, opts?: { headed?: boolean }) => {
    if (isAutomationBusy()) return { error: 'Another scan or apply run is already in progress' }

    const userId = requireAuth()
    const profile = await getProfile(userId)
    if (!profile) return { error: 'Profile not found' }

    const [appliedToday, dailyLimit] = await Promise.all([
      countAppliedToday(userId),
      getDailyApplyLimit(userId),
    ])
    if (appliedToday >= dailyLimit) {
      return { error: `Daily apply limit reached (${dailyLimit}/day) — try again tomorrow` }
    }

    const jobs = await listJobs(userId, 'queued')
    const job = jobs.find(j => j.id === jobId)
    if (!job?.url) return { error: 'Job not found' }

    const log = (level: 'info' | 'warn' | 'error', msg: string) => {
      win()?.webContents.send('scan:log', { level, message: msg, ts: new Date().toISOString(), phase: 'apply' })
      insertLog(userId, { platform: job.platform, level, message: msg, phase: 'apply' })
    }

    setAutomationBusy(true)
    setBotStatus('applying')

    const platform = new DicePlatform()
    platform.setLogger(log)

    try {
      log('info', `Applying to: ${job.title} @ ${job.company}`)
      await platform.connect({ headed: opts?.headed })
      const result = await platform.apply(job.url, profile as UserProfile)

      if (result.success) {
        await updateJobStatus(userId, jobId, 'applied', new Date())
        log('info', `✓ Applied to ${job.title}`)
        return { success: true }
      }

      // Every failure is recorded and surfaced (Job Queue "Failed" tab) rather than
      // silently left queued — auto-apply runs unattended, so nothing should go dark.
      await markJobFailed(userId, jobId, result.reason ?? 'Unknown error')
      log('warn', `Failed: ${result.reason}`)
      return { error: result.reason }

    } catch (err) {
      const msg = (err as Error).message
      await markJobFailed(userId, jobId, msg)
      log('error', msg)
      return { error: msg }
    } finally {
      await platform.close()
      setAutomationBusy(false)
      setBotStatus('idle')
    }
  })
}
