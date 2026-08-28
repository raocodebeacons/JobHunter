import type { Page } from 'playwright'
import type { UserProfile, ScannedJob, LogFn } from '../base.js'
import { AsyncQueue, DONE } from '../../lib/asyncQueue.js'

// Dice may update their selectors between redesigns — try these in order
const CARD_SELECTORS = [
  '[data-testid="job-card"]',
  '[data-cy="search-card"]',
  'dhi-search-card',
  'article.card',
  '[class*="search-card"]',
]

const DESCRIPTION_SELECTOR = '[class*="jobDescription"], [data-cy="jobDescriptionHtml"], .job-description'

// No real cap — the scan loop stops naturally once a page comes back with
// zero cards (i.e. past the last real page). This is just a safety ceiling
// against a runaway loop if Dice's "no more results" signal ever changes.
const MAX_PAGES_PER_QUERY = 50
const DETAIL_FETCH_CONCURRENCY = 8

// We only ever read textContent off these pages — images/fonts/stylesheets/media
// are pure dead weight that slow down every single-job navigation for no benefit.
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'font', 'media', 'stylesheet'])

async function blockHeavyResources(page: Page): Promise<void> {
  await page.route('**/*', route => {
    if (BLOCKED_RESOURCE_TYPES.has(route.request().resourceType())) return route.abort()
    return route.continue()
  })
}

export class DiceScanner {
  private cancelled = false
  private detailQueue: AsyncQueue<ScannedJob> | null = null

  constructor(private page: Page, private log: LogFn) {}

  cancel() {
    this.cancelled = true
    this.detailQueue?.cancel()
  }

  private async evalText(root: { $eval: Page['$eval'] }, selector: string): Promise<string> {
    try {
      return await root.$eval(selector, el => el.textContent?.trim() ?? '')
    } catch {
      return ''
    }
  }

  private buildLocation(profile: UserProfile): string {
    if (profile.remote_preference === 'remote') return 'Remote'
    // "any" means no location constraint at all — searching the user's city here
    // would silently exclude remote postings and jobs everywhere else.
    if (profile.remote_preference === 'any') return ''
    return profile.location || ''
  }

  /**
   * Scans every query/page, streaming each job to `onJobReady` as soon as its full
   * detail (description, etc.) is fetched — instead of waiting for the whole scan to
   * finish. Search-result pages are walked sequentially (single page, same as before);
   * a fixed pool of workers fetches details concurrently off a shared queue that the
   * search loop feeds as cards are found, so detail-fetching for page 1 overlaps with
   * paginating into page 2, 3, etc. The full array is still returned at the end for
   * callers that don't need the streaming callback.
   */
  async scan(profile: UserProfile, onJobReady?: (job: ScannedJob) => void | Promise<void>): Promise<ScannedJob[]> {
    const titles = profile.job_titles && profile.job_titles.length > 0
      ? profile.job_titles
      : ['software engineer']

    const location = this.buildLocation(profile)
    const allJobs: ScannedJob[] = []
    const seen = new Set<string>()

    await blockHeavyResources(this.page)

    const detailQueue = new AsyncQueue<ScannedJob>()
    this.detailQueue = detailQueue
    // Workers start pulling immediately — detail-fetching for page 1's cards overlaps
    // with the search loop below paginating into page 2, 3, etc.
    const workersDone = this.runDetailWorkers(detailQueue, onJobReady)

    for (const title of titles) {
      if (this.cancelled) break
      this.log('info', `Searching: "${title}"${location ? ` · ${location}` : ' · any location'}`)
      await this.searchOneQuery(title, location, seen, allJobs, detailQueue)
    }

    if (this.cancelled) detailQueue.cancel()
    else detailQueue.close()

    this.log('info', `Search complete — ${allJobs.length} job link(s) found, finishing any remaining detail fetches...`)
    await workersDone

    return allJobs
  }

