import { ipcMain, BrowserWindow } from 'electron'
import { DicePlatform } from '../platforms/dice/index.js'
import { getProfile } from '../db/queries/profile.js'
import { insertJob } from '../db/queries/jobs.js'
import { insertLog } from '../db/queries/logs.js'
import { scoreJob } from '../lib/matching.js'
import { requireAuth } from '../lib/auth.js'
import { isAutomationBusy, setAutomationBusy, setBotStatus } from '../lib/automationState.js'
import type { UserProfile } from '../platforms/base.js'

let activePlatform: DicePlatform | null = null

function win() { return BrowserWindow.getAllWindows()[0] ?? null }

function emit(userId: number, level: 'info' | 'warn' | 'error', message: string, platform = 'dice') {
  const entry = { level, message, ts: new Date().toISOString() }
  win()?.webContents.send('scan:log', entry)
  insertLog(userId, { platform, level, message })
}

function emitStatus(status: 'idle' | 'scanning' | 'applying') {
  setBotStatus(status)
}

export function registerScanIpc() {
  ipcMain.handle('scan:start', async (_, platformId: string) => {
    if (isAutomationBusy()) return { error: 'Another scan or apply run is already in progress' }

    const userId = requireAuth()
    const profile = await getProfile(userId)
    if (!profile) return { error: 'Complete your profile before scanning' }

    setAutomationBusy(true)
    emitStatus('scanning')

    try {
      activePlatform = new DicePlatform()
      activePlatform.setLogger((lvl, msg) => emit(userId, lvl, msg, platformId))

      emit(userId, 'info', '── Starting scan ──')
      await activePlatform.connect()

      const jobs = await activePlatform.scan(profile as UserProfile)
      emit(userId, 'info', `Scan complete — ${jobs.length} Easy Apply jobs found`)

      let newCount = 0
      let skipCount = 0

      for (const job of jobs) {
        const { score, reasons } = scoreJob(job, profile as UserProfile)
        const result = await insertJob(userId, { platform: platformId, ...job, match_score: score, match_reasons: reasons })
        if (result.status === 'inserted') newCount++
        else if (result.status === 'refreshed') skipCount++
      }

      emit(userId, 'info', `✓ ${newCount} new jobs added to queue · ${skipCount} already seen`)
      emitStatus('idle')
      return { success: true, total: jobs.length, new: newCount, skipped: skipCount }

    } catch (err) {
      const msg = (err as Error).message
      emit(userId, 'error', `Scan failed: ${msg}`)
      emitStatus('idle')
      return { error: msg }

    } finally {
      await activePlatform?.close()
      activePlatform = null
      setAutomationBusy(false)
    }
  })

  ipcMain.handle('scan:stop', async () => {
    if (!isAutomationBusy() || !activePlatform) return
    emit(requireAuth(), 'warn', 'Scan cancelled by user')
    activePlatform.cancel()
  })
}
