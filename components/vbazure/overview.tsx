'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Activity, ArrowUpRight, BriefcaseBusiness, DatabaseBackup, HardDrive, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react'
import { Empty, Notice, Panel } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import paths from '@/components/one-alarms/world-paths.json'
import { inspectionDates } from '@/lib/protection-inspection/model'
import { cn } from '@/lib/utils'
import { regionAnchor } from '@/lib/vbazure/cost-regions'
import { costTotalsByCurrency } from '@/lib/vbazure/costs'
import type { AzureInventory, AzureSession, AzureStatus } from '@/lib/vbazure/model'
import { sessionHref } from '@/lib/vbazure/links'
import { AzureHeader } from './azure-header'
import { duration, hrefFor, InventoryWarnings, labels, Metric, Protection, Status, useAzureFormats } from './presentation'
import { useAzureCosts } from './use-costs'
import { useAzureInventory } from './use-inventory'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './overview.module.css'

const colors = {
  success: 'var(--ops-chart-success)', warning: 'var(--ops-chart-warning)', failed: 'var(--ops-chart-danger)',
  running: 'var(--ops-chart-active)', other: 'var(--muted-foreground)',
}
const states = Object.keys(colors) as AzureStatus[]
const counters = () => ({ success: 0, warning: 0, failed: 0, running: 0, other: 0 })

function dailyActivity(sessions: AzureSession[], asOf: string, days: 7 | 30) {
  const totals = counters()
  const series = inspectionDates(asOf, days).map(date => ({ date, counts: counters(), total: 0 }))
  const byDate = new Map(series.map(day => [day.date, day]))
  for (const session of sessions) {
    const day = byDate.get(session.at.slice(0, 10))
    if (!day) continue
    day.counts[session.status]++
    day.total++
    totals[session.status]++
  }
  const max = Math.max(...series.map(day => day.total))
  const step = Math.max(1, Math.ceil(max / 4))
  return { series, totals, step, max }
}

function More({ href, label }: { href: string; label: string }) {
  return <Link prefetch={false} className={ui.headerLink} href={href}>{label}<ArrowUpRight size={14} /></Link>
}