  private async searchOneQuery(
    query: string,
    location: string,
    seen: Set<string>,
    allJobs: ScannedJob[],
    detailQueue: AsyncQueue<ScannedJob>,
  ): Promise<void> {
    const searchUrl = new URL('https://www.dice.com/jobs')
    searchUrl.searchParams.set('q', query)
    if (location) searchUrl.searchParams.set('location', location)
    searchUrl.searchParams.set('filters.easyApply', 'true')
    searchUrl.searchParams.set('filters.postedDate', 'ONE')
    searchUrl.searchParams.set('pageSize', '20')

    const enqueue = (job: ScannedJob) => {
      allJobs.push(job)
      detailQueue.push(job)
    }

    for (let pageNum = 1; pageNum <= MAX_PAGES_PER_QUERY; pageNum++) {
      if (this.cancelled) break

      searchUrl.searchParams.set('page', String(pageNum))
      await this.page.goto(searchUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 })
      await this.page.waitForSelector(CARD_SELECTORS.join(', '), { timeout: 8000 }).catch(() => {})

      this.log('info', `Scanning page ${pageNum} — ${searchUrl.toString()}`)

      // Detect which card selector Dice is using right now
      let cardSelector: string | null = null
      for (const sel of CARD_SELECTORS) {
        const count = await this.page.$$(sel).then(els => els.length).catch(() => 0)
        if (count > 0) {
          cardSelector = sel
          this.log('info', `Card selector: ${sel} (${count} cards)`)
          break
        }
      }

      if (cardSelector) {
        // --- Structured card extraction ---
        const cards = await this.page.$$(cardSelector)
        if (cards.length === 0) break // past the last page

        for (const card of cards) {
          if (this.cancelled) break
          try {
            // Title — try several attributes Dice has used
            const title =
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, '[data-testid="job-search-job-detail-link"]')) ||
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, '[data-cy="card-title"]')) ||
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, 'h5')) ||
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, 'a[href*="/job-detail/"]'))

            // Company
            const company =
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, '[data-testid="job-card-company-name"]')) ||
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, '[data-cy="employer-name"]')) ||
              ''

            // Location — no dedicated test-id; card shows "City, State • posted-time"
            const locationRaw =
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, 'p.text-zinc-600')) ||
              (await this.evalText(card as unknown as { $eval: Page['$eval'] }, '[data-cy="search-result-location"]'))
            const locationText = locationRaw.split(' • ')[0]?.trim() ?? ''

            // Job link
            const link = await card
              .$eval('a[data-testid="job-search-job-detail-link"], a[href*="/job-detail/"]', el => (el as HTMLAnchorElement).href)
              .catch(() => '')

            if (!link) continue
            const idMatch = link.match(/\/job-detail\/([^/?#]+)/)
            const externalId = idMatch?.[1] ?? ''
            if (!externalId || seen.has(externalId)) continue
            seen.add(externalId)

            const jobTitle = title || 'Unknown'
            this.log('info', `  · ${jobTitle} @ ${company || 'Unknown'}`)
            enqueue({ external_id: externalId, title: jobTitle, company, location: locationText, description: '', url: link })
          } catch (err) {
            this.log('warn', `Card parse error: ${(err as Error).message}`)
          }
        }
      } else {
        // --- Fallback: scrape any /job-detail/ links on the page ---
        const jobLinks = await this.page.$$eval(
          'a[href*="/job-detail/"]',
          (links: Element[]) => (links as HTMLAnchorElement[]).map(a => ({
            href: a.href,
            text: a.textContent?.trim() ?? '',
          }))
        ).catch(() => [] as { href: string; text: string }[])

        if (jobLinks.length === 0) {
          const pageTitle = await this.page.title().catch(() => '')
          this.log('warn', `No job cards found on page ${pageNum} (title: "${pageTitle}") — stopping`)
          break
        }

        this.log('info', `Fallback link scan found ${jobLinks.length} job links on page ${pageNum}`)
        for (const link of jobLinks) {
          const idMatch = link.href.match(/\/job-detail\/([^/?#]+)/)
          const externalId = idMatch?.[1] ?? ''
          if (!externalId || seen.has(externalId)) continue
          seen.add(externalId)
          enqueue({
            external_id: externalId,
            title: link.text || 'Unknown',
            company: '',
            location: '',
            description: '',
            url: link.href,
          })
        }
      }
    }
  }

  /** Fixed pool of workers pulling from `queue`, each on its own tab, until the queue closes. */
  private async runDetailWorkers(
    queue: AsyncQueue<ScannedJob>,
    onJobReady: ((job: ScannedJob) => void | Promise<void>) | undefined,
    concurrency = DETAIL_FETCH_CONCURRENCY,
  ): Promise<void> {
    const context = this.page.context()

    const worker = async () => {
      const page = await context.newPage()
      await blockHeavyResources(page)
      try {
        while (!this.cancelled) {
          const job = await queue.next()
          if (job === DONE) break
          await this.fetchJobDetail(page, job)
          await onJobReady?.(job)
        }
      } finally {
        await page.close().catch(() => {})
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()))
  }

  private async fetchJobDetail(page: Page, job: ScannedJob): Promise<void> {
    try {
      await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 15000 })
      await page.waitForSelector(DESCRIPTION_SELECTOR, { timeout: 6000 }).catch(() => {})

      // Enrich missing fields from detail page
      if (!job.title || job.title === 'Unknown') {
        job.title = await page
          .$eval('[data-cy="jobTitle"], h1.title, h1', el => el.textContent?.trim() ?? '')
          .catch(() => job.title)
      }
      if (!job.company) {
        job.company = await page
          .$eval('[data-cy="employerName"] a, [data-cy="company-name"] a, .employer-name a', el => el.textContent?.trim() ?? '')
          .catch(() => '')
      }
      if (!job.location) {
        job.location = await page
          .$eval('[data-cy="locationText"], [data-cy="location"]', el => el.textContent?.trim() ?? '')
          .catch(() => '')
      }

      job.description = await page
        .$eval(DESCRIPTION_SELECTOR, el => el.textContent?.slice(0, 3000) ?? '')
        .catch(() => '')
    } catch (err) {
      this.log('warn', `Could not load detail for "${job.title}": ${(err as Error).message}`)
    }
  }
}
