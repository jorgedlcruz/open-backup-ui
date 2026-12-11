// Open Backup UI v1.5.0
import { enumLabel, type Translator } from '../i18n/presentation'
import type { InspectionJob } from './model'

export function inspectionJobOptions(t: Translator, jobs: InspectionJob[], selected: string[]) {
  const names = new Map<string, string | undefined>(jobs.map(job => [job.id, job.name?.trim()]))
  for (const id of selected) if (!names.has(id)) names.set(id, undefined)

  const unknown = t('Unknown job')
  const groups = new Map<string, string[]>()
  for (const [id, name] of names) {
    const label = !name || name === 'Unknown job' || name.toLowerCase() === id.toLowerCase() ? unknown : name
    const group = groups.get(label)
    if (group) group.push(id)
    else groups.set(label, [id])
  }
  return [...groups].flatMap(([name, ids]) => {
    const distinguish = name === unknown || ids.length > 1
    const suffixes = new Set(ids.map(id => id.slice(-8)))
    return ids.map(id => {
      const identifier = suffixes.size === ids.length ? id.slice(-8) : id
      return { value: id, label: distinguish ? name + ' · ' + identifier : name, searchText: id }
    })
  })
}

export function inspectionTypeLabel(t: Translator, value: string) {
  switch (value) {
    case 'Windows agent computer': return t('Agent computer') + ' (' + t('Windows') + ')'
    case 'Linux agent computer': return t('Agent computer') + ' (' + t('Linux') + ')'
    case 'FileBackupCopy': return t('{provider} backup copy', { provider: t('File') })
    case 'VSphereBackupCopy': return t('{provider} backup copy', { provider: 'VMware' })
    case 'HyperVBackupCopy': return t('{provider} backup copy', { provider: 'Hyper-V' })
  }
  const known = enumLabel(t, value)
  if (known !== value) return known
  if (/[\s-]/.test(value)) return t(value)
  // Keep product spelling when an unrecognized API type combines a brand and a suffix.
  return value.split(/(VMware|vSphere|SureBackup|OneDrive|SharePoint|MongoDB)/)
    .map((part, index) => index % 2 ? part : part.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2'))
    .filter(Boolean).join(' ')
}

export function inspectionTypeOptions(t: Translator, values: string[]) {
  const choices = values.map(value => ({ value, label: inspectionTypeLabel(t, value) }))
  const counts = new Map<string, number>()
  for (const { label } of choices) counts.set(label, (counts.get(label) ?? 0) + 1)
  return choices.map(({ value, label }) => ({ value, label: counts.get(label)! > 1 ? label + ' (' + value + ')' : label }))
}
