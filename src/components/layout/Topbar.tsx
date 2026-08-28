import React from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

interface TopbarProps {
  title: string
  showBack?: boolean
  actions?: React.ReactNode
}

export function Topbar({ title, showBack = true, actions }: TopbarProps) {
  const navigate = useNavigate()

  return (
    <div className="h-16 shrink-0 flex items-center gap-3 px-6 bg-white border-b border-gray-200">
      {showBack && (
        <button
          onClick={() => navigate('/')}
          className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
          title="Back to home"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}
      <h1 className="text-lg font-semibold text-gray-900 flex-1">{title}</h1>
      {actions && <div className="flex items-center gap-3">{actions}</div>}
    </div>
  )
}
