import { BrowserWindow } from 'electron'
import { DicePlatform } from '../platforms/dice/index.js'
import { getProfile } from '../db/queries/profile.js'
import {
  insertJob, listApplyCandidates, updateJobStatus, markJobFailed, countAppliedToday, expireStaleJobs,
  dedupeQueuedJobs, type Job,
} from '../db/queries/jobs.js'
import { insertLog } from '../db/queries/logs.js'
import { getAccessExpiresAt, getDailyApplyLimit } from '../db/queries/users.js'
import { scoreJob } from './matching.js'
import { isAutomationBusy, setAutomationBusy, setBotStatus } from './automationState.js'
import { AsyncQueue, DONE } from './asyncQueue.js'
import type { UserProfile, ScannedJob } from '../platforms/base.js'

const CYCLE_INTERVAL_MS = 60 * 60 * 1000 // 60 minutes between cycles
const PLATFORM_ID = 'dice'
const STALE_DAYS = 7
const EXPIRY_CHECK_INTERVAL_MS = 5000 // how often the watchdog polls for expiry mid-cycle

let running = false
let schedulerUserId: number | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let nextRunAt: Date | null = null
let activePlatform: DicePlatform | null = null
let cycleCancelled = false
// Resolves the instant cancelCurrentCycle() is called — raced against whatever's
// currently in flight (a single apply() can hang on page.goto() for up to its own
// 20s timeout, and checking a boolean flag between loop iterations can't interrupt
// an already-in-progress await). Whichever settles first wins.
let cancelSignal: Promise<'cancelled'> = new Promise(() => {})
let resolveCancelSignal: (() => void) | null = null

function win() { return BrowserWindow.getAllWindows()[0] ?? null }

function emit(userId: number, level: 'info' | 'warn' | 'error', message: string, phase: 'fetch' | 'apply') {
  win()?.webContents.send('scan:log', { level, message, ts: new Date().toISOString(), phase })
  insertLog(userId, { platform: PLATFORM_ID, level, message, phase })
}

function emitStatus(status: 'idle' | 'scanning' | 'applying') {
  setBotStatus(status)
}

/**
 * Races an in-flight operation against the cancel signal, so Stop takes effect
 * immediately even if the operation itself (a single page.goto() can hang for its
 * own ~20s timeout) has no way to be interrupted mid-flight. If cancellation wins,
 * the original promise is abandoned to settle on its own later (typically rejecting
 * once platform.close() forces it) — the no-op catch here keeps that from surfacing
 * as an unhandled rejection.
 */
function raceWithCancel<T>(promise: Promise<T>): Promise<T | 'cancelled'> {
  promise.catch(() => {})
  return Promise.race([promise, cancelSignal])
}

/**
 * Live DB check (not the session's cached expiry) — an admin can set/shorten a user's
 * TTL via `npm run db:seed -- --ttl` at any time, and this cycle may already be running
 * in the background when that happens. Checked before the cycle starts and before each
 * apply, so a running batch actually stops instead of finishing out on borrowed time.
 */
async function isUserExpired(userId: number): Promise<boolean> {
  const expiresAt = await getAccessExpiresAt(userId)
  return expiresAt !== null && new Date(expiresAt).getTime() <= Date.now()
}

export function isAutoApplyRunning(): boolean {
  return running
}

export function getNextRunAt(): string | null {
  return nextRunAt ? nextRunAt.toISOString() : null
}

/** Starts the recurring cycle — runs once immediately, then every CYCLE_INTERVAL_MS. */
export function startAutoApply(userId: number): void {
  if (running) return
  running = true
  schedulerUserId = userId
  scheduleNext(0)
}

/** Stops scheduling future cycles AND interrupts whatever cycle is running right now. */
export function stopAutoApply(): void {
  running = false
  schedulerUserId = null
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  nextRunAt = null
  cancelCurrentCycle()
}

/** Interrupts an in-progress cycle (scheduled or "Run Once Now") as soon as possible. */
export function cancelCurrentCycle(): void {
  cycleCancelled = true
  activePlatform?.cancel()
  resolveCancelSignal?.()
}

function scheduleNext(delayMs: number): void {
  if (!running) return
  nextRunAt = new Date(Date.now() + delayMs)
  timer = setTimeout(() => { void runScheduledCycle() }, delayMs)
}

async function runScheduledCycle(): Promise<void> {
  if (!running || schedulerUserId === null) return
  const userId = schedulerUserId

  if (isAutomationBusy()) {
    emit(userId, 'warn', 'Auto-apply cycle skipped — another scan/apply is already running', 'fetch')
  } else {
    await runOneCycle(userId)
  }

  if (running) scheduleNext(CYCLE_INTERVAL_MS)
}

