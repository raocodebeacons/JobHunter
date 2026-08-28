import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Topbar } from '../components/layout/Topbar'
import { RefreshCw, ChevronDown, ChevronUp, CheckCircle, XCircle, Loader2, RotateCcw, Trash2, Eye, EyeOff, AlertTriangle } from 'lucide-react'
import { formatScore, scoreColor, timeAgo } from '../lib/utils'

type Tab = 'queued' | 'failed' | 'dismissed'

interface Job {
  id: number
  title: string
  company: string
  location: string
  description: string
  url: string
  match_score: number
  match_reasons: string[]
  scanned_at: string
  status: string
  failure_reason?: string
}

interface LogEntry {
  level: 'info' | 'warn' | 'error'
  message: string
  ts: string
}

const LEVEL_STYLE: Record<string, string> = {
  info:  'text-gray-600',
  warn:  'text-yellow-600',
  error: 'text-red-600',
}

export default function Queue() {
  const [tab, setTab] = useState<Tab>('queued')
  const [jobs, setJobs] = useState<Job[]>([])
  const [failedCount, setFailedCount] = useState(0)
  const [dismissedCount, setDismissedCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [applying, setApplying] = useState<number | null>(null)
  const [headed, setHeaded] = useState(false)
  const [applyLogs, setApplyLogs] = useState<LogEntry[]>([])
  const [applyResult, setApplyResult] = useState<{ jobId: number; success: boolean; message: string } | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const unsubRef = useRef<(() => void) | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const [data, failed, dismissed] = await Promise.all([
      window.electronAPI.listJobs({ status: tab }),
      window.electronAPI.listJobs({ status: 'failed' }),
      window.electronAPI.listJobs({ status: 'dismissed' }),
    ])
    setJobs(data as Job[])
    setFailedCount((failed as Job[]).length)
    setDismissedCount((dismissed as Job[]).length)
    setLoading(false)
  }, [tab])

  useEffect(() => { load() }, [load])

  // Used from both the Failed tab (retry an apply) and the Dismissed tab (undo a
  // dismiss) — jobs:retry just moves a job back to 'queued' regardless of where it
  // came from, so the same call works for either.
  const restoreToQueue = async (job: Job) => {
    await window.electronAPI.retryJob(job.id)
    setJobs(prev => prev.filter(j => j.id !== job.id))
    if (tab === 'failed') setFailedCount(c => Math.max(0, c - 1))
    else if (tab === 'dismissed') setDismissedCount(c => Math.max(0, c - 1))
  }

  // Auto-scroll log to bottom
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [applyLogs])

  const apply = async (job: Job) => {
    setApplying(job.id)
    setApplyLogs([])
    setApplyResult(null)

    // Subscribe to live bot logs while applying
    unsubRef.current = window.electronAPI.onScanLog(entry => {
      setApplyLogs(prev => [...prev, entry])
    })

    const result = await window.electronAPI.applyJob(job.id, { headed })

    unsubRef.current?.()
    unsubRef.current = null
    setApplying(null)

    if (result?.success) {
      setApplyResult({ jobId: job.id, success: true, message: `Applied to ${job.title}` })
    } else {
      setApplyResult({ jobId: job.id, success: false, message: result?.error || 'Apply did not complete — see log above' })
    }

    load()
  }

  const dismiss = async (job: Job) => {
    await window.electronAPI.dismissJob(job.id)
    setJobs(prev => prev.filter(j => j.id !== job.id))
    setDismissedCount(c => c + 1)
    if (applyResult?.jobId === job.id) setApplyResult(null)
  }

  const resetQueue = async () => {
    if (!confirm('Move all applied/skipped jobs back to the queue?')) return
    const result = await window.electronAPI.resetJobs()
    load()
    setApplyResult({ jobId: -1, success: true, message: `Reset ${result?.count ?? 0} jobs back to queue` })
  }

  const clearJobs = async () => {
    if (!confirm(`Dismiss all ${jobs.length} ${tab} job(s)? This can't be undone from here.`)) return
    const result = await window.electronAPI.dismissAllByStatus(tab as 'queued' | 'failed')
    load()
    setApplyResult({ jobId: -1, success: true, message: `Dismissed ${result?.count ?? 0} ${tab} job(s)` })
  }

  const restoreDismissed = async () => {
    if (!confirm(`Restore all ${jobs.length} dismissed job(s) back to the queue?`)) return
    const result = await window.electronAPI.restoreAllDismissed()
    load()
    setApplyResult({ jobId: -1, success: true, message: `Restored ${result?.count ?? 0} job(s) to the queue` })
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Topbar
        title="Job Queue"
        actions={
          <div className="flex items-center gap-1">
            <button
              onClick={() => setHeaded(h => !h)}
              className={[
                'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors',
                headed
                  ? 'bg-brand-100 text-brand-700 hover:bg-brand-200'
                  : 'text-gray-400 hover:text-gray-700 hover:bg-gray-100',
              ].join(' ')}
              title={headed ? 'Browser visible — click to hide' : 'Click to watch browser'}
            >
              {headed ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {headed ? 'Watching' : 'Headless'}
            </button>
            <button
              onClick={resetQueue}
              className="p-2 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
              title="Move applied/skipped jobs back to queue"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            {jobs.length > 0 && tab !== 'dismissed' && (
              <button
                onClick={clearJobs}
                className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                title={`Dismiss all ${tab} jobs`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            {jobs.length > 0 && tab === 'dismissed' && (
              <button
                onClick={restoreDismissed}
                className="p-2 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                title="Restore all dismissed jobs to the queue"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={load}
              className="p-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              title="Refresh"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-6">
        {/* Tabs */}
        <div className="flex items-center gap-1 mb-4">
          <button
            onClick={() => setTab('queued')}
            className={[
              'px-3 py-1.5 text-xs font-medium rounded-lg transition-colors',
              tab === 'queued' ? 'bg-brand-100 text-brand-700' : 'text-gray-500 hover:bg-gray-100',
            ].join(' ')}
          >
            Queued
          </button>
          <button
            onClick={() => setTab('failed')}
            className={[
              'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors',
              tab === 'failed' ? 'bg-red-100 text-red-700' : 'text-gray-500 hover:bg-gray-100',
            ].join(' ')}
          >
            Failed
            {failedCount > 0 && (
              <span className={[
                'px-1.5 rounded-full text-[10px] font-bold',
                tab === 'failed' ? 'bg-red-200 text-red-800' : 'bg-gray-200 text-gray-700',
              ].join(' ')}>
                {failedCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setTab('dismissed')}
            className={[
              'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors',
              tab === 'dismissed' ? 'bg-brand-100 text-brand-700' : 'text-gray-500 hover:bg-gray-100',
            ].join(' ')}
          >
            Dismissed
            {dismissedCount > 0 && (
              <span className={[
                'px-1.5 rounded-full text-[10px] font-bold',
                tab === 'dismissed' ? 'bg-brand-200 text-brand-800' : 'bg-gray-200 text-gray-700',
              ].join(' ')}>
                {dismissedCount}
              </span>
            )}
          </button>
        </div>

        {/* Live apply log panel */}
        {(applying !== null || applyLogs.length > 0) && (
          <div className="card mb-4 p-4 border-brand-200 bg-brand-50">
            <p className="text-xs font-semibold text-brand-700 mb-2 flex items-center gap-1.5">
              {applying !== null
                ? <><Loader2 className="h-3 w-3 animate-spin" /> Applying...</>
                : 'Apply log'
              }
            </p>
            <div
              ref={logRef}
              className="space-y-0.5 max-h-36 overflow-y-auto font-mono text-[11px] leading-relaxed"
            >
              {applyLogs.map((entry, i) => (
                <div key={i} className={LEVEL_STYLE[entry.level] ?? 'text-gray-600'}>
                  {new Date(entry.ts).toLocaleTimeString()} {entry.message}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Apply result banner */}
        {applyResult && (
          <div className={[
            'card mb-4 p-3 flex items-center gap-2 text-sm',
            applyResult.success ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50',
          ].join(' ')}>
            {applyResult.success
              ? <CheckCircle className="h-4 w-4 text-green-500 shrink-0" />
              : <XCircle className="h-4 w-4 text-red-500 shrink-0" />
            }
            <span className={applyResult.success ? 'text-green-700' : 'text-red-700'}>
              {applyResult.message}
            </span>
            <button
              onClick={() => setApplyResult(null)}
              className="ml-auto text-xs text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="card p-4 animate-pulse">
                <div className="h-4 bg-gray-200 rounded w-1/2 mb-2" />
                <div className="h-3 bg-gray-100 rounded w-1/3" />
              </div>
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className="card p-10 text-center">
            <p className="text-sm text-gray-400 italic">
              {tab === 'failed' ? 'No failed applies right now.'
                : tab === 'dismissed' ? 'No dismissed jobs.'
                : 'No jobs in queue. Run a scan to find matches.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-gray-500">
              {jobs.length} job{jobs.length !== 1 ? 's' : ''} {tab === 'failed' ? 'failed' : tab === 'dismissed' ? 'dismissed' : 'waiting'}
            </p>
            {jobs.map(job => (
              <div key={job.id} className="card overflow-hidden">
                <div className="p-4">
                  <div className="flex items-start gap-3">
                    {/* Match score badge */}
                    <span className={['text-xs font-bold px-2.5 py-1 rounded-lg shrink-0 mt-0.5', scoreColor(job.match_score)].join(' ')}>
                      {formatScore(job.match_score)}
                    </span>

                    {/* Job info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <a
                            href={job.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sm font-semibold text-brand-700 hover:underline leading-tight"
                          >
                            {job.title}
                          </a>
                          <p className="text-xs text-gray-500 mt-0.5">{job.company} · {job.location || 'Location not specified'}</p>
                        </div>
                        <span className="text-xs text-gray-400 shrink-0">{timeAgo(job.scanned_at)}</span>
                      </div>

                      {/* Failure reason */}
                      {tab === 'failed' && job.failure_reason && (
                        <div className="flex items-start gap-1.5 mt-2 text-xs text-red-700 bg-red-50 rounded-lg px-2.5 py-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{job.failure_reason}</span>
                        </div>
                      )}

                      {/* Match reasons */}
                      {tab === 'queued' && job.match_reasons?.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {job.match_reasons.map((r, i) => (
                            <span key={i} className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">{r}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100">
                    {tab === 'failed' ? (
                      <button
                        onClick={() => restoreToQueue(job)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
                      >
                        <RotateCcw className="h-3 w-3" /> Retry
                      </button>
                    ) : tab === 'dismissed' ? (
                      <button
                        onClick={() => restoreToQueue(job)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
                      >
                        <RotateCcw className="h-3 w-3" /> Restore to queue
                      </button>
                    ) : (
                      <button
                        onClick={() => apply(job)}
                        disabled={applying !== null}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60 transition-colors"
                      >
                        {applying === job.id
                          ? <><Loader2 className="h-3 w-3 animate-spin" /> Applying...</>
                          : '✓ Apply'
                        }
                      </button>
                    )}
                    {tab !== 'dismissed' && (
                      <button
                        onClick={() => dismiss(job)}
                        disabled={applying !== null}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-60 transition-colors"
                      >
                        Dismiss
                      </button>
                    )}
                    <button
                      onClick={() => setExpanded(expanded === job.id ? null : job.id)}
                      className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                      title="Toggle description"
                    >
                      {expanded === job.id ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {/* Expanded description */}
                {expanded === job.id && job.description && (
                  <div className="px-4 pb-4 pt-2 border-t border-gray-100 bg-gray-50">
                    <p className="text-xs text-gray-600 whitespace-pre-line leading-relaxed max-h-48 overflow-y-auto">
                      {job.description}
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
