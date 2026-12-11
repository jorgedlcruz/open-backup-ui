// Open Backup UI v1.5.0
import type { HistorySource } from './history'

export interface HorizonWorkload {
  id: string
  source: HistorySource
  category: string
  name: string
  status: 'found' | 'none' | 'unknown'
  point?: { id: string; at: string; href: string }
}

export interface RecoveryHorizon {
  rows: HorizonWorkload[]
  complete: boolean
  warnings: string[]
}

export function parseHorizonDate(value: string | null, now = new Date()) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return null
  const end = new Date(value + 'T23:59:59.999Z')
  if (!Number.isFinite(end.getTime()) || end.toISOString().slice(0, 10) !== value) return null
  const today = now.toISOString().slice(0, 10)
  if (value > today) return null
  return { date: value, through: value === today ? now.toISOString() : end.toISOString() }
}
