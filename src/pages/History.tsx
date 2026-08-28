import React from 'react'
import { Topbar } from '../components/layout/Topbar'

export default function History() {
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Topbar title="History" />
      <div className="flex-1 overflow-y-auto p-6">
        <div className="card p-10 text-center text-sm text-gray-400 italic">
          Applied and dismissed jobs will appear here. Coming in Step 8.
        </div>
      </div>
    </div>
  )
}
