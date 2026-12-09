// Open Backup UI v1.4.0
import { enumLabel, type Translator } from '../i18n/presentation'

export function inspectionTypeLabel(t: Translator, value: string) {
  switch (value) {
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
