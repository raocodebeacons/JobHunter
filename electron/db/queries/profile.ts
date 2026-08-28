import type { RowDataPacket } from 'mysql2'
import { getPool } from '../index.js'

export interface ProfileRow {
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

export async function getProfile(userId: number): Promise<ProfileRow | null> {
  const pool = getPool()
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM user_profile WHERE user_id = ?',
    [userId]
  )
  if (rows.length === 0) return null
  const raw = rows[0]

  return {
    full_name:             raw.full_name ?? undefined,
    email:                 raw.email ?? undefined,
    phone:                 raw.phone ?? undefined,
    location:              raw.location ?? undefined,
    work_authorization:    raw.work_authorization ?? undefined,
    years_of_experience:   raw.years_of_experience ?? undefined,
    skills:                raw.skills ?? [],
    programming_languages: raw.programming_languages ?? [],
    databases:             raw.databases ?? [],
    job_titles:            raw.job_titles ?? [],
    resume_path:           raw.resume_path ?? undefined,
    cover_letter_path:     raw.cover_letter_path ?? undefined,
    salary_min:            raw.salary_min ?? undefined,
    salary_max:            raw.salary_max ?? undefined,
    remote_preference:     raw.remote_preference ?? undefined,
  }
}

export async function saveProfile(userId: number, data: ProfileRow): Promise<void> {
  const pool = getPool()

  await pool.query(`
    INSERT INTO user_profile (
      user_id, full_name, email, phone, location, work_authorization,
      years_of_experience, skills, programming_languages, \`databases\`, job_titles,
      resume_path, cover_letter_path, salary_min, salary_max, remote_preference
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      full_name=VALUES(full_name), email=VALUES(email), phone=VALUES(phone),
      location=VALUES(location), work_authorization=VALUES(work_authorization),
      years_of_experience=VALUES(years_of_experience), skills=VALUES(skills),
      programming_languages=VALUES(programming_languages), \`databases\`=VALUES(\`databases\`),
      job_titles=VALUES(job_titles), resume_path=VALUES(resume_path),
      cover_letter_path=VALUES(cover_letter_path), salary_min=VALUES(salary_min),
      salary_max=VALUES(salary_max), remote_preference=VALUES(remote_preference)
  `, [
    userId,
    data.full_name ?? null, data.email ?? null, data.phone ?? null,
    data.location ?? null, data.work_authorization ?? null,
    data.years_of_experience ?? null,
    JSON.stringify(data.skills || []),
    JSON.stringify(data.programming_languages || []),
    JSON.stringify(data.databases || []),
    JSON.stringify(data.job_titles || []),
    data.resume_path ?? null, data.cover_letter_path ?? null,
    data.salary_min ?? null, data.salary_max ?? null,
    data.remote_preference ?? 'any',
  ])
}
