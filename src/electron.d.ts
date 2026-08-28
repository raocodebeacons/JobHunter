export interface ScanLogEntry {
  level: 'info' | 'warn' | 'error'
  message: string
  ts: string
  phase?: 'fetch' | 'apply'
}

export interface JobFilters {
  status?: string
  platform?: string
  page?: number
  size?: number
}

export interface DashboardStats {
  totalScanned: number
  inQueue: number
  appliedToday: number
  appliedTotal: number
  dismissed: number
  failed: number
  botStatus: 'idle' | 'scanning' | 'applying'
  dailyApplyLimit: number
}

export interface ActivityLogEntry {
  id?: number
  platform?: string
  level: 'info' | 'warn' | 'error'
  message: string
  created_at: string
  phase?: 'fetch' | 'apply'
}

export interface AppliedPerDay {
  date: string
  count: number
}

export interface AutoApplyStatus {
  running: boolean
  nextRunAt: string | null
}

export interface PlatformStatus {
  connected: boolean
}

export interface CurrentUser {
  id: number
  fullName: string
  email: string
}

declare global {
  interface Window {
    electronAPI: {
      getVersion: () => Promise<string>

      login:          (email: string, password: string) => Promise<{ success: boolean; error?: string; user?: CurrentUser }>
      logout:         () => Promise<{ success: boolean }>
      getCurrentUser: () => Promise<CurrentUser | null>

      getProfile:        () => Promise<unknown>
      saveProfile:       (data: unknown) => Promise<void>
      uploadResume:      () => Promise<string | null>
      uploadCoverLetter: () => Promise<string | null>

      connectPlatform:    (platformId: string) => Promise<{ success?: boolean; error?: string }>
      disconnectPlatform: (platformId: string) => Promise<{ success: boolean }>
      getPlatformStatus:  (platformId: string) => Promise<PlatformStatus>

      startScan: (platformId: string) => Promise<{ success?: boolean; error?: string; total?: number; new?: number; skipped?: number }>
      stopScan:  () => Promise<void>
      onScanLog:    (cb: (entry: ScanLogEntry) => void) => () => void
      onScanStatus: (cb: (status: string) => void) => () => void

      listJobs:    (filters?: JobFilters) => Promise<unknown[]>
      applyJob:    (jobId: number, opts?: { headed?: boolean }) => Promise<{ success?: boolean; error?: string }>
      dismissJob:  (jobId: number) => Promise<{ success: boolean }>
      dismissAllByStatus: (status: 'queued' | 'failed') => Promise<{ success: boolean; count?: number; error?: string }>
      retryJob:    (jobId: number) => Promise<{ success: boolean }>
      resetJobs:   () => Promise<{ success: boolean; count: number }>
      restoreAllDismissed: () => Promise<{ success: boolean; count: number }>
      listHistory: (filters?: JobFilters) => Promise<unknown[]>

      getStats:          () => Promise<DashboardStats>
      getRecentActivity: () => Promise<ActivityLogEntry[]>
      getAppliedPerDay:  () => Promise<AppliedPerDay[]>

      startAutoApply:     () => Promise<{ success: boolean }>
      stopAutoApply:      () => Promise<{ success: boolean }>
      getAutoApplyStatus: () => Promise<AutoApplyStatus>
      runAutoApplyOnce:   () => Promise<{ success?: boolean; error?: string }>
    }
  }
}
