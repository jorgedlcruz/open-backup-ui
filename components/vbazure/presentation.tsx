'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import { ArrowUpRight, Camera, DatabaseBackup, Archive, RadioTower, CircleDot } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AzureStatus, AzureProtection, AzureInventory } from '@/lib/vbazure/model'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

export const labels = { success:'Success', warning:'Warning', failed:'Failed', running:'Running', other:'Unknown' }
const tones = { success:ops.success, warning:ops.warning, failed:ops.danger, running:ops.active, other:ops.neutral }
const icons = { Snapshot:Camera, Backup:DatabaseBackup, Archive, Continuous:RadioTower, Other:CircleDot }
export const number = (value?: number) => value == null ? '—' : value.toLocaleString()
export function stamp(value?: string) {
  return value ? new Date(value).toLocaleString(undefined, {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit',timeZone:'UTC',hourCycle:'h23'}) : '—'
}
export function bytes(value?: number) {
  if (value == null) return '—'
  const unit = Math.max(0, Math.min(5, Math.floor(Math.log2(value || 1) / 10)))
  return (value / 1024**unit).toLocaleString(undefined,{maximumFractionDigits:1}) + ' ' + ['B','KiB','MiB','GiB','TiB','PiB'][unit]
}
export function duration(at?: string, end?: string) {
  if (!at || !end) return '—'
  const seconds = Math.max(0, Math.round((Date.parse(end) - Date.parse(at)) / 1000))
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(v=>String(v).padStart(2,'0')).join(':')
}
export function Status({status}: {status: AzureStatus}) {
  return <span className={cn(ops.badge, tones[status])}><i className={ops.dot}/>{labels[status]}</span>
}
export function Protection({kinds}: {kinds: AzureProtection[]}) {
  return <div className={styles.tags}>{kinds.length ? kinds.map(kind => {
    const Icon = icons[kind]
    return <span className={styles.kind} data-kind={kind} key={kind}><Icon size={13}/>{kind}</span>
  }) : <span className={ops.neutral}>Not reported</span>}</div>
}
export function Metric({title, icon:Icon, value, note, href, tone}: {
  title:string; icon:LucideIcon; value:string|number; note:string; href:string; tone?: AzureStatus
}) {
  return <Link prefetch={false} href={href} className={cn(ops.metric, styles.metric)}>
    <div className={ops.metricLabel}>{title}<Icon size={17}/></div>
    <div className={cn(ops.metricValue, tone && tones[tone])}>{value}<ArrowUpRight size={16}/></div>
    <p>{note}</p>
  </Link>
}
export function InventoryWarnings({data}:{data:AzureInventory}) {
  return data.warnings.length ? <details className={ops.warnings}><summary>Partial Azure inventory · {data.warnings.length} notices</summary>
    <ul>{data.warnings.map(text=><li key={text}>{text}</li>)}</ul></details> : null
}

export function hrefFor(view:'jobs'|'sessions'|'objects'|'atlas', params: Record<string, string>) {
  return '/vbazure/' + view + '?' + new URLSearchParams(params)
}