function SessionActivity({ inventory, days, setDays, date, setDate }: {
  inventory: AzureInventory; days: 7 | 30; setDays: (days: 7 | 30) => void; date: string; setDate: (date: string) => void
}) {
  const { number } = useAzureFormats()
  const { t, formatDate } = useI18n()
  const { series, totals, step, max } = useMemo(() => dailyActivity(inventory.sessions, inventory.asOf, days), [inventory, days])
  const statuses = states.filter(status => status !== 'other' || totals.other)
  return <Panel title={t('Session activity')} subtitle={t('Select a day to inspect its sessions in UTC.')}
    action={<label className={ui.selector}>{t('Time window')}<select value={days} onChange={event => setDays(event.target.value === '7' ? 7 : 30)}>
      <option value="7">{t('7 days')}</option><option value="30">{t('30 days')}</option>
    </select></label>}>
    <div className={ui.numbers}>
      {statuses.map(state => <Link key={state} href={hrefFor('sessions', { status: state, days: String(days) })}>
        <i style={{ background: colors[state] }} /><strong>{number(totals[state])}</strong>{t(labels[state])}
      </Link>)}
    </div>
    {!max ? <Empty>{t('No sessions')}</Empty> : <div className={styles.activity}>
      {[0, 1, 2, 3, 4].map(tick => <div key={tick} aria-hidden="true" className={styles.gridline} style={{ bottom: tick * 25 + '%' }}>
        <span>{number(tick * step)}</span></div>)}
      {series.map((day, index) => {
        const label = formatDate(day.date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
        const entries = statuses.filter(state => day.counts[state])
        const text = entries.map(state => t(labels[state]) + ' ' + number(day.counts[state])).join(' · ') || t('No sessions')
        return <button key={day.date} type="button" className={styles.column} aria-label={label + ', ' + text}
          aria-pressed={day.date === date} onClick={() => setDate(day.date === date ? '' : day.date)}>
          <span className={styles.stack} style={{ height: day.total / (step * 4) * 100 + '%' }}>
            {entries.map(state => <span key={state} style={{ background: colors[state], flex: day.counts[state] }} />)}
          </span>
          {(days === 7 || index % 5 === 4 || !index) && <span className={styles.tick} aria-hidden="true">{label}</span>}
          <span className={styles.tip} aria-hidden="true" data-edge={index < days / 4 ? 'start' : index >= days * .75 ? 'end' : ''}>
            <strong>{label} · {t('Sessions')} {number(day.total)}</strong>
            {entries.map(state => <span key={state}><i style={{ background: colors[state] }} />{t(labels[state])}<b>{number(day.counts[state])}</b></span>)}
          </span>
        </button>
      })}
    </div>}
  </Panel>
}

function Predictions({ costs }: { costs: ReturnType<typeof useAzureCosts> }) {
  const { number } = useAzureFormats()
  const { t, formatNumber } = useI18n()
  const [currency, setCurrency] = useState('')
  const data = costs.data?.data
  const totals = useMemo(() => data && costTotalsByCurrency(data).filter(value => value.total !== null), [data])
  const unit = totals?.find(value => value.currency === currency) ?? totals?.[0]
  const partial = data?.warnings?.length || data?.estimates.some(policy => policy.enabled &&
    (policy.issue || policy.rows.some(row => row.total === null)))
  const money = (value: number) => unit ? formatNumber(value, { style: 'currency', currency: unit.currency }) : '—'
  const atlas = '/vbazure/cost-atlas' + (unit ? '?' + new URLSearchParams({ currency: unit.currency }) : '')
  return <Panel title={t('Cost Atlas')} subtitle={t('Estimated monthly cost by workload region.')}
    action={<More href={atlas} label={t('View details')} />} className={styles.predictions}>
    {costs.error ? <Empty>{t('No cost estimates available.')} <button type="button" className={ui.headerLink} onClick={() => costs.refresh()}>{t('Refresh')}</button></Empty>
      : !data ? <Empty><Loader2 size={18} className="animate-spin" />{t('Loading…')}</Empty>
      : !unit || unit.total === null ? <Empty>{t('No cost estimates available.')} <More href={atlas} label={t('Cost Atlas')} /></Empty>
      : <div className={ui.inset}>
        <div className={styles.forecast}>
          <div>
            {totals && totals.length > 1 ? <select aria-label={t('Currency')} value={unit.currency} onChange={event => setCurrency(event.target.value)}>
              {totals.map(item => <option key={item.currency}>{item.currency}</option>)}
            </select> : <small>{unit.currency}</small>}
            <strong>{money(unit.total)}</strong>
            <span>{partial ? t('Partial') : t('Estimated')} · {t('Regions')} {number(unit.regions.length)}</span>
          </div>
          <Link href={atlas} prefetch={false} aria-label={t('Cost Atlas')}>
            <svg viewBox="0 0 720 300" aria-hidden="true">
              <g fill="currentColor">{paths.map((path, index) => <path d={path} key={index} />)}</g>
              {unit.regions.map(region => {
                const point = regionAnchor(region.name)
                return point && <circle key={region.name} cx={point.x} cy={point.y} r={9 + Math.sqrt(region.total / (unit.total || 1)) * 8}
                  fill="var(--ops-accent)" stroke="var(--card)" strokeWidth={4} />
              })}
            </svg>
          </Link>
        </div>
        {unit.regions.slice(0, 3).map(region => <Link key={region.name} prefetch={false} className={styles.region}
          href={'/vbazure/cost-atlas?' + new URLSearchParams({ region: region.name, currency: unit.currency })}>
          <span className={ui.line}>{region.name}<strong>{money(region.total)}</strong></span>
          <span className={ui.bar}><span style={{ width: (unit.total ? 100 * region.total / unit.total : 0) + '%' }} /></span>
        </Link>)}
      </div>}
  </Panel>
}

function LatestSessions({ inventory, days, date, reset }: {
  inventory: AzureInventory; days: 7 | 30; date: string; reset: () => void
}) {
  const { stamp } = useAzureFormats()
  const { t, formatDate } = useI18n()
  const first = inspectionDates(inventory.asOf, days)[0]
  const recent = inventory.sessions.filter(session => date ? session.at.startsWith(date) : session.at >= first).slice(0, 4)
  const runHref = (row:AzureSession) => sessionHref(row.id, inventory.policies.find(p=>p.id===row.policyId)?.id,{days:String(days)})
  const label = date && formatDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <Panel title={label ? t('Sessions') + ' · ' + label : t('Latest sessions')}
    action={<div className={ui.tags}>
      {label && <button type="button" className={ui.headerLink} onClick={reset}>{t('Clear')} <X size={12} /></button>}
      <More href={hrefFor('sessions', { ...(date ? { date } : {}), days: String(days) })} label={t('View all')} />
    </div>}>
    {!recent.length ? <Empty>{t('No sessions')}</Empty>
      : <div className={ops.tableScroll}><table className={cn(ops.table, ui.grid, styles.compact)}>
        <thead><tr><th>{t('Job or policy')}</th><th>{t('Start')} (UTC)</th><th>{t('Duration')}</th><th>{t('Result')}</th></tr></thead>
        <tbody>{recent.map(row => <tr key={row.id}>
          <td><Link href={runHref(row)} className={ui.titleLink}>{row.name}</Link>
            <div className={ui.secondary}><Protection kinds={[row.kind]} /></div></td>
          <td><time dateTime={row.at}>{stamp(row.at)}</time></td>
          <td>{duration(row.at, row.end)}</td>
          <td><Link href={runHref(row)} aria-label={t('View session') + ' · ' + row.name}><Status status={row.status} /></Link></td>
        </tr>)}</tbody>
      </table></div>}
  </Panel>
}

function AtlasPreview({ inventory }: { inventory: AzureInventory }) {
  const { number } = useAzureFormats()
  const { t, formatDate } = useI18n()
  const dates = inspectionDates(inventory.asOf, 7)
  const kinds = (['Snapshot', 'Backup', 'Archive', 'Continuous'] as const).map(kind => ({
    kind, count: inventory.objects.filter(item => item.protection.includes(kind)).length,
  })).filter(({ kind, count }) => kind !== 'Continuous' || count)
  return <Panel title={t('Object Atlas')} subtitle={t('Retained points by day · 7 days, UTC')} action={<More href="/vbazure/atlas" label={t('View all')} />}>
    <div className={ui.inset}>
      {!inventory.objects.length ? <Empty>{t('No data')}</Empty>
        : <div className={styles.atlas}>
          <div className={styles.tiles}><span>{t('Object')}</span>{dates.map(date => <span key={date}>
            {formatDate(date, { day: 'numeric', timeZone: 'UTC' })}</span>)}</div>
          {inventory.objects.slice(0, 4).map(item => <Link key={item.id} className={styles.tiles} title={item.name}
            href={hrefFor('objects', { object: item.id })}>
            <strong>{item.name}</strong>
            {dates.map(date => {
              const events = item.points.filter(event => event.at.startsWith(date))
              const failed = events.some(event => event.status === 'failed')
              const state = failed ? 'failed' : events.length ? 'retained' : item.pointsComplete ? 'empty' : 'unknown'
              const text = state === 'unknown' ? t('Unknown') : t('Restore points') + ' ' + number(events.length) + (failed ? ' · ' + t('Corrupted') : '')
              return <span key={date} data-state={state} title={date + ' · ' + text}>{state === 'unknown' ? '?' : number(events.length || undefined)}</span>
            })}
          </Link>)}
        </div>}
      <div className={styles.methods}>{t('Protected objects by method')}</div>
      <div className={styles.kinds}>
        {kinds.map(({ kind, count }) => <Link key={kind} href={hrefFor('objects', { protection: kind })}>
          <strong>{number(count)}</strong><Protection kinds={[kind]} />
        </Link>)}
      </div>
    </div>
  </Panel>
}

function PolicyHealth({ inventory }: { inventory: AzureInventory }) {
  const { number } = useAzureFormats()
  const { t } = useI18n()
  const rank = { failed: 0, warning: 1, running: 2, success: 3, other: 4 }
  const policies = [...inventory.policies].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name))
  return <Panel title={t('Jobs & policies')} action={<div className={ui.tags}>
    <More href="/vbazure/sla" label={t('SLA Radar')} /><More href="/vbazure/jobs" label={t('View all')} />
  </div>}>
    {!policies.length ? <Empty>{t('No data')}</Empty> :
      <div className={ops.tableScroll}><table className={cn(ops.table, ui.grid, styles.compact)}>
        <thead><tr><th>{t('Name')}</th><th>{t('Objects')}</th><th>{t('Protection')}</th><th>{t('Latest result')}</th></tr></thead>
        <tbody>{policies.slice(0, 5).map(job => {
          const sla = job.sla?.filter(item => item.percent != null)
          return <tr key={job.id}>
            <td><Link className={ui.titleLink} href={hrefFor('jobs', { policy: job.id })}>{job.name}</Link>
              <span className={ui.secondary}>{t(job.mode)} · {t(job.type)}{!job.enabled && ' · ' + t('Disabled')}</span></td>
            <td><Link className={ui.titleLink} href={hrefFor('objects', { policy: job.id })}>{number(job.objectCount)}</Link></td>
            <td><Protection kinds={job.protection} />
              {!!sla?.length && <span className={ui.secondary}>SLA · {sla.map(item => t(item.kind) + ' ' + number(item.percent) + '%').join(' · ')}</span>}</td>
            <td><Status status={job.status} /></td>
          </tr>
        })}</tbody>
      </table></div>}
  </Panel>
}

