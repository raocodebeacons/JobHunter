import type { Page, Locator } from 'playwright'
import type { UserProfile, LogFn } from '../base.js'
import { basename } from 'path'

// Only specific data-cy attributes — class-name selectors like [class*="success-message"]
// are too broad and fire on resume upload banners on the first wizard step.
const SUCCESS_SELECTORS = [
  '[data-cy="apply-success"]',
  '[data-cy="application-success"]',
]

// Deliberately specific — avoid generic phrases that appear in job description prose
// or in wizard UI elements on early steps ("you've applied to X jobs" in nav, etc.)
const SUCCESS_PHRASES = [
  'application submitted',
  'successfully applied',
  'application has been submitted',
  'thank you for applying',
  'application complete',
  'application updated',
  'application success',
]

/** True if the URL is any kind of auth/login redirect — catches Dice, Cognito, Google OAuth. */
function isAuthRedirect(url: string): boolean {
  return (
    url.includes('/login') ||
    url.includes('/signin') ||
    url.includes('amazoncognito.com') ||
    url.includes('accounts.google.com') ||
    url.includes('/oauth') ||
    url.includes('/auth/')
  )
}

/** True if we are actually on the Dice wizard (not the login redirect that embeds the wizard URL in its query string). */
function isWizardUrl(url: string): boolean {
  // Match only the wizard itself — not /wizard/success or other sub-paths.
  // Strip query string before testing so ?return_to=...wizard... doesn't match.
  const path = url.split('?')[0]
  return /dice\.com\/job-applications\/[^/]+\/wizard\/?$/.test(path)
}

/**
 * Returns a description of what triggered success, or null.
 * - wizardStarted: set only when isWizardUrl() was true — prevents early firing
 * - stepsAdvanced: body-text check skipped until > 0 (wizard landing page has nav text like
 *   "you've applied to X jobs" that would otherwise match)
 */
async function findSuccess(
  page: Page,
  wizardStarted: boolean,
  stepsAdvanced: number,
): Promise<string | null> {
  if (!wizardStarted) return null

  // Specific data-cy success elements
  for (const sel of SUCCESS_SELECTORS) {
    if (await page.$(sel).catch(() => null)) return `selector:${sel}`
  }

  // Body text — suppressed on step 1 to avoid matching wizard header/nav phrases
  if (stepsAdvanced > 0) {
    try {
      const bodyText = await page.$eval('body', el => el.innerText.toLowerCase())
      const matched = SUCCESS_PHRASES.find(p => bodyText.includes(p))
      if (matched) return `phrase:"${matched}"`
    } catch { /* ignore */ }
  }

  // URL leaving /wizard is the clearest post-submit signal —
  // but NOT if we've been redirected to an auth/login page
  try {
    const url = page.url()
    if (!isWizardUrl(url) && !isAuthRedirect(url)) {
      return `url-left-wizard:${url.slice(0, 80)}`
    }
  } catch { /* ignore */ }

  return null
}

export class DiceApplicator {
  constructor(private page: Page, private log: LogFn) {}

  async apply(jobUrl: string, profile: UserProfile): Promise<{ success: boolean; reason?: string }> {
    try {
      this.log('info', `Navigating to job page...`)
      await this.page.goto(jobUrl, { waitUntil: 'domcontentloaded', timeout: 20000 })
      await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})

      // Find the Easy Apply / Continue Application button
      const applyBtn =
        await this.page.$('[data-cy="applyButton"]') ??
        await this.page.$('[data-cy="apply-button"]') ??
        await this.page.$('button:has-text("Easy Apply")') ??
        await this.page.$('a:has-text("Easy Apply")') ??
        await this.page.$('button:has-text("Continue Application")') ??
        await this.page.$('a:has-text("Continue Application")') ??
        await this.page.$('button:has-text("Apply Now")') ??
        await this.page.$('a:has-text("Apply Now")')

      if (!applyBtn) {
        const btns = await this.page
          .$$eval('button', els => els.map(e => e.textContent?.trim()).filter(Boolean))
          .catch(() => [] as string[])
        this.log('warn', `Easy Apply not found. Page buttons: ${btns.slice(0, 8).join(' | ')}`)
        return { success: false, reason: 'Easy Apply button not found on this job page' }
      }

      const btnLabel = await applyBtn.textContent().catch(() => '')
      this.log('info', `Clicking "${btnLabel?.trim()}"...`)

