'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { ExternalLink, Server, type LucideIcon } from 'lucide-react'
import { InventoryTileIcon } from '@/components/inventory-catalog/tile-icon'
import { useI18n } from '@/components/providers/i18n-provider'
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { pluginPlatforms } from '@/lib/inventory-catalog/platforms'
import { nativeJobNames } from '@/lib/job-builder/native-job-types'

export type JobMenuPlatforms = { nativeIcons: string[]; configuredPlatforms: string[]; webJobsUrl: string | null; discoveryAvailable: boolean }
export type JobMenuStatus = 'loading' | 'ready' | 'error'
type Choice = { key: string; name: string; href: string; external?: boolean }

export function JobMenuIcon({platform, options, fallback = Server}: {platform: string; options: JobMenuPlatforms | null; fallback?: LucideIcon}) {
  return <InventoryTileIcon platform={platform} native={!!options?.nativeIcons.includes(platform)} fallback={fallback} size={18}/>
}

export function VirtualMachineJobMenu({ options, rev3, status, retry }: {
  options: JobMenuPlatforms | null; rev3: boolean; status: JobMenuStatus; retry: () => void
}) {
  const { t } = useI18n()
  const configured = new Set(options?.configuredPlatforms)
  const choices: Choice[] = [
    { key: 'vmware', name: 'VMware vSphere', href: '/vbr/jobs/create' },
    { key: 'hyperv', name: 'Microsoft Hyper-V', href: '/vbr/jobs/create?platform=hyperv' },
  ]
  if (rev3) {
    if (configured.has('proxmox')) choices.push({ key: 'proxmox', name: 'Proxmox VE', href: '/vbr/jobs/new/proxmox' })
    choices.push(
      { key: 'openstack', name: nativeJobNames.RedHatOpenStackBackupJob, href: '/vbr/jobs/native?type=RedHatOpenStackBackupJob' },
      { key: 'virtuozzo', name: nativeJobNames.VirtuozzoBackupJob, href: '/vbr/jobs/native?type=VirtuozzoBackupJob' },
    )
    if (options?.webJobsUrl) {
      for (const platform of pluginPlatforms) {
        if (configured.has(platform.key) && !['aws', 'azure', 'gcp'].includes(platform.key) && !choices.some(choice => choice.key === platform.key)) {
          choices.push({ key: platform.key, name: platform.name, href: options.webJobsUrl, external: true })
        }
      }
    }
  }
  function items(rows: Choice[]) {
    return rows.map(choice => {
      const icon = <JobMenuIcon platform={choice.key} options={options}/>
      return <DropdownMenuItem key={choice.key} asChild>
        {choice.external ? <a href={choice.href} target="_blank" rel="noopener noreferrer">
          {icon}<span className="flex flex-1 flex-col">{t(choice.name)}<small className="text-muted-foreground">{t('VBR Web UI')} · {t('Jobs')}</small></span><ExternalLink size={14}/>
        </a> : <Link href={choice.href}>{icon}{t(choice.name)}</Link>}
      </DropdownMenuItem>
    })
  }
  const connected = choices.filter(choice => configured.has(choice.key))
  const other = choices.filter(choice => !configured.has(choice.key))
  return <>
    {status !== 'ready' && <DropdownMenuLabel role="status" className="text-muted-foreground">
      {t(status === 'loading' ? 'Reading inventory…' : 'Inventory is unavailable.')}
    </DropdownMenuLabel>}
    {status === 'error' && <DropdownMenuItem onSelect={event => { event.preventDefault(); retry() }}>{t('Retry')}</DropdownMenuItem>}
    {connected.length > 0 && <><DropdownMenuLabel>{t('Configured sources')}</DropdownMenuLabel>{items(connected)}</>}
    {connected.length > 0 && other.length > 0 && <><DropdownMenuSeparator/><DropdownMenuLabel>{t('Other platforms')}</DropdownMenuLabel></>}
    {items(other)}
  </>
}
