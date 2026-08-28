import { app } from 'electron'
import { join } from 'path'

const REVISION = '1234'

/**
 * Absolute path to the Chromium binary bundled into resources/chromium
 * (see scripts/prepare-chromium.sh, electron-builder.js extraResources).
 *
 * Returns undefined outside a packaged build — Playwright falls back to
 * whatever's installed locally via `npx playwright install`, matching dev.
 *
 * PLAYWRIGHT_BROWSERS_PATH alone isn't reliable here: playwright-core resolves
 * its browsers directory once, eagerly, at module-load time, and since
 * 'playwright' is bundled as an external require, the bundler hoists that
 * require above any of our own runtime code — so passing executablePath
 * explicitly to every launch() call is the only path that's actually safe.
 */
export function getBundledExecutablePath(variant: 'chromium' | 'chromium_headless_shell'): string | undefined {
  if (!app.isPackaged) return undefined

  const base = join(process.resourcesPath, 'chromium', `${variant}-${REVISION}`)

  if (process.platform === 'darwin') {
    const archDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
    return variant === 'chromium'
      ? join(base, `chrome-${archDir}`, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing')
      : join(base, `chrome-headless-shell-${archDir}`, 'chrome-headless-shell')
  }

  if (process.platform === 'win32') {
    return variant === 'chromium'
      ? join(base, 'chrome-win64', 'chrome.exe')
      : join(base, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe')
  }

  return undefined
}
