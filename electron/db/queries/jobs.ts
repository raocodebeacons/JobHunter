import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import { getPool } from '../index.js'

// Timestamps (applied_at, last_seen_at, ...) are written using the app's local
// wall-clock time — mysql2's default Date serialization uses local getters, and for
// a single-user desktop app "today" should mean the user's own calendar day, not the
// DB server's. Never compare against CURDATE()/NOW() (server-side, often UTC — e.g.
// this app's AWS RDS instance) for "today"/"N days ago" boundaries: whenever local
// time and the server's timezone are on different calendar dates (any evening, in
// any timezone behind UTC), those comparisons silently drift the count. Compute the
// boundary in JS instead and pass it as a bound parameter, so both sides agree.
function startOfLocalDay(d = new Date()): Date {
  const start = new Date(d)
  start.setHours(0, 0, 0, 0)
  return start
}

function localDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export interface Job {
  id?: number
  platform: string
  external_id: string
  title?: string
  company?: string
  location?: string
  description?: string
  url?: string
  match_score?: number
  match_reasons?: string[]
  status?: 'queued' | 'applied' | 'dismissed' | 'skipped' | 'failed' | 'expired'
  scanned_at?: string
  applied_at?: string
  last_seen_at?: string
  failure_reason?: string
}

export interface InsertJobResult {
  status: 'inserted' | 'refreshed' | 'failed'
  id: number | null
}

/**
 * Inserts a newly-found job, or — if it was already known — just refreshes
 * last_seen_at (and score/reasons) so re-sighting it in a later scan keeps it
 * fresh instead of silently doing nothing. Always returns the row's id (via the
 * `id=LAST_INSERT_ID(id)` trick, which makes MySQL report it on the UPDATE branch
 * too) so a fresh scan result can be handed straight to the apply pipeline without
 * a second round-trip to look it up.
 *
 * Before that: Dice frequently re-lists the exact same role under a different job
 * ID (a recruiter reposting, syndication, multiple agencies posting the same req),
 * so `external_id` alone isn't a reliable "is this the same job" check — it lets
 * obvious duplicates pile up in the queue. If a job with the same title/company/
 * location (case/whitespace-insensitive) already exists for this user under a
 * *different* external_id, fold into that row instead of creating a new one.
 */