      // Easy Apply may open a new tab — capture it if it does
      const [popup] = await Promise.all([
        this.page.context().waitForEvent('page', { timeout: 3000 }).catch(() => null),
        applyBtn.click(),
      ])

      const activePage: Page = popup ?? this.page
      if (popup) {
        await popup.waitForLoadState('domcontentloaded', { timeout: 10000 })
        this.log('info', 'Application opened in new tab')
      } else {
        // Wizard opened in the same tab — wait for it to navigate to /wizard
        // before starting the loop (prevents URL check firing on job-detail URL)
        await this.page.waitForURL('**job-applications**', { timeout: 10000 }).catch(() => {})
        await this.page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {})
      }

      // Walk the multi-step wizard (Dice Easy Apply has Contact → Resume → EEO questions → Submit)
      let wizardStarted = false
      let stepsAdvanced = 0
      let sameStepCount = 0
      let lastStepFingerprint = ''
      for (let step = 1; step <= 50; step++) {
        const currentUrl = activePage.url()

        // Dice redirected to login — session expired mid-flow
        if (isAuthRedirect(currentUrl)) {
          await popup?.close().catch(() => {})
          return { success: false, reason: 'Dice session expired — please reconnect from the Platforms page and try again' }
        }

        // Only mark wizard as started when we're on the actual wizard URL
        if (isWizardUrl(currentUrl)) wizardStarted = true

        // Best-effort wait for the page to settle — Dice analytics keep the network busy
        // between steps so this will often time out, which is fine. We do NOT use this
        // as a bail condition; sameStepCount fingerprint detection handles true loops.
        await activePage.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {})

        // Check for success (logs WHY it detected success so false positives are visible)
        const successReason = await findSuccess(activePage, wizardStarted, stepsAdvanced)
        if (successReason) {
          this.log('info', `✓ Application submitted (${successReason})`)
          await popup?.close().catch(() => {})
          return { success: true }
        }

        // Scroll to bottom FIRST so the Submit/Next button is reachable
        await activePage.evaluate(() => {
          const form = document.querySelector('form, [class*="wizard"], [class*="apply"], main')
          const target = (form && form.scrollHeight > form.clientHeight) ? form : document.body
          target.scrollTo(0, target.scrollHeight)
          window.scrollTo(0, document.body.scrollHeight)
        }).catch(() => {})
        await activePage.waitForTimeout(300)

        // Check for Submit BEFORE filling fields. The review page has edit controls
        // for each field; calling fillVisibleFields there would open them and push the
        // page back into edit mode (making it look like step 2 again).
        const submitLocator = activePage.locator(
          'button:has-text("Submit Application"), button:has-text("Submit"), [data-cy="submit-application"], button:has-text("Apply Now")'
        ).first()

        if (await submitLocator.count() > 0) {
          const btnTxt = await submitLocator.textContent().catch(() => 'Submit')
          this.log('info', `Clicking final submit: "${btnTxt?.trim()}"`)
          await submitLocator.click({ force: true })

          // Poll for up to 10 seconds for Dice to confirm or navigate away
          let submitReason: string | null = null
          for (let t = 0; t < 10; t++) {
            await activePage.waitForTimeout(1000)
            // Check for auth redirect (session expired during submit)
            const postUrl = activePage.url()
            if (isAuthRedirect(postUrl)) {
              await popup?.close().catch(() => {})
              return { success: false, reason: 'Dice session expired during submit — please reconnect and try again' }
            }
            submitReason = await findSuccess(activePage, wizardStarted, stepsAdvanced + 1)
            if (submitReason) break
          }
          if (submitReason) {
            this.log('info', `✓ Application submitted (${submitReason})`)
            await popup?.close().catch(() => {})
            return { success: true }
          }

          // No success detected — do NOT assume success; this likely means the wizard
          // has more steps or the submit failed silently
          const postTitle = await activePage.title().catch(() => '')
          const postUrl = activePage.url()
          await popup?.close().catch(() => {})
          return {
            success: false,
            reason: `Submit clicked but no confirmation received. Page: "${postTitle}" — URL: ${postUrl.slice(0, 100)}`,
          }
        }

        // --- Not on review page: fill fields then advance ---

        // Close any open dropdown before filling
        await activePage.keyboard.press('Escape').catch(() => {})
        await activePage.waitForTimeout(200)

        await this.fillVisibleFields(activePage, profile)

        if (profile.resume_path) {
          await this.uploadResume(activePage, profile.resume_path)
        }

        // Log URL + visible inputs for debugging
        this.log('info', `URL: ${activePage.url().split('?')[0]}`)
        const visibleInputs = await activePage
          .$$eval('input:not([type="hidden"]), textarea, select', els =>
            els
              .filter(e => {
                const r = e.getBoundingClientRect()
                return r.width > 0 && r.height > 0
              })
              .map(e => e.getAttribute('placeholder') || e.getAttribute('name') || e.getAttribute('aria-label') || e.tagName)
              .filter(Boolean)
          )
          .catch(() => [] as string[])
        if (visibleInputs.length > 0) {
          this.log('info', `Step fields: ${visibleInputs.join(' | ')}`)
        }

        // Fill employer screening questions (salary, radio groups, etc.) on every wizard step.
        // Returns true if anything was filled — used below to reset stuck-loop detection.
        let customFilledAny = false
        if (wizardStarted) {
          customFilledAny = await this.fillCustomQuestions(activePage, profile)
          // Bail only if there are still empty open-text "Your answer here..." textareas
          // that we couldn't auto-fill (truly unknown questions).
          const stillEmpty = await activePage
            .$$eval('textarea[placeholder*="answer" i]', els =>
              els.filter(e => {
                const r = e.getBoundingClientRect()
                return r.width > 0 && r.height > 0 && !(e as HTMLTextAreaElement).value.trim()
              }).length
            )
            .catch(() => 0)
          if (stillEmpty > 0) {
            this.log('warn', 'Unanswerable open-text employer questions — cannot auto-fill')
            await popup?.close().catch(() => {})
            return {
              success: false,
              reason: 'This job has custom employer screening questions that require manual answers — apply directly on the job page',
            }
          }
        }

        // Log visible buttons
        const visibleBtns = await activePage
          .$$eval('button', els =>
            els
              .filter(e => {
                const r = (e as HTMLElement).getBoundingClientRect()
                return r.width > 0 && r.height > 0
              })
              .map(e => e.textContent?.trim())
              .filter(Boolean)
          )
          .catch(() => [] as string[])
        this.log('info', `Step ${step} buttons: ${visibleBtns.join(' | ')}`)

        // If custom questions were just filled, reset stuck-loop state so the next
        // iteration doesn't count this filled step as "same" (fingerprint is based on
        // field attributes/placeholders, which don't change after fill).
        if (customFilledAny) {
          sameStepCount = 0
          lastStepFingerprint = ''
        }

        // Stuck-loop detection (only when there are visible input fields)
        if (visibleInputs.length > 0) {
          const fingerprint = `${[...visibleInputs].sort().join('|')}::${visibleBtns.join('|')}`
          if (fingerprint === lastStepFingerprint) {
            sameStepCount++
            if (sameStepCount >= 3) {
              await popup?.close().catch(() => {})
              return {
                success: false,
                reason: `Wizard step not advancing after 3 attempts. Fields: [${visibleInputs.join(', ')}]. A required field may be rejecting the value — apply manually.`,
              }
            }
          } else {
            sameStepCount = 0
            lastStepFingerprint = fingerprint
          }
        }

        // Click the wizard navigation button.
        // Priority order matters: "Next" first, then broader labels, then "Update" last.
        // "Update" is also the label Dice uses on the work-auth combobox confirm button —
        // we only fall back to it if no explicit Next/Continue is found.
        const nextLocator = await (async () => {
          for (const text of ['Next', 'Continue', 'Next Step', 'Save & Continue']) {
            const loc = activePage.locator(`button:has-text("${text}"), [role="button"]:has-text("${text}")`).first()
            if (await loc.count() > 0) return loc
          }
          // "Update" last — only if nothing else is found
          const upd = activePage.locator('button:has-text("Update"), [role="button"]:has-text("Update")').first()
          if (await upd.count() > 0) return upd
          return null
        })()

        if (nextLocator) {
          const btnTxt = await nextLocator.textContent().catch(() => 'Next')
          this.log('info', `Step ${step}: clicking "${btnTxt?.trim()}"`)
          // Close any open dropdown first, then click — open dropdowns can block the click
          // even with force:true, and their [role="option"] elements pollute the autocomplete lookup
          await activePage.keyboard.press('Escape').catch(() => {})
          await activePage.waitForTimeout(300)
          await nextLocator.click({ force: true })
          stepsAdvanced++
          await activePage.waitForTimeout(1000)
          await activePage.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {})
          // Log any validation errors so we know why a step didn't advance
          const fieldErrors = await activePage
            .$$eval(
              '[role="alert"]:not([aria-hidden="true"]), [class*="error-message"], [class*="field-error"]',
              els => els
                .map(e => e.textContent?.trim())
                // filter out page-title strings (e.g. "Apply | Dice.com") and empty strings
                .filter((t): t is string => !!t && !t.includes(' | ') && t.length < 200)
            )
            .catch(() => [] as string[])
          if (fieldErrors.length > 0) {
            this.log('warn', `Validation errors after Next: ${fieldErrors.join(' | ')}`)
          }
          continue
        }

        await popup?.close().catch(() => {})
        return {
          success: false,
          reason: `Step ${step}: no Next or Submit button found. Visible buttons: ${visibleBtns.join(', ')}`,
        }
      }

      await popup?.close().catch(() => {})
      return { success: false, reason: 'Apply wizard exceeded maximum steps' }

    } catch (err) {
      return { success: false, reason: (err as Error).message }
    }
  }

  /**
   * Fill every required field on the current wizard step.
   * Matches fields to profile data by label text — works regardless of name/placeholder.
   */
  private async fillVisibleFields(page: Page, profile: UserProfile) {
    const parts = profile.full_name?.trim().split(/\s+/) ?? []

    // Map of [label regex patterns] → value to fill.
    // workAuth is intentionally absent — fillWorkAuthDropdown() handles it exclusively
    // because it's a custom React combobox that fill() would corrupt.
    const fieldRules: Array<{ patterns: RegExp[]; value: string; autocomplete?: boolean }> = [
      { patterns: [/first\s*name/i],                             value: parts[0] ?? '' },
      { patterns: [/last\s*name/i],                              value: parts.slice(1).join(' ') },
      { patterns: [/full\s*name/i, /your name/i],                value: profile.full_name ?? '' },
      { patterns: [/email/i],                                    value: profile.email ?? '' },
      { patterns: [/phone/i, /mobile/i],                         value: profile.phone ?? '' },
      { patterns: [/years.*exp|experience/i],                    value: String(profile.years_of_experience ?? '') },
      { patterns: [/city|location|residence|where.*located/i],   value: profile.location ?? '', autocomplete: true },
    ]

    for (const rule of fieldRules) {
      if (!rule.value) continue
      for (const pattern of rule.patterns) {
        const loc = page.getByLabel(pattern).first()
        if (await loc.count() === 0) continue
        try {
          const current = await loc.inputValue({ timeout: 500 }).catch(() => '')
          if (current) break // already filled
          this.log('info', `Filling "${pattern.source}" → "${rule.value}"`)
          if (rule.autocomplete) {
            await this.typeAndSelectAutocomplete(page, loc, rule.value)
          } else {
            const tag = await loc.evaluate(el => el.tagName.toLowerCase()).catch(() => 'input')
            if (tag === 'select') {
              await loc.selectOption({ label: rule.value })
                .catch(() => loc.selectOption({ value: rule.value }).catch(() => {}))
            } else {
              await loc.fill(rule.value, { timeout: 3000 })
            }
          }
        } catch { /* field not fillable on this step */ }
        break
      }
    }

    // --- Name/placeholder fallbacks for unlabelled fields ---
    await this.tryFill(page, 'input[name="firstName"]',        parts[0] ?? '')
    await this.tryFill(page, 'input[placeholder*="First" i]',  parts[0] ?? '')
    await this.tryFill(page, 'input[name="lastName"]',         parts.slice(1).join(' '))
    await this.tryFill(page, 'input[placeholder*="Last" i]',   parts.slice(1).join(' '))
    await this.tryFill(page, 'input[name="email"]',            profile.email ?? '')
    await this.tryFill(page, 'input[type="email"]',            profile.email ?? '')
    await this.tryFill(page, 'input[name="phone"]',            profile.phone ?? '')
    await this.tryFill(page, 'input[type="tel"]',              profile.phone ?? '')

    // workAuthorization dropdown fallback — BEFORE city so any dropdown open/close
    // doesn't clobber the city field that we fill next
    if (profile.work_authorization) {
      await this.fillWorkAuthDropdown(page, profile.work_authorization)
    }

    // City/location placeholder fallback — filled LAST so it's never reset by workAuth
    if (profile.location) {
      for (const sel of [
        'input[placeholder*="city or postal code" i]',
        'input[placeholder*="City" i]',
        'input[name="location"]',
      ]) {
        const loc = page.locator(sel).first()
        if (await loc.count() === 0) continue
        const current = await loc.inputValue({ timeout: 500 }).catch(() => '')
        if (!current) {
          await this.typeAndSelectAutocomplete(page, loc, profile.location)
        }
        break
      }
    }
  }

  /**
   * Fill employer custom screening questions (UUID-named fields) using smart defaults.
   * Returns true if anything was filled (used to reset stuck-loop detection).
   *
   * Handles:
   *   - Salary/rate open-text → profile salary range
   *   - All radio groups → question-label-based smart selection:
   *       timezone/region   → state from profile location
   *       security clearance → "No Clearance"
   *       yes/no questions  → context-aware (Yes for eligibility, No for sponsorship etc.)
   *       unknown radios    → first option (best guess)
   */
  private async fillCustomQuestions(page: Page, profile: UserProfile): Promise<boolean> {
    let filledAny = false

    // --- Salary / rate open-text ---
    const salaryKeywords = /salary|rate|compensation|pay|hourly|annual|expected/i
    const textareas = page.locator('textarea[placeholder*="answer" i]')
    const taCount = await textareas.count()
    for (let i = 0; i < taCount; i++) {
      const ta = textareas.nth(i)
      const current = await ta.inputValue({ timeout: 500 }).catch(() => '')
      if (current) continue
      const labelText = await this.findQuestionLabel(page, ta).catch(() => '')
      if (!salaryKeywords.test(labelText)) continue
      const min = Number(profile.salary_min ?? 0)
      const max = Number(profile.salary_max ?? 0)
      const fmt = (n: number) => n.toLocaleString('en-US')
      const value = min && max ? `$${fmt(min)} - $${fmt(max)} per year`
        : min ? `$${fmt(min)} per year`
        : max ? `Up to $${fmt(max)} per year`
        : ''
      if (!value) continue
      this.log('info', `Filling salary question → "${value}"`)
      await ta.fill(value, { timeout: 3000 }).catch(() => {})
      filledAny = true
    }

    // --- State → timezone mapping ---
    const stateMatch = profile.location?.match(/,\s*([A-Z]{2})\b/)
    const state = stateMatch?.[1]?.toUpperCase() ?? ''
    const STATE_TZ: Record<string, string> = {
      ME:'eastern',NH:'eastern',VT:'eastern',MA:'eastern',RI:'eastern',CT:'eastern',
      NY:'eastern',NJ:'eastern',PA:'eastern',DE:'eastern',MD:'eastern',DC:'eastern',
      VA:'eastern',WV:'eastern',NC:'eastern',SC:'eastern',GA:'eastern',FL:'eastern',
      OH:'eastern',MI:'eastern',IN:'eastern',KY:'eastern',
      MN:'central',WI:'central',IL:'central',MO:'central',IA:'central',
      ND:'central',SD:'central',NE:'central',KS:'central',OK:'central',
      TX:'central',AR:'central',LA:'central',MS:'central',AL:'central',TN:'central',
      MT:'mountain',ID:'mountain',WY:'mountain',CO:'mountain',UT:'mountain',
      AZ:'mountain',NM:'mountain',
      WA:'pacific',OR:'pacific',CA:'pacific',NV:'pacific',
      AK:'alaska',HI:'hawaii',
    }
    const userTz = STATE_TZ[state] ?? 'eastern'

    // --- All unselected radio groups (Playwright native locators — avoids $$eval serialization issues) ---
    const allRadiosLoc = page.locator('input[type="radio"]')
    const radioCount = await allRadiosLoc.count()
    this.log('info', `Radio inputs on page: ${radioCount}`)

    // Collect unique group names by iterating each radio element
    const groupNames: string[] = []
    for (let i = 0; i < radioCount; i++) {
      const name = await allRadiosLoc.nth(i).getAttribute('name').catch(() => null)
      if (name && !groupNames.includes(name)) groupNames.push(name)
    }
    this.log('info', `Radio groups: ${groupNames.length} (${groupNames.map(n => n.slice(0, 12)).join(', ')})`)

    for (const name of groupNames) {
      const groupLoc = page.locator(`input[type="radio"][name="${name}"]`)
      const count = await groupLoc.count()

      // Skip groups that already have a selection
      let anyChecked = false
      for (let i = 0; i < count; i++) {
        if (await groupLoc.nth(i).isChecked().catch(() => false)) { anyChecked = true; break }
      }
      if (anyChecked) continue

      // Build option list: {idx, value, label}
      const opts: Array<{ idx: number; value: string; label: string }> = []
      for (let i = 0; i < count; i++) {
        const r = groupLoc.nth(i)
        const value = await r.getAttribute('value').catch(() => '') ?? ''
        const id    = await r.getAttribute('id').catch(() => '') ?? ''
        let label = ''
        // Prefer explicit <label for="..."> over enclosing <label>
        if (id) label = await page.locator(`label[for="${id}"]`).first().textContent().catch(() => '') ?? ''
        if (!label) {
          label = await r.evaluate((el: Element) =>
            el.closest('label')?.textContent?.trim()
            ?? el.getAttribute('aria-label')
            ?? (el as HTMLInputElement).value
            ?? ''
          ).catch(() => '') ?? ''
        }
        opts.push({ idx: i, value, label: label.trim() })
      }

      // Extract the question text from the DOM surrounding the first radio
      const question = await groupLoc.first().evaluate((el: Element) => {
        // 1. fieldset/legend
        const leg = el.closest('fieldset')?.querySelector('legend')
        if (leg?.textContent?.trim()) return leg.textContent.trim()

        // 2. aria-labelledby on a radio group container
        const grp = el.closest('[role="radiogroup"],[role="group"]')
        if (grp) {
          const lid = grp.getAttribute('aria-labelledby')
          if (lid) { const t = document.getElementById(lid)?.textContent?.trim(); if (t) return t }
          // First non-input child element that looks like a heading
          for (const tag of ['legend','p','h1','h2','h3','h4','h5','h6','span','div']) {
            const hdr = grp.querySelector(tag)
            if (hdr && !hdr.querySelector('input') && hdr.textContent?.trim()) return hdr.textContent.trim()
          }
        }

        // 3. Walk up the tree, look at previous siblings at each level
        let node: Element | null = el.parentElement
        for (let d = 0; d < 12; d++) {
          if (!node || ['FORM','BODY','HTML'].includes(node.tagName)) break
          let sib: Element | null = node.previousElementSibling
          while (sib) {
            const t = sib.textContent?.trim()
            // Accept sibling text that looks like a question (not a radio option)
            if (t && t.length > 4 && t.length < 500 && !sib.querySelector('input[type="radio"]')) return t
            sib = sib.previousElementSibling
          }
          node = node.parentElement
        }
        return ''
      }).catch(() => '')

      this.log('info', `  Group: Q="${question.slice(0, 70)}" opts=[${opts.map(o => o.label || o.value).join(' | ')}]`)

      // Pick the best option based on question context
      const qLower = question.toLowerCase()
      const optLabels = opts.map(o => o.label.toLowerCase())
      let chosenIdx = 0
      let reason = 'first option (default)'

      if (/region|time.?zone|reside|locat/i.test(qLower)) {
        const i = optLabels.findIndex(l => l.includes(userTz))
        if (i >= 0) { chosenIdx = i; reason = `timezone → ${userTz}` }
      } else if (/clearance|secret|classified/i.test(qLower)) {
        const i = optLabels.findIndex(l => /no clearance|none|n\/a/i.test(l))
        chosenIdx = i >= 0 ? i : opts.length - 1
        reason = 'clearance → No Clearance'
      } else if (optLabels.includes('yes') && optLabels.includes('no')) {
        const yesQ = /authorized|eligible|legally|citizen|us person|currently (work|employ)|able to/i
        if (yesQ.test(qLower)) { chosenIdx = optLabels.indexOf('yes'); reason = 'yes/no → Yes (eligibility)' }
        else { chosenIdx = optLabels.indexOf('no'); reason = 'yes/no → No (default)' }
      }

      if (chosenIdx < 0 || chosenIdx >= opts.length) chosenIdx = 0
      const chosen = opts[chosenIdx]
      this.log('info', `  → "${chosen.label || chosen.value}" (${reason})`)

      const targetLoc = groupLoc.nth(chosen.idx)
      const id = await targetLoc.getAttribute('id').catch(() => '')

      // Dice uses React controlled radio buttons. Plain click({ force }) dispatches a
      // synthetic event that bypasses React's onChange, so the state never updates.
      // Fix: use the React native-setter override to set .checked, then fire all
      // the mouse + change events React's SyntheticEvent system needs.
      await targetLoc.evaluate((el: HTMLInputElement) => {
        // 1. Scroll into view so coordinates are valid
        el.scrollIntoView({ block: 'center' })

        // 2. Use the native HTMLInputElement checked setter to bypass React's
        //    value-tracking wrapper (same technique as @testing-library/user-event)
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype, 'checked'
        )?.set
        if (nativeSetter) nativeSetter.call(el, true)

        // 3. Dispatch the full event sequence React listens to
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
        el.dispatchEvent(new MouseEvent('mouseup',   { bubbles: true, cancelable: true }))
        el.dispatchEvent(new MouseEvent('click',     { bubbles: true, cancelable: true }))
        el.dispatchEvent(new Event('change',         { bubbles: true, cancelable: true }))
        el.dispatchEvent(new Event('input',          { bubbles: true, cancelable: true }))

        // 4. Also click the associated label (some frameworks listen on label, not input)
        const lbl = el.id ? document.querySelector<HTMLElement>(`label[for="${el.id}"]`) : null
        lbl?.click()
      }).catch(() => {})

      await page.waitForTimeout(300)

      // Verify: if React still shows unchecked, fall back to Playwright's own click
      // (which includes full actionability — scroll, hover, mousedown/up sequence)
      const verified = await targetLoc.isChecked().catch(() => false)
      if (!verified) {
        this.log('warn', `  React override didn't stick — trying Playwright scroll+click`)
        await targetLoc.scrollIntoViewIfNeeded().catch(() => {})
        await targetLoc.click().catch(async () => {
          // If standard click is blocked (e.g. element covered), force it
          await targetLoc.click({ force: true }).catch(() => {})
        })
        await page.waitForTimeout(300)
        const verified2 = await targetLoc.isChecked().catch(() => false)
        this.log('info', `  After fallback click: isChecked=${verified2}`)
      } else {
        this.log('info', `  Confirmed checked ✓`)
      }

      filledAny = true
    }

    return filledAny
  }

  /** Walk the DOM around an element to find its associated question label text. */
  private async findQuestionLabel(page: Page, locator: Locator): Promise<string> {
    const id = await locator.getAttribute('id').catch(() => '')
    if (id) {
      const byFor = await page.locator(`label[for="${id}"]`).textContent().catch(() => '')
      if (byFor) return byFor
    }
    return locator.evaluate(el => {
      let node: Element | null = el
      while (node) {
        const prev = node.previousElementSibling
        if (prev) {
          const text = prev.textContent?.trim()
          if (text && text.length < 300) return text
        }
        node = node.parentElement
        if (!node || node.tagName === 'FORM' || node.tagName === 'BODY') break
      }
      return ''
    }).catch(() => '')
  }

  /** Type into an autocomplete input and select the first suggestion. */
  private async typeAndSelectAutocomplete(page: Page, locator: Locator, value: string) {
    await locator.click({ timeout: 3000 }).catch(() => {})
    // Clear first, then type char-by-char — fill() sets the value directly and does NOT fire
    // React's onChange, so the autocomplete API call never triggers.
    await locator.fill('', { timeout: 2000 }).catch(() => {})
    await locator.pressSequentially(value, { delay: 80 })
    // Wait up to 5 seconds for the geo-lookup API to return suggestions
    await page.waitForSelector('[role="option"]', { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(300) // let the list stabilize
    const optCount = await page.locator('[role="option"]').count()
    this.log('info', `Autocomplete "${value}": ${optCount} option(s) found`)
    if (optCount > 0) {
      await page.locator('[role="option"]').first().click()
      await page.waitForTimeout(500)
    } else {
      // No suggestions — commit what was typed so the field is not empty
      await locator.press('Tab').catch(() => {})
    }
  }

  // Maps profile work_authorization values → keywords that appear in Dice option text.
  // If the profile value doesn't match any option directly, we fall back to these aliases.
  private static readonly WORK_AUTH_ALIASES: Record<string, string[]> = {
    'h1b':        ['h1 visa', 'have h1'],
    'opt':        ['employment auth'],
    'ead':        ['employment auth'],
    'green card': ['green card'],
    'tn visa':    ['tn permit'],
    'other':      [], // no alias — will use "Prefer Not to Answer" fallback
  }

  /** Handle the workAuthorization custom React Aria dropdown. */
  private async fillWorkAuthDropdown(page: Page, workAuth: string) {
    // Try by label first, then fall back to name/id attributes
    let trigger = page.getByLabel(/work authorization/i).first()
    if (await trigger.count() === 0) {
      trigger = page.locator('[name="workAuthorization"], [id*="workAuthorization"]').first()
    }
    if (await trigger.count() === 0) return

    const current = await trigger.inputValue({ timeout: 500 }).catch(async () =>
      trigger.textContent().catch(() => '')
    )
    // "Prefer Not to Answer" is the Dice default — it still needs to be updated
    // to the user's actual value. Only skip if it already matches our target.
    const currentStr = String(current ?? '').toLowerCase()
    const targetWord = workAuth.toLowerCase().split(' ')[0]
    if (currentStr && !(/select|choose|prefer not/i.test(currentStr)) && currentStr.includes(targetWord)) return

    this.log('info', `Selecting work authorization: "${workAuth}"`)
    await trigger.click().catch(() => {})
    // Wait for the dropdown listbox to appear
    await page.waitForSelector('[role="option"], [role="listbox"]', { timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(400)

    const opts = page.locator('[role="option"]')
    const count = await opts.count()
    this.log('info', `Work auth options: ${count}`)

    // Collect option texts (deduplicate doubled text from aria/visible span pairs)
    const optTexts: string[] = []
    for (let i = 0; i < count; i++) {
      const raw = await opts.nth(i).textContent().catch(() => '') ?? ''
      // "US CitizenUS Citizen" → "us citizen" (Dice renders visible + aria spans)
      const half = raw.length % 2 === 0 ? raw.slice(0, raw.length / 2) : raw
      optTexts.push(half.trim().toLowerCase() === raw.slice(0, half.length).trim().toLowerCase() ? half.trim() : raw.trim())
    }

    // Build keyword list: words from profile value + any alias keywords
    const profileLower = workAuth.toLowerCase()
    const profileWords = profileLower.split(/\s+/).filter(w => w.length > 2)
    const aliasKey = Object.keys(DiceApplicator.WORK_AUTH_ALIASES).find(k => profileLower.includes(k))
    const aliasKeywords = aliasKey ? DiceApplicator.WORK_AUTH_ALIASES[aliasKey] : []
    const keywords = [...profileWords, ...aliasKeywords]

    let matched = -1
    for (let i = 0; i < optTexts.length; i++) {
      const optLower = optTexts[i].toLowerCase()
      if (keywords.some(w => optLower.includes(w))) { matched = i; break }
    }

    if (matched >= 0) {
      await opts.nth(matched).click().catch(() => {})
      this.log('info', `Selected work auth: "${optTexts[matched]}"`)
      await page.waitForTimeout(400)
      return
    }

    // No match — fall back to "Prefer Not to Answer" so the required field is satisfied
    this.log('warn', `Work auth "${workAuth}" not matched. Available: ${optTexts.join(' | ')}. Falling back to "Prefer Not to Answer"`)
    const preferIdx = optTexts.findIndex(t => /prefer not/i.test(t))
    if (preferIdx >= 0) {
      await opts.nth(preferIdx).click().catch(() => {})
      await page.waitForTimeout(400)
      return
    }
    await page.keyboard.press('Escape').catch(() => {})
  }

  private async tryFill(page: Page, selector: string, value: string) {
    if (!value) return
    try {
      const loc = page.locator(selector).first()
      if (await loc.count() === 0) return
      const current = await loc.inputValue({ timeout: 1000 }).catch(() => '')
      if (!current) await loc.fill(value, { timeout: 3000 })
    } catch { /* field absent on this step */ }
  }

  private async uploadResume(page: Page, resumePath: string) {
    try {
      const fileInput = await page.$('input[type="file"]')
      if (!fileInput) return
      this.log('info', `Uploading resume: ${basename(resumePath)}`)
      await fileInput.setInputFiles(resumePath)
      await page.waitForTimeout(2000)
      this.log('info', 'Resume uploaded')
    } catch (err) {
      this.log('warn', `Resume upload failed: ${(err as Error).message}`)
    }
  }
}