function Coverage({ inventory }: { inventory: AzureInventory }) {
  const { number } = useAzureFormats()
  const { t } = useI18n()
  const workloads = inventory.overview.workloads.filter(item => item.total > 0)
  const total = workloads.reduce((sum, row) => sum + row.total, 0)
  const covered = workloads.reduce((sum, row) => sum + row.protected, 0)
  return <Panel title={t('Workload coverage')} subtitle={t('Appliance coverage report · last day')}>
    {!total ? <Empty>{t('No data')}</Empty> : <div className={ui.breakdown}>
      <div className={ui.ring} style={{ background: 'conic-gradient(var(--ops-chart-success) ' + (100 * covered / total) + '%, var(--border) 0)' }}>
        <div><strong>{number(Math.round(100 * covered / total))}%</strong>{t('Protected')}</div>
      </div>
      <div className={ui.legend}>
        {workloads.map(item => <Link className={ui.line} key={item.type} href={hrefFor('objects', { type: item.type })}>
          {t(item.type)}<strong>{number(item.protected)} / {number(item.total)}</strong>
        </Link>)}
        <div className={cn(ui.line, total > covered ? ops.warning : ops.success)}>{t('Unprotected')}<strong>{number(total - covered)}</strong></div>
      </div>
    </div>}
  </Panel>
}

