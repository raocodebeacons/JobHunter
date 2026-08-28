import React, { useState } from 'react'
import type { AppliedPerDay } from '../../electron.d'

const DAYS = 14
const WIDTH = 560
const HEIGHT = 140
const BAR_GAP = 4

interface AppliedChartProps {
  data: AppliedPerDay[]
}

// 'YYYY-MM-DD' local calendar-day key — matches how the backend keys these dates
// (see electron/db/queries/jobs.ts). Deliberately not toISOString()/new Date(dateOnlyString):
// both are UTC-based and silently shift by a day in any timezone behind UTC.
function localDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function AppliedChart({ data }: AppliedChartProps) {
  const [hover, setHover] = useState<number | null>(null)

  const byDate = new Map(data.map(d => [d.date, d.count]))
  const today = new Date()
  const series = Array.from({ length: DAYS }, (_, i) => {
    const d = new Date(today)
    d.setDate(d.getDate() - (DAYS - 1 - i))
    const key = localDateKey(d)
    return { date: key, count: byDate.get(key) ?? 0 }
  })

  const max = Math.max(1, ...series.map(s => s.count))
  const barWidth = (WIDTH - BAR_GAP * (DAYS - 1)) / DAYS
  const baselineY = HEIGHT - 20

  return (
    <div className="relative select-none">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full h-36" preserveAspectRatio="none">
        <line x1="0" y1={baselineY} x2={WIDTH} y2={baselineY} stroke="#e5e7eb" strokeWidth="1" />
        {series.map((s, i) => {
          const barHeight = Math.max(2, (s.count / max) * (baselineY - 10))
          const x = i * (barWidth + BAR_GAP)
          const y = baselineY - barHeight
          return (
            <rect
              key={s.date}
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              rx={3}
              ry={3}
              className={hover === i ? 'fill-brand-700' : 'fill-brand-500'}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          )
        })}
      </svg>

      <div className="flex mt-1">
        {series.map((s, i) => (
          <span
            key={s.date}
            className="text-[10px] text-gray-400 text-center"
            style={{ width: `${100 / DAYS}%` }}
          >
            {i % 2 === 0 || i === DAYS - 1 ? parseDateKey(s.date).getDate() : ''}
          </span>
        ))}
      </div>

      {hover !== null && (
        <div
          className="absolute -top-7 bg-gray-900 text-white text-[11px] px-2 py-1 rounded shadow pointer-events-none whitespace-nowrap"
          style={{ left: `${(hover + 0.5) * (100 / DAYS)}%`, transform: 'translateX(-50%)' }}
        >
          {series[hover].count} applied · {parseDateKey(series[hover].date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </div>
      )}
    </div>
  )
}
