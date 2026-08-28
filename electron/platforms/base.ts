export interface UserProfile {
  full_name?: string
  email?: string
  phone?: string
  location?: string
  work_authorization?: string
  years_of_experience?: number
  skills?: string[]
  programming_languages?: string[]
  databases?: string[]
  job_titles?: string[]
  resume_path?: string
  cover_letter_path?: string
  salary_min?: number
  salary_max?: number
  remote_preference?: string
}

export interface ScannedJob {
  external_id: string
  title: string
  company: string
  location: string
  description: string
  url: string
}

// phase is optional so existing 2-arg loggers keep compiling — DicePlatform is what
// fills it in (see scan()/apply()), tagging every line from the scanner as 'fetch'
// and every line from the applicator as 'apply' even though both can be mid-flight
// at the same time and share this one platform instance.
export type LogFn = (level: 'info' | 'warn' | 'error', message: string, phase?: 'fetch' | 'apply') => void

export abstract class JobPlatform {
  abstract readonly id: string
  abstract readonly name: string
  abstract readonly loginUrl: string

  protected log: LogFn = () => {}

  setLogger(fn: LogFn) {
    this.log = fn
  }

  /** Load saved session and verify it is still valid. Throws if expired/missing. */
  abstract connect(): Promise<void>
  /** onJobReady, if given, fires as soon as each job's full detail is fetched — before the scan as a whole finishes. */
  abstract scan(profile: UserProfile, onJobReady?: (job: ScannedJob) => void | Promise<void>): Promise<ScannedJob[]>
  abstract apply(jobUrl: string, profile: UserProfile): Promise<{ success: boolean; reason?: string }>
  abstract cancel(): void
  abstract close(): Promise<void>
}
