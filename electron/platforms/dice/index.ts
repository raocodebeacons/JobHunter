import { chromium, Browser, Page, BrowserContext } from 'playwright'
import { app } from 'electron'
import { join } from 'path'
import { existsSync } from 'fs'
import { JobPlatform, UserProfile, ScannedJob } from '../base.js'
import { DiceScanner } from './scanner.js'
import { DiceApplicator } from './applicator.js'
import { getBundledExecutablePath } from '../../lib/bundled-chromium.js'

export class DicePlatform extends JobPlatform {
  readonly id = 'dice'
  readonly name = 'Dice'
  readonly loginUrl = 'https://www.dice.com/dashboard/login'

  private browser: Browser | null = null
  private context: BrowserContext | null = null
  private page: Page | null = null
  private scanner: DiceScanner | null = null

  private get sessionPath() {
    return join(app.getPath('userData'), 'sessions', 'dice.json')
  }

  async connect(opts?: { headed?: boolean }): Promise<void> {
    if (!existsSync(this.sessionPath)) {
      throw new Error('No Dice session found — connect your account in Profile first')
    }

    const headed = opts?.headed ?? false
    this.log('info', 'Loading saved Dice session...')
    this.browser = await chromium.launch({
      headless: !headed,
      slowMo: headed ? 400 : undefined,
      executablePath: getBundledExecutablePath(headed ? 'chromium' : 'chromium_headless_shell'),
    })
    this.context = await this.browser.newContext({
      storageState: this.sessionPath,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 900 },
    })
    this.page = await this.context.newPage()

    // Verify the session is still valid by navigating to the jobs page
    // (less likely to redirect than /dashboard which has sub-routes)
    await this.page.goto('https://www.dice.com/jobs', {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    })

    const url = this.page.url()
    if (url.includes('/login') || url.includes('/auth') || url.includes('/signup')) {
      await this.close()
      throw new Error('Dice session expired — reconnect your account in Profile')
    }

    this.log('info', 'Session loaded — logged in to Dice')
  }

  async scan(profile: UserProfile, onJobReady?: (job: ScannedJob) => void | Promise<void>): Promise<ScannedJob[]> {
    if (!this.page) throw new Error('Not connected — call connect() first')
    this.scanner = new DiceScanner(this.page, (lvl, msg) => this.log(lvl, msg, 'fetch'))
    return this.scanner.scan(profile, onJobReady)
  }

  cancel(): void {
    this.scanner?.cancel()
  }

  // Opens its own tab, independent of the scan's search-results page — this is what
  // lets an apply run concurrently with an in-progress scan (same browser context/
  // session, separate tab, same pattern the scanner already uses for detail fetching).
  async apply(jobUrl: string, profile: UserProfile): Promise<{ success: boolean; reason?: string }> {
    if (!this.context) throw new Error('Not connected')
    const applyPage = await this.context.newPage()
    try {
      const applicator = new DiceApplicator(applyPage, (lvl, msg) => this.log(lvl, msg, 'apply'))
      return await applicator.apply(jobUrl, profile)
    } finally {
      await applyPage.close().catch(() => {})
    }
  }

  async close(): Promise<void> {
    await this.browser?.close()
    this.browser = null
    this.context = null
    this.page = null
    this.scanner = null
  }
}