/**
 * Runs exactly one scan + apply cycle as a producer/consumer pipeline: the scan
 * streams each job to the apply queue as soon as its full detail is fetched — instead
 * of waiting for every page/query to finish first — so applying to page 1 overlaps
 * with fetching page 2, 3, etc. Any jobs already queued from a previous (interrupted
 * or budget-capped) cycle are consumed first, since they're already fully fetched and
 * ready to go. Connects once and reuses that single browser context for the scan and
 * every apply in the batch (each on its own tab) — exported so "Run Once Now" can
 * trigger the same logic on demand, outside the schedule.
 */
export async function runOneCycle(userId: number): Promise<{ success: boolean; error?: string }> {
  if (isAutomationBusy()) return { success: false, error: 'Another scan or apply run is already in progress' }

  if (await isUserExpired(userId)) {
    emit(userId, 'warn', 'Access has expired — auto-apply stopped', 'apply')
    stopAutoApply()
    return { success: false, error: 'Access expired' }
  }

  const profile = await getProfile(userId)
  if (!profile) {
    emit(userId, 'warn', 'Auto-apply skipped — complete your profile first', 'fetch')
    return { success: false, error: 'Profile not found' }
  }

  setAutomationBusy(true)
  emitStatus('scanning')
  cycleCancelled = false
  cancelSignal = new Promise<'cancelled'>(resolve => {
    resolveCancelSignal = () => resolve('cancelled')
  })

  const platform = new DicePlatform()
  activePlatform = platform
  // scan()/apply() each tag their own lines ('fetch'/'apply') before they reach here —
  // connect() runs before that split and has no phase of its own, so it defaults to 'fetch'.
  platform.setLogger((lvl, msg, phase) => emit(userId, lvl, msg, phase ?? 'fetch'))

  let newCount = 0
  let refreshedCount = 0
  let applied = 0
  let failed = 0

  try {
    emit(userId, 'info', '── Auto-apply cycle starting ──', 'fetch')
    await platform.connect()

    if (cycleCancelled) {
      emit(userId, 'warn', 'Auto-apply cycle stopped by user', 'fetch')
      return { success: true }
    }

    const [appliedToday, dailyLimit] = await Promise.all([
      countAppliedToday(userId),
      getDailyApplyLimit(userId),
    ])
    // Mutable — the consumer counts down as it applies, and both the producer (gating
    // new pushes) and consumer (loop condition) read it, so a scan that outpaces the
    // applier stops handing off new jobs once the day's budget is actually spent.
    let applyBudget = Math.max(0, dailyLimit - appliedToday)
    if (applyBudget <= 0) {
      emit(userId, 'info', `Daily apply limit reached (${dailyLimit}/day) — this cycle will only scan`, 'apply')
    }

    const applyQueue = new AsyncQueue<Job>()

    // Backlog from a previous cycle — already detail-fetched, so it's ready to apply
    // before this cycle's own scan produces anything.
    if (applyBudget > 0) {
      const existing = await listApplyCandidates(userId, applyBudget)
      for (const job of existing) applyQueue.push(job)
      if (existing.length > 0) {
        emit(userId, 'info', `${existing.length} job(s) already queued from a previous cycle`, 'apply')
      }
    }

    emitStatus('applying')

    // Watchdog — the consumer only re-checks expiry between jobs, which can leave a
    // long-running apply() call (mid-wizard, waiting on Dice) going for a while after
    // the user's TTL actually passed. This polls independently so an expiry mid-apply
    // still gets noticed quickly: stopAutoApply() resolves cancelSignal, which is what
    // makes every raceWithCancel()-wrapped await below (including an in-flight apply())
    // abandon immediately, and platform.close() in the finally block then tears the
    // browser down — actually stopping whatever Playwright was mid-way through.
    let resolveCycleDone: () => void
    const cycleDone = new Promise<void>(resolve => { resolveCycleDone = resolve })
    const watchdogTask = (async () => {
      while (true) {
        const tick = new Promise<'tick'>(resolve => setTimeout(() => resolve('tick'), EXPIRY_CHECK_INTERVAL_MS))
        const outcome = await Promise.race([tick, cancelSignal, cycleDone.then(() => 'done' as const)])
        if (outcome !== 'tick') break
        if (await isUserExpired(userId)) {
          emit(userId, 'warn', 'Access has expired — stopping everything now', 'apply')
          stopAutoApply()
          break
        }
      }
    })()

    // Producer — scores + persists each job the instant its detail fetch completes,
    // and hands brand-new ones straight to the apply queue. Jobs merely "refreshed"
    // (re-sighted, already known) are skipped here — they were already picked up by
    // the backlog seed above if they were still queued, or aren't eligible if not.
    const scanTask = (async () => {
      const outcome = await raceWithCancel(platform.scan(profile as UserProfile, async (found: ScannedJob) => {
        const { score, reasons } = scoreJob(found, profile as UserProfile)
        const result = await insertJob(userId, { platform: PLATFORM_ID, ...found, match_score: score, match_reasons: reasons })
        if (result.status === 'inserted') newCount++
        else if (result.status === 'refreshed') refreshedCount++

        if (result.status === 'inserted' && result.id && applyBudget > 0) {
          applyQueue.push({
            id: result.id, platform: PLATFORM_ID, external_id: found.external_id,
            title: found.title, company: found.company, url: found.url,
            match_score: score, match_reasons: reasons,
          })
        }
      }))
      if (outcome === 'cancelled') emit(userId, 'warn', 'Scan stopped by user', 'fetch')
      else emit(userId, 'info', `Scan: ${newCount} new, ${refreshedCount} refreshed`, 'fetch')
      applyQueue.close()
    })()

    // Consumer — drains the same queue concurrently with the producer above.
    const consumerTask = (async () => {
      while (applyBudget > 0) {
        const next = await raceWithCancel(applyQueue.next())
        if (next === 'cancelled') {
          emit(userId, 'warn', 'Auto-apply cycle stopped by user', 'apply')
          applyBudget = 0
          break
        }
        if (next === DONE) break
        const job = next
        if (!job.url || !job.id) continue

        if (await isUserExpired(userId)) {
          emit(userId, 'warn', 'Access has expired — stopping auto-apply', 'apply')
          applyBudget = 0
          stopAutoApply()
          break
        }

        try {
          emit(userId, 'info', `Applying to: ${job.title ?? 'Untitled'} @ ${job.company ?? 'Unknown'}`, 'apply')
          const applyOutcome = await raceWithCancel(platform.apply(job.url, profile as UserProfile))
          if (applyOutcome === 'cancelled') {
            emit(userId, 'warn', 'Auto-apply cycle stopped by user', 'apply')
            applyBudget = 0
            break
          }
          const result = applyOutcome
          if (result.success) {
            await updateJobStatus(userId, job.id, 'applied', new Date())
            emit(userId, 'info', `✓ Applied to ${job.title}`, 'apply')
            applied++
            applyBudget--
            if (applyBudget <= 0) {
              emit(userId, 'info', `Daily apply limit reached (${dailyLimit}/day) — stopping applies for today`, 'apply')
              break
            }
          } else {
            await markJobFailed(userId, job.id, result.reason ?? 'Unknown error')
            emit(userId, 'warn', `Failed: ${result.reason}`, 'apply')
            failed++
            // Every remaining job would fail the exact same way with a dead session —
            // stop burning through the batch (and the daily budget) and surface it once.
            if (result.reason?.includes('session expired')) {
              emit(userId, 'warn', 'Dice session expired — stopping this cycle. Reconnect on the Profile page, then run again.', 'apply')
              applyBudget = 0
              break
            }
          }
        } catch (err) {
          await markJobFailed(userId, job.id, (err as Error).message)
          emit(userId, 'error', (err as Error).message, 'apply')
          failed++
        }
      }
      applyBudget = 0 // signal the producer to stop handing off further jobs once we've stopped consuming
    })()

    await Promise.all([scanTask, consumerTask])
    resolveCycleDone!()
    await watchdogTask

    const expired = await expireStaleJobs(userId, STALE_DAYS)
    if (expired > 0) emit(userId, 'info', `Expired ${expired} job(s) not seen in ${STALE_DAYS} days`, 'fetch')

    // Dice frequently re-lists the same role under a different job ID — insertJob()
    // now catches this going forward, but this folds away any dupes already sitting
    // in the queue (from before that existed, or a title match it happened to miss).
    const deduped = await dedupeQueuedJobs(userId)
    if (deduped > 0) emit(userId, 'info', `Removed ${deduped} duplicate job(s) from the queue`, 'fetch')

    emit(userId, 'info', `── Cycle complete: ${applied} applied, ${failed} failed ──`, 'apply')
    return { success: true }

  } catch (err) {
    const msg = (err as Error).message
    emit(userId, 'error', `Auto-apply cycle failed: ${msg}`, 'fetch')
    return { success: false, error: msg }
  } finally {
    await platform.close()
    activePlatform = null
    setAutomationBusy(false)
    emitStatus('idle')
  }
}
