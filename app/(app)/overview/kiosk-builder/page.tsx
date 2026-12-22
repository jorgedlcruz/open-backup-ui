// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { LabsCanvas } from '@/components/labs/labs-canvas'
import { sessionKeys } from '@/lib/data-sources/model'
import { getRequestI18n } from '@/lib/i18n/server'
import { catalog } from '@/lib/server/data-sources'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `${t('Kiosk Builder')} | ${t('Protection Pulse')} | Open Backup UI` }
}

export default async function KioskBuilderPage() {
  const jar = await cookies()
  const sources = catalog(jar)
  const hasVbr = sources.some(source => source.type === 'vbr')
  const hasVb365 = sources.some(source => source.type === 'vb365')
  const hasAzure = sources.some(source => source.type === 'vbazure')
  if (!hasVbr && !hasVb365 && !hasAzure) redirect('/settings/data-sources')

  const vb365Source = hasVb365 ? jar.get(sessionKeys.vb365.id)?.value : undefined
  const azureSource = hasAzure ? sources.find(source => source.type === 'vbazure' && source.selected)?.id ?? jar.get(sessionKeys.vbazure.id)?.value : undefined
  // Existing VBR and mixed-platform workspaces already have a saved canvas at this key.
  const sourceScope = hasVbr
    ? jar.get(sessionKeys.vbr.id)?.value ?? 'environment'
    : hasVb365 ? `vb365:${vb365Source ?? 'unselected'}` : `vbazure:${azureSource ?? 'unselected'}`
  return <LabsCanvas key={JSON.stringify([sourceScope, vb365Source, hasVb365, azureSource, hasAzure])}
    sourceScope={sourceScope} hasVbr={hasVbr} hasVb365={hasVb365} hasAzure={hasAzure} />
}
