import type { UserProfile, ScannedJob } from '../platforms/base.js'

export function scoreJob(job: ScannedJob, profile: UserProfile): { score: number; reasons: string[] } {
  const reasons: string[] = []
  const text = `${job.title} ${job.description}`.toLowerCase()
  let score = 0

  // Title overlap — 30%
  const titles = profile.job_titles || []
  if (titles.length === 0) {
    score += 0.15 // neutral when no preference set
  } else if (titles.some(t => job.title.toLowerCase().includes(t.toLowerCase()))) {
    score += 0.30
    reasons.push(`Title matches your target roles`)
  }

  // Skills / tech overlap — 35%
  const allSkills = [
    ...(profile.skills || []),
    ...(profile.programming_languages || []),
    ...(profile.databases || []),
  ]
  if (allSkills.length > 0) {
    const matched = allSkills.filter(s => text.includes(s.toLowerCase()))
    const ratio = matched.length / allSkills.length
    score += ratio * 0.35
    if (matched.length > 0) {
      reasons.push(`Skills match: ${matched.slice(0, 4).join(', ')}`)
    }
  } else {
    score += 0.175
  }

  // Experience fit — 20%
  const expMatch = job.description.match(/(\d+)\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience/i)
  if (!expMatch) {
    score += 0.10
  } else {
    const required = parseInt(expMatch[1])
    const years = profile.years_of_experience || 0
    if (years >= required) {
      score += 0.20
      reasons.push(`${years} yrs experience meets requirement`)
    } else if (years >= required - 1) {
      score += 0.12
    }
  }

  // Remote preference — 15%
  const isRemote = text.includes('remote') || text.includes('work from home') || job.location.toLowerCase().includes('remote')
  const pref = profile.remote_preference || 'any'
  if (pref === 'any') {
    score += 0.075
  } else if (pref === 'remote' && isRemote) {
    score += 0.15
    reasons.push('Remote position')
  } else if (pref === 'onsite' && !isRemote) {
    score += 0.15
  }

  return { score: Math.min(score, 1), reasons }
}
