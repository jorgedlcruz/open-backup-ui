'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import type { LucideIcon } from 'lucide-react'
import { ArrowUpRight, Camera, DatabaseBackup, Archive, RadioTower, CircleDot } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CostCategory } from '@/lib/vbazure/costs'
import type { AzureStatus, AzureProtection, AzureInventory } from '@/lib/vbazure/model'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

// Use the same category colors in the map summary, history and spend breakdown.
export const costColors: Record<CostCategory, string> = {
  snapshotCost: 'var(--chart-1)', backupCost: 'var(--chart-2)', archiveCost: 'var(--chart-4)',
  continuousBackupCost: 'color-mix(in srgb, var(--chart-2) 48%, var(--chart-4))',
  trafficCost: 'var(--chart-3)', transactionCost: 'var(--chart-5)',
}

export const labels = { success:'Success', warning:'Warning', failed:'Failed', running:'Running', other:'Unknown' }
const tones = { success:ops.success, warning:ops.warning, failed:ops.danger, running:ops.active, other:ops.neutral }
const icons = { Snapshot:Camera, Backup:DatabaseBackup, Archive, Continuous:RadioTower, Other:CircleDot }
export function useAzureFormats() {
  const { formatDate, formatNumber } = useI18n()
  const number = (value?: number) => value == null ? '—' : formatNumber(value)
  const stamp = (value?: string) => value ? formatDate(value, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23',
  }) : '—'
  function bytes(value?: number) {
    if (value == null) return '—'
    const unit = Math.max(0, Math.min(5, Math.floor(Math.log2(value || 1) / 10)))
    return formatNumber(value / 1024**unit, { maximumFractionDigits: 1 }) + ' ' + ['B','KiB','MiB','GiB','TiB','PiB'][unit]
  }
  const rate = (value?: number) => value == null ? '—' : bytes(value) + '/s'
  return { number, stamp, bytes, rate }
}
export function duration(at?: string, end?: string) {
  if (!at || !end) return '—'
  const seconds = Math.max(0, Math.round((Date.parse(end) - Date.parse(at)) / 1000))
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(v=>String(v).padStart(2,'0')).join(':')
}
export function Status({status}: {status: AzureStatus}) {
  const { t } = useI18n()
  return <span className={cn(ops.badge, tones[status])}><i className={ops.dot}/>{t(labels[status])}</span>
}
export function Protection({kinds}: {kinds: AzureProtection[]}) {
  const { t } = useI18n()
  return <div className={styles.tags}>{kinds.length ? kinds.map(kind => {
    const Icon = icons[kind]
    return <span className={styles.kind} data-kind={kind} key={kind}><Icon size={13}/>{t(kind)}</span>
  }) : <span className={ops.neutral}>{t('Not reported')}</span>}</div>
}
export function Metric({title, icon:Icon, value, note, href, tone}: {
  title:string; icon:LucideIcon; value:string|number; note:string; href:string; tone?: AzureStatus
}) {
  const { formatNumber } = useI18n()
  return <Link prefetch={false} href={href} className={cn(ops.metric, styles.metric)}>
    <div className={ops.metricLabel}>{title}<Icon size={17}/></div>
    <div className={cn(ops.metricValue, tone && tones[tone])}>{typeof value === 'number' ? formatNumber(value) : value}<ArrowUpRight size={16}/></div>
    <p>{note}</p>
  </Link>
}
// Only match messages composed by the Azure collectors. Preserve the original text for unknown warnings.
const inventoryIssues: Record<string,string> = {
  'inventory is incomplete.':'Partial inventory',
  'inventory contains records without an ID.':'Some inventory records have no ID.',
  'policy inventory is incomplete.':'The appliance returned an incomplete policy list.',
  'policy membership is incomplete.':'Some policy members are missing.',
  'policy membership contains resources outside the protected inventory.':'Some policy members are outside the protected inventory.',
  'restore point history is incomplete.':'The restore-point list is partial.',
  'restore points include unmatched resources.':'Some restore points could not be matched to a resource.',
  'restore points include records without an ID or date.':'Some restore points have no ID or date.',
  'restore points include conflicting corruption flags.':'Restore point corruption flags conflict.',
}

export function AzureWarning({message}:{message:string}) {
  const { t, formatNumber } = useI18n()
  const family = /^(Virtual machine|Azure SQL|File share|Cosmos DB|PostgreSQL|Virtual network|SLA) (.+\.)$/.exec(message)
  if (family && inventoryIssues[family[2]]) return <>{t(family[1])} · {t(inventoryIssues[family[2]])}</>
  const report = /^(License information|Session summary|Storage usage|Coverage|Policy statistics|Worker statistics|Worker bottleneck information) is unavailable\.$/.exec(message)
  if (report) return <>{t(report[1])} · {t('Unavailable')}</>
  const limit = /^Object session detail is limited to the latest (\d+) runs in this window\.$/.exec(message)
  if (limit) return <>{t('Object session details available for the last {count} runs.',{count:formatNumber(Number(limit[1]))})}</>
  const missing = /^Object-level evidence is incomplete for (\d+) sessions?\.$/.exec(message)
  if (missing) return <>{t('Sessions with incomplete object data')} · {formatNumber(Number(missing[1]))}</>
  return <>{t(message)}</>
}

export function InventoryWarnings({data}:{data:AzureInventory}) {
  const { t, formatNumber } = useI18n()
  return data.warnings.length ? <details className={ops.warnings}><summary>{t('Partial inventory')} · {formatNumber(data.warnings.length)}</summary>
    <ul>{data.warnings.map(text=><li key={text}><AzureWarning message={text}/></li>)}</ul></details> : null
}

export { hrefFor, sessionHref } from '@/lib/vbazure/links'
