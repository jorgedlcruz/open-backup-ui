// Open Backup UI v1.5.0
import type { HistorySource } from './history'
import { matchesPulseCategory, pulseActivityCategories, type PulseFilters } from './pulse-filters'

export type RecoveryEvidenceRow = {
  id: string
  source: HistorySource
  kind: 'vm-verified' | 'recovery-session' | 'item-restored' | 'preview' | 'download'
  name: string
  at: string
  href: string
  category?: string
  workload?: string
  location?: string
  itemType?: string
  destination?: string
  reportedPath?: string
  timeBasis?: 'session-start' | 'session-end'
  sessionId?: string
  sessionType?: string
  status?: string
  reportedRestoredCount?: number
}

export type RecoveryEvidence = {
  rows: RecoveryEvidenceRow[]
  complete: boolean
  warnings: string[]
}

export type RecoveryEvidenceView = 'results' | 'vbm-sessions' | 'preview' | 'download'
export const readHistoryWarning = 'Some Open Backup UI read activity could not be checked.'
export const restoreHistoryWarning = 'Some Microsoft 365 restore sessions or item events could not be checked.'
export const vbmSessionHistoryWarning = 'Microsoft 365 recovery session history is incomplete for this period.'
export const vbrRecoveryWarning = 'VBR recovery session history is incomplete for this period.'
export const verificationHistoryWarning = 'SureBackup history is incomplete for this period.'
export const verificationTasksWarning = 'Some SureBackup sessions did not report VM-level results.'

export function selectRecoveryEvidence(data: RecoveryEvidence, view: RecoveryEvidenceView, filters: PulseFilters) {
  const warnings = new Set(data.warnings.filter(message => {
    if (message === readHistoryWarning) return view === 'preview' || view === 'download'
    if (message === vbmSessionHistoryWarning) return view === 'results' || view === 'vbm-sessions'
    if (message === restoreHistoryWarning || message === vbrRecoveryWarning ||
        message === verificationHistoryWarning || message === verificationTasksWarning) return view === 'results'
    return true
  }))
  if (!data.complete && !data.warnings.length) warnings.add('Partial')
  const unknownWorkloadKinds = new Set<RecoveryEvidenceRow['kind']>()
  const rows = data.rows.filter(row => {
    if (!filters.platforms.includes(row.source)) return false
    const inView = view === 'results' ? row.kind === 'vm-verified' || row.kind === 'item-restored' || row.kind === 'recovery-session'
      : view === 'vbm-sessions' ? row.source === 'vbm' && row.kind === 'recovery-session' : row.kind === view
    if (!inView) return false
    if (filters.allCategories && !pulseActivityCategories(filters,row.source).length) return true
    if (row.category) return filters.categories.includes(row.category)
    // Exchange can omit the mailbox owner type. Selecting both possible owners
    // covers the record, and filtering for sites or teams cannot include it.
    if (row.workload === 'Exchange') {
      const user = filters.categories.includes('vbm-User')
      const group = filters.categories.includes('vbm-Group')
      if (user && group) return true
      if (!user && !group) return false
    }
    warnings.add('Workload type unavailable')
    unknownWorkloadKinds.add(row.kind)
    return false
  })
  return { rows, warnings: [...warnings], unknownWorkloadKinds }
}

export function recoveryMetrics(source: HistorySource, selected: ReturnType<typeof selectRecoveryEvidence> | undefined, filters: PulseFilters) {
  const metrics: [RecoveryEvidenceRow['kind'], string][] = []
  if (source === 'vbr') {
    metrics.push(['recovery-session','VBR recovery sessions'])
    if (matchesPulseCategory(filters,source,'vbr-vms')) metrics.push(['vm-verified','SureBackup passes'])
  } else {
    metrics.push(['recovery-session','Microsoft 365 restore sessions'], ['item-restored','Named items restored'])
  }
  return metrics.map(([kind,label]) => {
    const count = selected?.rows.filter(row => row.source === source && row.kind === kind).length
    const partial = selected?.warnings.some(warning => {
      if (warning === 'Workload type unavailable' && selected.unknownWorkloadKinds.size) return selected.unknownWorkloadKinds.has(kind)
      if (warning === restoreHistoryWarning) return kind === 'item-restored'
      if (warning === vbmSessionHistoryWarning) return kind === 'recovery-session'
      if (warning === verificationHistoryWarning || warning === verificationTasksWarning) return kind === 'vm-verified'
      if (warning === vbrRecoveryWarning) return kind === 'recovery-session'
      return true
    })
    return {kind, label, partial, count: partial && count === 0 ? undefined : count}
  })
}

export function microsoft365SessionMetric(data: RecoveryEvidence | undefined, filters: PulseFilters) {
  const selected = data && selectRecoveryEvidence(data, 'vbm-sessions', filters)
  return recoveryMetrics('vbm', selected, filters)[0]
}
