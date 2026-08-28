import { ipcMain, app } from 'electron'
import { chromium } from 'playwright'
import { join } from 'path'
import { existsSync, mkdirSync, unlinkSync, rmSync, readFileSync } from 'fs'
import { getBundledExecutablePath } from '../lib/bundled-chromium.js'

const LOGIN_URLS: Record<string, string> = {
  dice: 'https://www.dice.com/dashboard/login',
}

// Auth cookie names that confirm a real logged-in session per platform
const AUTH_COOKIES: Record<string, string[]> = {
  dice: ['OIDC', 'access_token', 'id_token', 'dice_access_token', 'user_session'],
}

function sessionPath(platformId: string) {
  return join(app.getPath('userData'), 'sessions', `${platformId}.json`)
}

function sessionDir() {
  return join(app.getPath('userData'), 'sessions')
}

// Persistent Chrome profile per platform — accumulates real browser history/cookies
function chromeProfileDir(platformId: string) {
  return join(app.getPath('userData'), 'chrome-profiles', platformId)
}

export function registerPlatformsIpc() {
  /** Open a visible browser so the user can log in any way they like */
  ipcMain.handle('platform:connect', async (_, platformId: string) => {
    const loginUrl = LOGIN_URLS[platformId]
    if (!loginUrl) return { error: `Unknown platform: ${platformId}` }

    const profileDir = chromeProfileDir(platformId)
    mkdirSync(profileDir, { recursive: true })

    let context
    try {
      // launchPersistentContext creates a real Chrome profile directory on disk.
      // This looks like a genuine user browser to Google OAuth, unlike an ephemeral
      // CDP-attached context which gets rejected as "not secure".
      // channel:'chrome' uses the user's actual Chrome binary for extra trust.
      context = await chromium.launchPersistentContext(profileDir, {
        headless: false,
        channel: 'chrome',
        args: [
          '--window-size=1100,700',
          '--disable-blink-features=AutomationControlled',
        ],
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        viewport: { width: 1100, height: 700 },
      }).catch(() =>
        // Fallback: Playwright's Chromium persistent context
        chromium.launchPersistentContext(profileDir, {
          headless: false,
          executablePath: getBundledExecutablePath('chromium'),
          args: [
            '--window-size=1100,700',
            '--disable-blink-features=AutomationControlled',
            '--no-sandbox',
          ],
        })
      )

      // Hide the webdriver flag on every page load
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
      })

      const page = context.pages()[0] ?? await context.newPage()
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 15000 })

      // Wait until we're on dice.com and NOT on any login/auth page.
      // We intentionally don't require a specific post-login path because Dice
      // can redirect to dice.com/, dice.com/home, or other pages depending on the flow.
      await page.waitForFunction(
        () => {
          const url = window.location.href
          const isOnDice = url.includes('dice.com')
          const isLoginOrOAuth =
            url.includes('/login') ||
            url.includes('/signup') ||
            url.includes('accounts.google.com') ||
            url.includes('amazoncognito.com') ||
            url.includes('/auth/')
          return isOnDice && !isLoginOrOAuth
        },
        { timeout: 180000, polling: 1000 }
      )

      // Let post-login cookies settle
      await page.waitForTimeout(2000)

      // Export session to JSON — used by the headless scanner and status check
      mkdirSync(sessionDir(), { recursive: true })
      await context.storageState({ path: sessionPath(platformId) })
      await context.close()

      return { success: true }

    } catch (err) {
      await context?.close().catch(() => {})
      const msg = (err as Error).message
      if (msg.includes('Timeout')) {
        return { error: 'Login timed out — please try again and complete the sign-in within 3 minutes' }
      }
      return { error: msg }
    }
  })

  /** Check whether a saved (and non-expired) session exists */
  ipcMain.handle('platform:status', (_, platformId: string) => {
    const path = sessionPath(platformId)
    if (!existsSync(path)) return { connected: false }

    try {
      const state = JSON.parse(readFileSync(path, 'utf-8')) as {
        cookies: Array<{ name: string; domain: string; expires?: number }>
      }
      const now = Date.now() / 1000
      const authNames = AUTH_COOKIES[platformId] ?? []

      const valid = state.cookies?.some(c => {
        const isDiceDomain = c.domain.includes('dice.com')
        const isAuthCookie = authNames.some(n => c.name.toLowerCase().includes(n.toLowerCase()))
        const notExpired = !c.expires || c.expires === -1 || c.expires > now
        return isDiceDomain && isAuthCookie && notExpired
      })

      return { connected: !!valid }
    } catch {
      return { connected: false }
    }
  })

  /** Remove the saved session and Chrome profile so next connect starts fresh */
  ipcMain.handle('platform:disconnect', (_, platformId: string) => {
    const path = sessionPath(platformId)
    if (existsSync(path)) unlinkSync(path)

    const dir = chromeProfileDir(platformId)
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })

    return { success: true }
  })
}
