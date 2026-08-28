import React from 'react'
import { useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  User,
  Search,
  ListChecks,
  History,
  Briefcase,
  LogOut,
} from 'lucide-react'

interface NavCard {
  href: string
  label: string
  description: string
  icon: React.ReactNode
  color: string
  bg: string
}

const cards: NavCard[] = [
  {
    href: '/dashboard',
    label: 'Dashboard',
    description: 'Stats overview and bot status',
    icon: <LayoutDashboard className="h-7 w-7" />,
    color: 'text-brand-600',
    bg: 'bg-brand-50 group-hover:bg-brand-100',
  },
  {
    href: '/profile',
    label: 'Profile',
    description: 'Your info, resume and preferences',
    icon: <User className="h-7 w-7" />,
    color: 'text-purple-600',
    bg: 'bg-purple-50 group-hover:bg-purple-100',
  },
  {
    href: '/scan',
    label: 'Apply to Jobs',
    description: 'Automatically find and apply to matching positions',
    icon: <Search className="h-7 w-7" />,
    color: 'text-green-600',
    bg: 'bg-green-50 group-hover:bg-green-100',
  },
  {
    href: '/queue',
    label: 'Job Queue',
    description: 'Review and apply to matched jobs',
    icon: <ListChecks className="h-7 w-7" />,
    color: 'text-yellow-600',
    bg: 'bg-yellow-50 group-hover:bg-yellow-100',
  },
  {
    href: '/history',
    label: 'History',
    description: 'Applied and dismissed jobs',
    icon: <History className="h-7 w-7" />,
    color: 'text-gray-600',
    bg: 'bg-gray-100 group-hover:bg-gray-200',
  },
]

interface HomeProps {
  onLogout: () => void
}

export default function Home({ onLogout }: HomeProps) {
  const navigate = useNavigate()

  async function handleLogout() {
    await window.electronAPI.logout()
    onLogout()
  }

  return (
    <div className="h-full flex flex-col items-center justify-center bg-gray-50 px-6 relative">
      <button
        onClick={handleLogout}
        className="absolute top-6 right-6 flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 transition-colors"
        title="Log out"
      >
        <LogOut className="h-4 w-4" />
        Log out
      </button>

      {/* Logo + title */}
      <div className="flex items-center gap-3 mb-10">
        <div className="h-12 w-12 rounded-2xl bg-brand-600 flex items-center justify-center shadow-md">
          <Briefcase className="h-6 w-6 text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Job Hunter</h1>
          <p className="text-sm text-gray-500">Automated job applications</p>
        </div>
      </div>

      {/* Card grid */}
      <div className="w-full max-w-lg grid grid-cols-2 gap-4">
        {cards.slice(0, 4).map((card) => (
          <button
            key={card.href}
            onClick={() => navigate(card.href)}
            className="group card p-6 text-left flex flex-col gap-4 hover:shadow-md hover:border-brand-200 transition-all duration-150 cursor-pointer"
          >
            <div className={['h-12 w-12 rounded-xl flex items-center justify-center transition-colors', card.bg].join(' ')}>
              <span className={card.color}>{card.icon}</span>
            </div>
            <div>
              <p className="text-sm font-semibold text-gray-900">{card.label}</p>
              <p className="text-xs text-gray-500 mt-0.5">{card.description}</p>
            </div>
          </button>
        ))}

        {/* History card centered below */}
        <button
          onClick={() => navigate(cards[4].href)}
          className="group card p-6 text-left flex flex-col gap-4 hover:shadow-md hover:border-brand-200 transition-all duration-150 cursor-pointer col-start-1 col-span-2 flex-row items-center"
        >
          <div className={['h-12 w-12 rounded-xl flex items-center justify-center transition-colors shrink-0', cards[4].bg].join(' ')}>
            <span className={cards[4].color}>{cards[4].icon}</span>
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900">{cards[4].label}</p>
            <p className="text-xs text-gray-500 mt-0.5">{cards[4].description}</p>
          </div>
        </button>
      </div>
    </div>
  )
}
