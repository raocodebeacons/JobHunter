import React, { useState } from 'react'
import { Briefcase, Loader2 } from 'lucide-react'
import type { CurrentUser } from '../electron'

interface LoginProps {
  onLogin: (user: CurrentUser) => void
  notice?: string
}

export default function Login({ onLogin, notice }: LoginProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(notice ?? '')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const result = await window.electronAPI.login(email, password)
      if (result.success && result.user) {
        onLogin(result.user)
      } else {
        setError(result.error ?? 'Invalid email or password')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="h-full flex flex-col items-center justify-center bg-gray-50 px-6">
      <div className="flex items-center gap-3 mb-8">
        <div className="h-12 w-12 rounded-2xl bg-brand-600 flex items-center justify-center shadow-md">
          <Briefcase className="h-6 w-6 text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Job Hunter</h1>
          <p className="text-sm text-gray-500">Automated job applications</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="card w-full max-w-sm p-6 flex flex-col gap-4">
        <div>
          <label className="form-label" htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            className="form-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
            required
          />
        </div>

        <div>
          <label className="form-label" htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            className="form-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        {error && <p className="form-error">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="bg-brand-600 text-white hover:bg-brand-700 rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {loading ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
