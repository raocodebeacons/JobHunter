import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Topbar } from '../components/layout/Topbar'
import { Play, Square, Zap, Loader2 } from 'lucide-react'
import type { ScanLogEntry, AutoApplyStatus } from '../electron.d'

type BotStatus = 'idle' | 'scanning' | 'applying'

const LEVEL_STYLE: Record<string, string> = {
  info:  'text-gray-700',
  warn:  'text-yellow-600',
  error: 'text-red-600',
}

const LEVEL_BADGE: Record<string, string> = {
  info:  'bg-blue-100 text-blue-700',
  warn:  'bg-yellow-100 text-yellow-700',
  error: 'bg-red-100 text-red-700',
}

function timeUntil(iso: string | null): string {
  if (!iso) return ''
  const ms = new Date(iso).getTime() - Date.now()
  if (ms <= 0) return 'starting soon'
  const mins = Math.round(ms / 60000)
  if (mins < 1) return 'in under a minute'
  if (mins === 1) return 'in 1 minute'
  return `in ${mins} minutes`
}

// Logs written before the fetch/apply split (or any that somehow arrive without a
// phase) default to the Fetching panel rather than silently vanishing from the UI.
function phaseOf(entry: ScanLogEntry | { phase?: 'fetch' | 'apply' }): 'fetch' | 'apply' {
  return entry.phase ?? 'fetch'
}

