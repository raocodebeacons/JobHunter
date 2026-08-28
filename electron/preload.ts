import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electronAPI', {
  getVersion: () => ipcRenderer.invoke('app:version'),

  // Auth
  login:          (email: string, password: string) => ipcRenderer.invoke('auth:login', email, password),
  logout:         ()                                => ipcRenderer.invoke('auth:logout'),
  getCurrentUser: ()                                => ipcRenderer.invoke('auth:me'),

  // Profile
  getProfile:        ()       => ipcRenderer.invoke('profile:get'),
  saveProfile:       (data: unknown) => ipcRenderer.invoke('profile:save', data),
  uploadResume:      ()       => ipcRenderer.invoke('profile:upload-resume'),
  uploadCoverLetter: ()       => ipcRenderer.invoke('profile:upload-cover-letter'),

  // Platform connections (session-based, no credentials stored)
  connectPlatform:    (platformId: string) => ipcRenderer.invoke('platform:connect', platformId),
  disconnectPlatform: (platformId: string) => ipcRenderer.invoke('platform:disconnect', platformId),
  getPlatformStatus:  (platformId: string) => ipcRenderer.invoke('platform:status', platformId),

  // Scan
  startScan: (platformId: string) => ipcRenderer.invoke('scan:start', platformId),
  stopScan:  ()                   => ipcRenderer.invoke('scan:stop'),
  onScanLog: (cb: (entry: { level: string; message: string; ts: string }) => void) => {
    ipcRenderer.on('scan:log', (_e, entry) => cb(entry))
    return () => ipcRenderer.removeAllListeners('scan:log')
  },
  onScanStatus: (cb: (status: string) => void) => {
    ipcRenderer.on('scan:status', (_e, status) => cb(status))
    return () => ipcRenderer.removeAllListeners('scan:status')
  },

  // Jobs
  listJobs:   (filters?: unknown) => ipcRenderer.invoke('jobs:list', filters),
  applyJob:   (jobId: number, opts?: { headed?: boolean }) => ipcRenderer.invoke('jobs:apply', jobId, opts),
  dismissJob:    (jobId: number)  => ipcRenderer.invoke('jobs:dismiss', jobId),
  dismissAllByStatus: (status: 'queued' | 'failed') => ipcRenderer.invoke('jobs:dismiss-all', { status }),
  retryJob:   (jobId: number)     => ipcRenderer.invoke('jobs:retry', jobId),
  resetJobs:  ()                  => ipcRenderer.invoke('jobs:reset'),
  restoreAllDismissed: ()         => ipcRenderer.invoke('jobs:restore-dismissed'),
  listHistory:(filters?: unknown) => ipcRenderer.invoke('jobs:history', filters),

  // Dashboard
  getStats:         () => ipcRenderer.invoke('dashboard:stats'),
  getRecentActivity:() => ipcRenderer.invoke('dashboard:logs'),
  getAppliedPerDay: () => ipcRenderer.invoke('dashboard:appliedPerDay'),

  // Auto-apply
  startAutoApply: () => ipcRenderer.invoke('autoapply:start'),
  stopAutoApply:  () => ipcRenderer.invoke('autoapply:stop'),
  getAutoApplyStatus: () => ipcRenderer.invoke('autoapply:status'),
  runAutoApplyOnce:   () => ipcRenderer.invoke('autoapply:run-once'),
})