function waitTime(value?: string) {
  if (!value) return '—'
  if (/^00:00:00\.0*[1-9]/.test(value)) return '<1 s'
  return value.replace(/\.\d+$/, '')
}

function Appliance({ inventory }: { inventory: AzureInventory }) {
  const { bytes, number } = useAzureFormats()
  const { t, formatDate } = useI18n()
  const { license, overview: { storage, workers } } = inventory
  const storageTiers = storage && [
    { label: 'Hot', value: storage.hotBytes, color: 'var(--ops-chart-active)' },
    { label: 'Cool', value: storage.coolBytes, color: 'var(--ops-chart-success)' },
    { label: 'Archive', value: storage.archiveBytes, color: 'var(--ops-chart-warning)' },
  ]
  const limit = license && license.total !== undefined && license.total > 0 ? license.total : undefined
  const external = license?.type === 'ExternalVbr'
  return <div className={styles.appliance}>
    <Panel title={t('Storage usage')} action={<HardDrive size={16} className={ops.neutral} />}>
      {!storage || !storageTiers ? <Empty>{t('Unavailable')}</Empty> : <div className={ui.inset}>
        <strong className={styles.value}>{bytes(storage.totalBytes)}</strong>
        <div className={ui.bar}>{storageTiers.map(tier => <span key={tier.label} style={{ background: tier.color,
          width: (storage.totalBytes ? 100 * tier.value / storage.totalBytes : 0) + '%' }} />)}</div>
        <div className={ui.legend}>{storageTiers.map(tier => <div key={tier.label} className={ui.line}>
          <span><i style={{ background: tier.color }} />{t(tier.label)}</span><strong>{bytes(tier.value)}</strong>
        </div>)}</div>
      </div>}
    </Panel>
    <Panel title={t('License usage')} action={<KeyRound size={16} className={ops.neutral} />}>
      {!license ? <Empty>{t('Unavailable')}</Empty> : <div className={ui.inset}>
        <div className={styles.license}>
          <strong className={styles.value}>{number(license.used)}{limit && ' / ' + number(limit)}</strong>
          <span>{t('instances used')}</span>
        </div>
        {!!limit && license.used !== undefined && <div className={ui.bar}><span style={{ width: Math.min(100, 100 * license.used / limit) + '%' }} /></div>}
        <div className={ui.legend}>
          <div className={ui.line}>{t('License')}<strong>{external ? t('External VBR') : license.type}</strong></div>
          {license.usage.filter(item => item.used > 0).map(item => <div key={item.type} className={ui.line}>{t(item.type)}<strong>{number(item.used)}</strong></div>)}
          {license.expires && <div className={ui.line}>{t('Expires')}<strong>{formatDate(license.expires, { dateStyle: 'medium', timeZone: 'UTC' })}</strong></div>}
          {!limit && <div className={ui.line}>{t('License limit')}<strong>{t('Not reported')}</strong></div>}
        </div>
      </div>}
    </Panel>
    <Panel title={t('Worker activity')} action={<More href="/vbazure/workers" label={t('Worker Insights')} />}>
      {!workers ? <Empty>{t('Unavailable')}</Empty> : <div className={ui.inset}>
        {workers.total !== undefined && <div className={styles.license}>
          <strong className={styles.value}>{number(workers.running)} / {number(workers.total)}</strong>{t('Running')}
        </div>}
        <div className={ui.legend}>
          <div className={ui.line}>{t('Wait time')}<strong>{workers.waitState ? t(workers.waitState) : '—'}</strong></div>
          <div className={ui.line}>{t('Average')} · {t('Maximum')}<strong>{waitTime(workers.averageWait)} · {waitTime(workers.maximumWait)}</strong></div>
          {workers.region && <div className={ui.line}>{t('Region')}<strong>{workers.region}</strong></div>}
          <div className={ui.line}>{t('CPU quota')}<strong>{workers.cpuQuota === 'NoIssues' ? t('No issues') : workers.cpuQuota ? t(workers.cpuQuota) : '—'}</strong></div>
        </div>
      </div>}
    </Panel>
  </div>
}