export default function ApplyToJobs() {
  const [status, setStatus] = useState<BotStatus>('idle')
  const [logs, setLogs] = useState<ScanLogEntry[]>([])
  const [fetchAction, setFetchAction] = useState('')
  const [applyAction, setApplyAction] = useState('')
  const [autoApply, setAutoApply] = useState<AutoApplyStatus>({ running: false, nextRunAt: null })
  const [appliedToday, setAppliedToday] = useState<number | null>(null)
  const [dailyApplyLimit, setDailyApplyLimit] = useState<number | null>(null)
  const [runningOnce, setRunningOnce] = useState(false)
  const fetchLogEndRef = useRef<HTMLDivElement>(null)
  const applyLogEndRef = useRef<HTMLDivElement>(null)

  const refreshAutoApplyStatus = useCallback(async () => {
    const [s, stats] = await Promise.all([
      window.electronAPI.getAutoApplyStatus(),
      window.electronAPI.getStats(),
    ])
    setAutoApply(s)
    setAppliedToday(stats.appliedToday)
    setDailyApplyLimit(stats.dailyApplyLimit)
    setStatus(stats.botStatus)
  }, [])

  useEffect(() => {
    refreshAutoApplyStatus()

    // Auto-apply runs in the main process regardless of which page is open — seed
    // this panel from persisted history on mount so leaving and coming back (or
    // just reopening the app) still shows what happened, not a blank slate.
    window.electronAPI.getRecentActivity().then((history) => {
      const seeded: ScanLogEntry[] = history.map(h => ({ level: h.level, message: h.message, ts: h.created_at, phase: h.phase }))
      setLogs(seeded)
      const lastFetch = [...seeded].reverse().find(e => e.level === 'info' && phaseOf(e) === 'fetch')
      const lastApply = [...seeded].reverse().find(e => e.level === 'info' && phaseOf(e) === 'apply')
      if (lastFetch) setFetchAction(lastFetch.message)
      if (lastApply) setApplyAction(lastApply.message)
    })

    const unsub1 = window.electronAPI.onScanLog((entry) => {
      setLogs(prev => [...prev.slice(-499), entry])
      if (entry.level === 'info') {
        if (phaseOf(entry) === 'apply') setApplyAction(entry.message)
        else setFetchAction(entry.message)
      }
    })
    const unsub2 = window.electronAPI.onScanStatus((s) => {
      setStatus(s as BotStatus)
      if (s === 'idle') {
        setFetchAction('')
        setApplyAction('')
        refreshAutoApplyStatus()
      }
    })
    return () => { unsub1(); unsub2() }
  }, [refreshAutoApplyStatus])

  // Lightweight polling — only while auto-apply is actually on, so the "next run"
  // countdown stays roughly accurate without a live subscription for something this minor.
  useEffect(() => {
    if (!autoApply.running) return
    const id = setInterval(refreshAutoApplyStatus, 30000)
    return () => clearInterval(id)
  }, [autoApply.running, refreshAutoApplyStatus])

  useEffect(() => {
    fetchLogEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    applyLogEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  const start = async () => {
    setLogs([])
    setFetchAction('')
    setApplyAction('')
    await window.electronAPI.startAutoApply()
    refreshAutoApplyStatus()
  }

  // Stops both future scheduled cycles AND whatever cycle is running right now
  // (scheduled or "Run Once Now") — the backend cancels an in-flight scan/apply
  // batch rather than just refusing to schedule the next one.
  const stop = async () => {
    await window.electronAPI.stopAutoApply()
    refreshAutoApplyStatus()
  }

  const runOnce = async () => {
    setLogs([])
    setFetchAction('')
    setApplyAction('')
    setRunningOnce(true)
    const result = await window.electronAPI.runAutoApplyOnce()
    if (result && 'error' in result && result.error) {
      setLogs(prev => [...prev, { level: 'error', message: result.error as string, ts: new Date().toISOString(), phase: 'fetch' }])
    }
    setRunningOnce(false)
    refreshAutoApplyStatus()
  }

  const isRunning = status !== 'idle'
  const canStop = isRunning || autoApply.running
  const fetchLogs = logs.filter(e => phaseOf(e) === 'fetch')
  const applyLogs = logs.filter(e => phaseOf(e) === 'apply')

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Topbar
        title="Apply to Jobs"
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={runOnce}
              disabled={isRunning || runningOnce}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {runningOnce ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
              Run Once Now
            </button>
            {canStop ? (
              <button
                onClick={stop}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors"
              >
                <Square className="h-4 w-4" />
                Stop
              </button>
            ) : (
              <button
                onClick={start}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
              >
                <Play className="h-4 w-4" />
                Start Auto-Apply
              </button>
            )}
          </div>
        }
      />

      <div className="flex-1 flex flex-col overflow-hidden p-6 gap-4">
        {/* Status bar */}
        <div className="card p-4 flex items-center gap-3 shrink-0">
          {isRunning
            ? <Loader2 className="h-4 w-4 text-brand-600 animate-spin shrink-0" />
            : <span className={['h-2.5 w-2.5 rounded-full shrink-0', autoApply.running ? 'bg-green-500' : 'bg-gray-300'].join(' ')} />
          }
          <div className="min-w-0">
            <span className="text-sm font-medium text-gray-700 capitalize">{status}</span>
            {fetchAction && (
              <p className="text-xs text-gray-500 truncate mt-0.5">Fetching: {fetchAction}</p>
            )}
            {applyAction && (
              <p className="text-xs text-gray-500 truncate mt-0.5">Applying: {applyAction}</p>
            )}
          </div>
          <div className="ml-auto flex items-center gap-4 text-xs text-gray-500">
            {appliedToday !== null && (
              <span>
                Applied today: <span className="font-medium text-gray-700">{appliedToday}</span>
                {dailyApplyLimit !== null && ` / ${dailyApplyLimit}`}
              </span>
            )}
            {autoApply.running && !isRunning && (
              <span>Next cycle {timeUntil(autoApply.nextRunAt)}</span>
            )}
            <span>Platform: Dice</span>
          </div>
        </div>

        {/* Live log panels — fetching and applying now run concurrently, so each gets its own stream */}
        <div className="flex-1 flex flex-col md:flex-row gap-4 overflow-hidden">
          <LogPanel
            title="Fetching Jobs"
            logs={fetchLogs}
            onClear={() => setLogs(prev => prev.filter(e => phaseOf(e) !== 'fetch'))}
            emptyMessage="Job search & detail-fetch logs will stream here."
            endRef={fetchLogEndRef}
          />
          <LogPanel
            title="Applying to Jobs"
            logs={applyLogs}
            onClear={() => setLogs(prev => prev.filter(e => phaseOf(e) !== 'apply'))}
            emptyMessage="Apply-wizard logs will stream here."
            endRef={applyLogEndRef}
          />
        </div>
      </div>
    </div>
  )
}

function LogPanel({
  title, logs, onClear, emptyMessage, endRef,
}: {
  title: string
  logs: ScanLogEntry[]
  onClear: () => void
  emptyMessage: string
  endRef: React.RefObject<HTMLDivElement>
}) {
  return (
    <div className="card flex-1 flex flex-col overflow-hidden min-w-0">
      <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between shrink-0">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {logs.length > 0 && (
          <button onClick={onClear} className="text-xs text-gray-400 hover:text-gray-600">
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-3 font-mono text-xs space-y-1 bg-gray-50">
        {logs.length === 0 ? (
          <p className="text-gray-400 italic pt-4 text-center not-italic font-sans text-sm">
            {emptyMessage}
          </p>
        ) : (
          logs.map((entry, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="text-gray-400 shrink-0 pt-0.5">
                {new Date(entry.ts).toLocaleTimeString()}
              </span>
              <span className={['text-[10px] font-bold px-1.5 py-0.5 rounded uppercase shrink-0 mt-0.5', LEVEL_BADGE[entry.level]].join(' ')}>
                {entry.level}
              </span>
              <span className={['break-all', LEVEL_STYLE[entry.level]].join(' ')}>
                {entry.message}
              </span>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  )
}