export async function insertJob(userId: number, job: Job): Promise<InsertJobResult> {
  const pool = getPool()
  try {
    if (job.title && job.title !== 'Unknown') {
      const [dupRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM jobs
         WHERE user_id=? AND platform=? AND external_id<>?
           AND LOWER(TRIM(title))=LOWER(TRIM(?))
           AND LOWER(TRIM(COALESCE(company,'')))=LOWER(TRIM(?))
           AND LOWER(TRIM(COALESCE(location,'')))=LOWER(TRIM(?))
         LIMIT 1`,
        [userId, job.platform, job.external_id, job.title, job.company ?? '', job.location ?? '']
      )
      const dup = (dupRows[0] as { id: number } | undefined)
      if (dup) {
        await pool.query(
          'UPDATE jobs SET last_seen_at=?, match_score=?, match_reasons=? WHERE id=?',
          [new Date(), job.match_score ?? 0, JSON.stringify(job.match_reasons || []), dup.id]
        )
        return { status: 'refreshed', id: dup.id }
      }
    }

    const [result] = await pool.query<ResultSetHeader>(`
      INSERT INTO jobs
        (user_id, platform, external_id, title, company, location, description, url, match_score, match_reasons)
      VALUES (?,?,?,?,?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE
        id=LAST_INSERT_ID(id), last_seen_at=?, match_score=VALUES(match_score), match_reasons=VALUES(match_reasons)
    `, [
      userId, job.platform, job.external_id, job.title ?? null, job.company ?? null,
      job.location ?? null, job.description ?? null, job.url ?? null,
      job.match_score ?? 0, JSON.stringify(job.match_reasons || []),
      new Date(),
    ])
    // MySQL: 1 row affected = fresh insert, 2 = existing row was updated.
    return { status: result.affectedRows === 1 ? 'inserted' : 'refreshed', id: result.insertId || null }
  } catch {
    return { status: 'failed', id: null }
  }
}

/**
 * Folds existing content-duplicate 'queued' rows (same title/company/location under
 * different external_ids — see insertJob) into a single entry, expiring the rest.
 * If any duplicate in the group was already applied/dismissed/failed/etc., that row
 * is kept as canonical (so the historical outcome isn't lost) and every 'queued'
 * duplicate is expired; otherwise the earliest-scanned 'queued' row is kept. Run
 * once per cycle to clean up dupes left over from before this dedup existed, or any
 * that slip through (e.g. a title with different capitalization across reposts that
 * happens not to normalize the same way).
 */
export async function dedupeQueuedJobs(userId: number): Promise<number> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, status, scanned_at,
            LOWER(TRIM(title)) AS norm_title,
            LOWER(TRIM(COALESCE(company,''))) AS norm_company,
            LOWER(TRIM(COALESCE(location,''))) AS norm_location
     FROM jobs
     WHERE user_id = ? AND title IS NOT NULL AND title <> '' AND title <> 'Unknown'`,
    [userId]
  )

  const groups = new Map<string, { id: number; status: string; scanned_at: Date }[]>()
  for (const r of rows as unknown as Array<{ id: number; status: string; scanned_at: Date; norm_title: string; norm_company: string; norm_location: string }>) {
    const key = `${r.norm_title}|${r.norm_company}|${r.norm_location}`
    const group = groups.get(key) ?? []
    group.push({ id: r.id, status: r.status, scanned_at: r.scanned_at })
    groups.set(key, group)
  }

  const idsToExpire: number[] = []
  for (const group of Array.from(groups.values())) {
    const queued = group.filter(g => g.status === 'queued')
    if (queued.length <= 1) continue // nothing duplicated among the active queue

    const nonQueued = group.find(g => g.status !== 'queued')
    const keepId = nonQueued
      ? null // an already-actioned duplicate exists — every queued one is redundant
      : [...queued].sort((a, b) => new Date(a.scanned_at).getTime() - new Date(b.scanned_at).getTime())[0].id

    for (const q of queued) {
      if (q.id !== keepId) idsToExpire.push(q.id)
    }
  }

  if (idsToExpire.length === 0) return 0
  await pool.query(
    `UPDATE jobs SET status='expired' WHERE user_id=? AND id IN (${idsToExpire.map(() => '?').join(',')})`,
    [userId, ...idsToExpire]
  )
  return idsToExpire.length
}

export async function listJobs(userId: number, status = 'queued'): Promise<Job[]> {
  const pool = getPool()
  // Queued jobs are shown in the exact order the apply pipeline will actually pick
  // them up — the same "freshest scanned first" ordering listApplyCandidates uses —
  // so the Job Queue page reflects what's really about to happen, not a best-match
  // ranking that has nothing to do with apply order. Other statuses (History) keep
  // best-match-first, which is more useful once "up next" no longer applies.
  const orderBy = status === 'queued' ? 'scanned_at DESC' : 'match_score DESC, scanned_at DESC'
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM jobs WHERE user_id = ? AND status = ? ORDER BY ${orderBy}`,
    [userId, status]
  )
  return rows.map((r) => ({ ...r, match_reasons: r.match_reasons ?? [] })) as Job[]
}

export async function updateJobStatus(
  userId: number,
  id: number,
  status: Job['status'],
  appliedAt?: Date
): Promise<void> {
  const pool = getPool()
  await pool.query('UPDATE jobs SET status=?, applied_at=? WHERE id=? AND user_id=?', [
    status ?? null, appliedAt ?? null, id, userId,
  ])
}

/** Freshest-found-first queued jobs, for the automated apply picker (see [[autoapply]]). */
export async function listApplyCandidates(userId: number, limit: number): Promise<Job[]> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT * FROM jobs WHERE user_id=? AND status='queued' ORDER BY scanned_at DESC LIMIT ?",
    [userId, limit]
  )
  return rows.map((r) => ({ ...r, match_reasons: r.match_reasons ?? [] })) as Job[]
}

export async function markJobFailed(userId: number, id: number, reason: string): Promise<void> {
  const pool = getPool()
  await pool.query(
    "UPDATE jobs SET status='failed', failure_reason=? WHERE id=? AND user_id=?",
    [reason, id, userId]
  )
}

/** Queued jobs not re-seen in a scan for `days` are likely filled/removed — move them out of the active queue. */
export async function expireStaleJobs(userId: number, days = 7): Promise<number> {
  const pool = getPool()
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const [result] = await pool.query<ResultSetHeader>(
    "UPDATE jobs SET status='expired' WHERE user_id=? AND status='queued' AND last_seen_at < ?",
    [userId, cutoff]
  )
  return result.affectedRows
}

export async function getAppliedPerDay(userId: number, days = 14): Promise<{ date: string; count: number }[]> {
  const pool = getPool()
  const since = startOfLocalDay()
  since.setDate(since.getDate() - (days - 1))
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT applied_at
     FROM jobs
     WHERE user_id=? AND status='applied' AND applied_at >= ?`,
    [userId, since]
  )
  // Bucket by local calendar day in JS rather than SQL's GROUP BY DATE(...) — avoids
  // both the server-timezone dependency (see note above) and MySQL 8's
  // ONLY_FULL_GROUP_BY rejecting a non-aggregated column alongside it. Row counts
  // here are small (a daily-apply cap of a few hundred × 14 days at most).
  const counts = new Map<string, number>()
  for (const row of rows as { applied_at: Date }[]) {
    const key = localDateKey(new Date(row.applied_at))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function countAppliedToday(userId: number): Promise<number> {
  const pool = getPool()
  const start = startOfLocalDay()
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) as n FROM jobs WHERE user_id=? AND status='applied' AND applied_at >= ? AND applied_at < ?",
    [userId, start, end]
  )
  return (rows[0] as { n: number }).n
}

/**
 * Bulk-dismisses every job currently in `fromStatus` — the "clean out the queue" /
 * "clear failed" actions on the Job Queue page. Only 'queued' and 'failed' make sense
 * as a source here (dismissing an already-'dismissed'/'applied'/'expired' job is a
 * no-op by definition), but the caller (IPC handler) is what actually restricts it.
 */
export async function dismissAllByStatus(userId: number, fromStatus: 'queued' | 'failed'): Promise<number> {
  const pool = getPool()
  const [result] = await pool.query<ResultSetHeader>(
    "UPDATE jobs SET status='dismissed' WHERE user_id=? AND status=?",
    [userId, fromStatus]
  )
  return result.affectedRows
}

export async function resetAllJobs(userId: number): Promise<number> {
  const pool = getPool()
  const [result] = await pool.query<ResultSetHeader>(
    "UPDATE jobs SET status='queued', applied_at=NULL WHERE user_id=? AND status IN ('applied','skipped')",
    [userId]
  )
  return result.affectedRows
}

/**
 * Restores every dismissed job back to the queue. Deliberately separate from
 * resetAllJobs() — that one's for undoing an apply/skip, this one's for the user
 * changing their mind about jobs they explicitly dismissed. A refreshed re-scan
 * never un-dismisses a job on its own (see insertJob), so this is the only way
 * a dismissed job ever becomes visible/queued again.
 */
export async function restoreAllDismissed(userId: number): Promise<number> {
  const pool = getPool()
  const [result] = await pool.query<ResultSetHeader>(
    "UPDATE jobs SET status='queued' WHERE user_id=? AND status='dismissed'",
    [userId]
  )
  return result.affectedRows
}

export async function getStats(userId: number): Promise<Record<string, number>> {
  const pool = getPool()
  const start = startOfLocalDay()
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT
      COUNT(*) as total_scanned,
      SUM(CASE WHEN status='queued'   THEN 1 ELSE 0 END) as in_queue,
      SUM(CASE WHEN status='applied' AND applied_at >= ? AND applied_at < ? THEN 1 ELSE 0 END) as applied_today,
      SUM(CASE WHEN status='applied'  THEN 1 ELSE 0 END) as applied_total,
      SUM(CASE WHEN status='dismissed' THEN 1 ELSE 0 END) as dismissed,
      SUM(CASE WHEN status='failed'   THEN 1 ELSE 0 END) as failed
    FROM jobs
    WHERE user_id = ?
  `, [start, end, userId])
  return rows[0] as Record<string, number>
}