function Dashboard({ data, costs }: { data: AzureInventory; costs: ReturnType<typeof useAzureCosts> }) {
  const { number } = useAzureFormats()
  const { t } = useI18n()
  const [days, setDays] = useState<7 | 30>(30)
  const [selected, setSelected] = useState('')
  const date = selected && inspectionDates(data.asOf, days).includes(selected) ? selected : ''
  const classic = data.policies.filter(policy => policy.mode === 'Classic').length
  const regions = new Set(data.objects.map(item => item.region).filter(region => region && region !== 'Unknown')).size
  const retained = data.objects.reduce((count, item) => count + item.points.filter(point => point.status === 'retained').length, 0)
  const { totals } = useMemo(() => dailyActivity(data.sessions, data.asOf, 30), [data])
  const completed = totals.success + totals.warning + totals.failed
  const exceptions = totals.warning + totals.failed
  return <>
    <InventoryWarnings data={data} />
    <div className={ops.metrics}>
      <Metric title={t('Protected objects')} icon={ShieldCheck} value={number(data.objects.length)} href="/vbazure/objects"
        note={regions ? t('Regions') + ' ' + number(regions) : t('All object types')} />
      <Metric title={t('Jobs & policies')} icon={BriefcaseBusiness} value={number(data.policies.length)} href="/vbazure/jobs"
        note={t('Classic') + ' ' + number(classic) + ' · ' + t('SLA-based') + ' ' + number(data.policies.length - classic)} />
      <Metric title={t('Restore points')} icon={DatabaseBackup} value={number(retained)} href="/vbazure/atlas?days=30"
        note={t('30 days')} />
      <Metric title={t('Session success')} icon={Activity} value={completed ? number(Math.round(1000 * totals.success / completed) / 10) + '%' : '—'}
        href={exceptions ? '/vbazure/sessions?status=failed&status=warning' : '/vbazure/sessions'}
        note={[t('Failed') + ' ' + number(totals.failed), t('Warning') + ' ' + number(totals.warning), t('30 days')].join(' · ')} />
    </div>
    <div className={cn(ui.cards, styles.panels)}>
      <SessionActivity inventory={data} days={days} setDays={value => { setDays(value); setSelected('') }} date={date} setDate={setSelected} />
      <Predictions costs={costs} />
      <LatestSessions inventory={data} days={days} date={date} reset={() => setSelected('')} />
      <AtlasPreview inventory={data} />
      <PolicyHealth inventory={data} />
      <Coverage inventory={data} />
    </div>
    <Appliance inventory={data} />
  </>
}

export function AzureOverview() {
  const { t } = useI18n()
  const { data, asOf, sourceName, loading, error, refresh } = useAzureInventory()
  const costs = useAzureCosts()
  return <div className={ops.console}>
    <AzureHeader view="overview" asOf={asOf} sourceName={sourceName} refreshing={loading}
      onRefresh={() => { refresh(); costs.refresh() }} />
    {error ? <Notice error>{error}</Notice> : data ? <Dashboard data={data} costs={costs} />
      : <DataLoading status={t('Loading…')} />}
  </div>
}
