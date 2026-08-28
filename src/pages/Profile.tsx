import React, { useState, useEffect } from 'react'
import { Topbar } from '../components/layout/Topbar'
import { TagInput } from '../components/ui/TagInput'
import { Upload, FileText, Check, Loader2, Wifi, RefreshCw } from 'lucide-react'
import { basename } from '../lib/utils'

interface Profile {
  full_name: string
  email: string
  phone: string
  location: string
  work_authorization: string
  years_of_experience: string
  skills: string[]
  programming_languages: string[]
  databases: string[]
  job_titles: string[]
  resume_path: string
  cover_letter_path: string
  salary_min: string
  salary_max: string
  remote_preference: string
}

const EMPTY: Profile = {
  full_name: '', email: '', phone: '', location: '',
  work_authorization: 'US Citizen',
  years_of_experience: '',
  skills: [], programming_languages: [], databases: [], job_titles: [],
  resume_path: '', cover_letter_path: '',
  salary_min: '', salary_max: '',
  remote_preference: 'any',
}

export default function Profile() {
  const [form, setForm] = useState<Profile>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [diceConnected, setDiceConnected] = useState<boolean | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState('')

  useEffect(() => {
    window.electronAPI.getProfile().then((p: unknown) => {
      if (!p) return
      const data = p as Record<string, unknown>
      setForm({
        full_name:            (data.full_name as string) ?? '',
        email:                (data.email as string) ?? '',
        phone:                (data.phone as string) ?? '',
        location:             (data.location as string) ?? '',
        work_authorization:   (data.work_authorization as string) ?? 'US Citizen',
        years_of_experience:  String(data.years_of_experience ?? ''),
        skills:               (data.skills as string[]) ?? [],
        programming_languages:(data.programming_languages as string[]) ?? [],
        databases:            (data.databases as string[]) ?? [],
        job_titles:           (data.job_titles as string[]) ?? [],
        resume_path:          (data.resume_path as string) ?? '',
        cover_letter_path:    (data.cover_letter_path as string) ?? '',
        salary_min:           String(data.salary_min ?? ''),
        salary_max:           String(data.salary_max ?? ''),
        remote_preference:    (data.remote_preference as string) ?? 'any',
      })
    })
    window.electronAPI.getPlatformStatus('dice').then(s => setDiceConnected(s.connected))
  }, [])

  const connectDice = async () => {
    setConnecting(true)
    setConnectError('')
    const result = await window.electronAPI.connectPlatform('dice')
    if (result.error) {
      setConnectError(result.error)
    } else {
      setDiceConnected(true)
    }
    setConnecting(false)
  }

  const disconnectDice = async () => {
    await window.electronAPI.disconnectPlatform('dice')
    setDiceConnected(false)
  }

  const set = (key: keyof Profile, val: unknown) =>
    setForm(f => ({ ...f, [key]: val }))

  const uploadResume = async () => {
    const path = await window.electronAPI.uploadResume()
    if (path) set('resume_path', path)
  }

  const uploadCoverLetter = async () => {
    const path = await window.electronAPI.uploadCoverLetter()
    if (path) set('cover_letter_path', path)
  }

  const save = async () => {
    setSaving(true)
    await window.electronAPI.saveProfile({
      ...form,
      years_of_experience: form.years_of_experience ? parseInt(form.years_of_experience) : null,
      salary_min: form.salary_min ? parseInt(form.salary_min) : null,
      salary_max: form.salary_max ? parseInt(form.salary_max) : null,
    })
    setSaving(false)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  const input = (key: keyof Profile, type = 'text') => ({
    type,
    value: form[key] as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(key, e.target.value),
    className: 'form-input',
  })

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Topbar
        title="Profile"
        actions={
          <button
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60 transition-colors"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <Check className="h-4 w-4" /> : null}
            {saving ? 'Saving...' : saved ? 'Saved!' : 'Save Profile'}
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-2xl mx-auto space-y-8">

          {/* Personal Info */}
          <section className="card p-6 space-y-4">
            <h2 className="text-sm font-semibold text-gray-900 border-b border-gray-100 pb-3">Personal Information</h2>
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="form-label">Full Name</label>
                <input {...input('full_name')} placeholder="John Doe" />
              </div>
              <div>
                <label className="form-label">Email</label>
                <input {...input('email', 'email')} placeholder="john@example.com" />
              </div>
              <div>
                <label className="form-label">Phone</label>
                <input {...input('phone', 'tel')} placeholder="+1 (555) 000-0000" />
              </div>
              <div className="col-span-2">
                <label className="form-label">Location</label>
                <input {...input('location')} placeholder="New York, NY" />
              </div>
            </div>
          </section>

          {/* Preferences */}
          <section className="card p-6 space-y-4">
            <h2 className="text-sm font-semibold text-gray-900 border-b border-gray-100 pb-3">Job Preferences</h2>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="form-label">Years of Experience</label>
                <input {...input('years_of_experience', 'number')} placeholder="5" min="0" max="50" />
              </div>
              <div>
                <label className="form-label">Work Authorization</label>
                <select
                  value={form.work_authorization}
                  onChange={e => set('work_authorization', e.target.value)}
                  className="form-select"
                >
                  {[
                    'US Citizen',
                    'Green Card Holder',
                    'Have H1 Visa',
                    'Need H1 Visa',
                    'TN Permit Holder',
                    'Employment Auth Document',
                    'Canadian Citizen',
                    'Prefer Not to Answer',
                  ].map(o => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Remote Preference</label>
                <select
                  value={form.remote_preference}
                  onChange={e => set('remote_preference', e.target.value)}
                  className="form-select"
                >
                  <option value="any">Any</option>
                  <option value="remote">Remote only</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="onsite">On-site only</option>
                </select>
              </div>
              <div />
              <div>
                <label className="form-label">Salary Min ($/yr)</label>
                <input {...input('salary_min', 'number')} placeholder="80000" />
              </div>
              <div>
                <label className="form-label">Salary Max ($/yr)</label>
                <input {...input('salary_max', 'number')} placeholder="130000" />
              </div>
            </div>
          </section>

          {/* Skills */}
          <section className="card p-6 space-y-4">
            <h2 className="text-sm font-semibold text-gray-900 border-b border-gray-100 pb-3">Skills & Technology</h2>
            <TagInput
              label="Target Job Titles"
              value={form.job_titles}
              onChange={v => set('job_titles', v)}
              placeholder="e.g. Software Engineer, Backend Developer"
            />
            <TagInput
              label="Programming Languages"
              value={form.programming_languages}
              onChange={v => set('programming_languages', v)}
              placeholder="e.g. Python, TypeScript, Go"
            />
            <TagInput
              label="Databases"
              value={form.databases}
              onChange={v => set('databases', v)}
              placeholder="e.g. PostgreSQL, Redis, MongoDB"
            />
            <TagInput
              label="Other Skills / Frameworks"
              value={form.skills}
              onChange={v => set('skills', v)}
              placeholder="e.g. React, Docker, AWS, Kubernetes"
            />
          </section>

          {/* Platform connections */}
          <section className="card p-6 space-y-4">
            <h2 className="text-sm font-semibold text-gray-900 border-b border-gray-100 pb-3">
              Platform Connections
              <span className="ml-2 text-xs font-normal text-gray-400">
                A browser window will open so you can sign in any way you like
              </span>
            </h2>

            {/* Dice */}
            <div className="flex items-center justify-between p-4 rounded-xl border border-gray-200 bg-gray-50">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-sm font-bold text-brand-600 shadow-sm">
                  D
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900">Dice.com</p>
                  <p className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                    {diceConnected === null
                      ? 'Checking...'
                      : diceConnected
                        ? <><span className="h-1.5 w-1.5 rounded-full bg-green-500 inline-block" /> Connected</>
                        : <><span className="h-1.5 w-1.5 rounded-full bg-gray-400 inline-block" /> Not connected</>
                    }
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {diceConnected && (
                  <button
                    onClick={disconnectDice}
                    className="text-xs text-gray-400 hover:text-red-500 transition-colors"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  onClick={connectDice}
                  disabled={connecting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60 transition-colors"
                >
                  {connecting
                    ? <><Loader2 className="h-3 w-3 animate-spin" /> Opening browser...</>
                    : diceConnected
                      ? <><RefreshCw className="h-3 w-3" /> Reconnect</>
                      : <><Wifi className="h-3 w-3" /> Connect</>
                  }
                </button>
              </div>
            </div>

            {connectError && (
              <p className="text-xs text-red-600">{connectError}</p>
            )}

            {connecting && (
              <p className="text-xs text-gray-500 italic">
                A browser window has opened. Sign in with any method (email, Google, etc.) and it will close automatically.
              </p>
            )}
          </section>

          {/* Documents */}
          <section className="card p-6 space-y-4">
            <h2 className="text-sm font-semibold text-gray-900 border-b border-gray-100 pb-3">Documents</h2>
            <div className="grid grid-cols-2 gap-4">
              <FileUploadCard
                label="Resume"
                required
                path={form.resume_path}
                onUpload={uploadResume}
              />
              <FileUploadCard
                label="Cover Letter"
                required={false}
                path={form.cover_letter_path}
                onUpload={uploadCoverLetter}
              />
            </div>
          </section>

        </div>
      </div>
    </div>
  )
}

function FileUploadCard({ label, path, onUpload, required }: {
  label: string
  path: string
  onUpload: () => void
  required: boolean
}) {
  return (
    <button
      type="button"
      onClick={onUpload}
      className="flex flex-col items-center justify-center gap-2 p-5 rounded-xl border-2 border-dashed border-gray-300 hover:border-brand-400 hover:bg-brand-50 transition-colors text-center"
    >
      {path
        ? <FileText className="h-7 w-7 text-brand-600" />
        : <Upload className="h-7 w-7 text-gray-400" />
      }
      <div>
        <p className="text-sm font-medium text-gray-700">
          {label} {!required && <span className="text-gray-400 font-normal">(optional)</span>}
        </p>
        {path
          ? <p className="text-xs text-brand-600 mt-0.5">{basename(path)}</p>
          : <p className="text-xs text-gray-400 mt-0.5">Click to upload PDF</p>
        }
      </div>
    </button>
  )
}
