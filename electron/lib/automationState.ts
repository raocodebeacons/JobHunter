import { BrowserWindow } from 'electron'

export type BotStatus = 'idle' | 'scanning' | 'applying'

// Shared "is Playwright already doing something" guard. Manual scan, manual apply,
// and the auto-apply scheduler all check/set this so two of them can never launch
// browsers concurrently — the main reason (besides simplicity) is memory/CPU: this
// app is meant to run one Chromium instance at a time, not several stacked up.
let busy = false
let currentStatus: BotStatus = 'idle'

export function isAutomationBusy(): boolean {
  return busy
}

export function setAutomationBusy(value: boolean): void {
  busy = value
}

export function getBotStatus(): BotStatus {
  return currentStatus
}

/**
 * Sets the current status and broadcasts it, in one place — so a page opened (or
 * reopened) after a cycle already started can read the real current state via
 * getBotStatus() instead of defaulting to "idle" until the next event happens to fire.
 */
export function setBotStatus(status: BotStatus): void {
  currentStatus = status
  BrowserWindow.getAllWindows()[0]?.webContents.send('scan:status', status)
}
