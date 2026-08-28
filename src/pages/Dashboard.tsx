import React, { useEffect, useState } from 'react'
import { Topbar } from '../components/layout/Topbar'
import { Search, ListChecks, CheckCircle, FileText, XCircle, AlertTriangle, Loader2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { AppliedChart } from '../components/ui/AppliedChart'
import type { DashboardStats, ActivityLogEntry, AppliedPerDay, ScanLogEntry } from '../electron.d'

const STATUS_DOT: Record<string, string> = {
  idle:     'bg-gray-300',
  scanning: 'bg-blue-500 animate-pulse',
  applying: 'bg-green-500 animate-pulse',
}

const LEVEL_BADGE: Record<string, string> = {
  info:  'bg-blue-100 text-blue-700',
  warn:  'bg-yellow-100 text-yellow-700',
  error: 'bg-red-100 text-red-700',
}

export default function Dashboard() {
  const navigate = useNavigate()
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [botStatus, setBotStatus] = useState<string>('idle')
  const [activity, setActivity] = useState<ActivityLogEntry[]>([])
  const [appliedPerDay, setAppliedPerDay] = useState<AppliedPerDay[]>([])

  useEffect(() => {
    const load = async () => {
      const [s, logs, perDay] = await Promise.all([
        window.electronAPI.getStats(),
        window.electronAPI.getRecentActivity(),
        window.electronAPI.getAppliedPerDay(),
      ])
      setStats(s)
      setBotStatus(s.botStatus)
      setActivity(logs)
      setAppliedPerDay(perDay)
    }
    load()

    const unsubStatus = window.electronAPI.onScanStatus(s => setBotStatus(s))
    // Live-append as the auto-apply cycle (or a manual scan/apply) runs, so this
    // page reflects activity in real time without needing to be the active tab.
    const unsubLog = window.electronAPI.onScanLog((entry: ScanLogEntry) => {
      setActivity(prev => [...prev.slice(-49), { ...entry, created_at: entry.ts }])
    })
    return () => { unsubStatus(); unsubLog() }
  }, [])

  const cards = stats ? [
    { label: 'Total Scanned',  value: stats.totalScanned,  icon: <Search className="h-5 w-5" />,       color: 'text-blue-600',   bg: 'bg-blue-100' },
    { label: 'In Queue',       value: stats.inQueue,       icon: <ListChecks className="h-5 w-5" />,    color: 'text-yellow-600', bg: 'bg-yellow-100' },
    { label: 'Applied Today',  value: stats.appliedToday,  icon: <CheckCircle className="h-5 w-5" />,   color: 'text-green-600',  bg: 'bg-green-100' },
    { label: 'Applied Total',  value: stats.appliedTotal,  icon: <FileText className="h-5 w-5" />,      color: 'text-brand-600',  bg: 'bg-brand-100' },
    { label: 'Failed',         value: stats.failed,        icon: <AlertTriangle className="h-5 w-5" />, color: 'text-red-600',    bg: 'bg-red-100' },
    { label: 'Dismissed',      value: stats.dismissed,     icon: <XCircle className="h-5 w-5" />,       color: 'text-gray-500',   bg: 'bg-gray-100' },
  ] : []

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Topbar
        title="Dashboard"
        actions={
          <button
            onClick={() => navigate('/scan')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
          >
            <Search className="h-4 w-4" />
            Apply to Jobs
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Bot status */}
        <div className="card p-4 flex items-center gap-3">
          <span className={['h-2.5 w-2.5 rounded-full shrink-0', STATUS_DOT[botStatus] || STATUS_DOT.idle].join(' ')} />
          <p className="text-sm text-gray-500">
            Bot status: <span className="font-medium text-gray-700 capitalize">{botStatus}</span>
          </p>
        </div>

        {/* Stat cards */}
        {!stats ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 text-brand-600 animate-spin" />
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            {cards.map(card => (
              <div key={card.label} className="card p-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-medium text-gray-500">{card.label}</p>
                  <div className={['rounded-lg p-2', card.bg].join(' ')}>
                    <span className={card.color}>{card.icon}</span>
                  </div>
                </div>
                <p className="text-3xl font-bold text-gray-900">{card.value}</p>
              </div>
            ))}
          </div>
        )}

        {/* Applied per day */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-gray-900 mb-4">Applied — last 14 days</h3>
          <AppliedChart data={appliedPerDay} />
        </div>

        {/* Activity feed */}
        <div className="card">
          <div className="px-5 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-900">Recent Activity</h3>
          </div>
          {activity.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-gray-400 italic">
              No activity yet. Run a scan to get started.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-gray-50">
              {[...activity].reverse().map((entry, i) => (
                <div key={entry.id ?? i} className="px-5 py-2.5 flex items-start gap-3 text-sm">
                  <span className={['text-[10px] font-bold px-1.5 py-0.5 rounded uppercase shrink-0 mt-0.5', LEVEL_BADGE[entry.level]].join(' ')}>
                    {entry.level}
                  </span>
                  <span className="text-gray-700 flex-1 min-w-0 break-words">{entry.message}</span>
                  <span className="text-xs text-gray-400 shrink-0">
                    {new Date(entry.created_at).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
