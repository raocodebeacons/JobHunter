import React, { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import Login from './pages/Login'
import Home from './pages/Home'
import Dashboard from './pages/Dashboard'
import Profile from './pages/Profile'
import ApplyToJobs from './pages/ApplyToJobs'
import Queue from './pages/Queue'
import History from './pages/History'
import type { CurrentUser } from './electron'

export default function App() {
  const [user, setUser] = useState<CurrentUser | null | undefined>(undefined)
  const [sessionNotice, setSessionNotice] = useState<string | undefined>(undefined)

  useEffect(() => {
    window.electronAPI.getCurrentUser().then(setUser)
  }, [])

  // Every authenticated IPC call already rejects once the session's TTL passes
  // (requireAuth() in the main process), but nothing was proactively acting on
  // that — pages just kept silently failing in the background. Poll session
  // validity while logged in and kick back to Login with an explanation as soon
  // as it's gone, instead of waiting for the user to notice something's broken.
  useEffect(() => {
    if (!user) return
    const id = setInterval(async () => {
      const current = await window.electronAPI.getCurrentUser()
      if (!current) {
        setSessionNotice('Your session has expired. Please log in again.')
        setUser(null)
      }
    }, 20000)
    return () => clearInterval(id)
  }, [user])

  if (user === undefined) {
    return (
      <div className="h-screen bg-gray-50 flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-gray-200 border-t-brand-600 animate-spin" />
      </div>
    )
  }

  return (
    <HashRouter>
      <div className="h-screen bg-gray-50 overflow-hidden">
        <Routes>
          <Route
            path="/login"
            element={user ? <Navigate to="/" replace /> : (
              <Login
                onLogin={(u) => { setSessionNotice(undefined); setUser(u) }}
                notice={sessionNotice}
              />
            )}
          />
          {!user ? (
            <Route path="*" element={<Navigate to="/login" replace />} />
          ) : (
            <>
              <Route path="/"          element={<Home onLogout={() => setUser(null)} />} />
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/profile"   element={<Profile />} />
              <Route path="/scan"      element={<ApplyToJobs />} />
              <Route path="/queue"     element={<Queue />} />
              <Route path="/history"   element={<History />} />
              <Route path="*"          element={<Navigate to="/" replace />} />
            </>
          )}
        </Routes>
      </div>
    </HashRouter>
  )
}
