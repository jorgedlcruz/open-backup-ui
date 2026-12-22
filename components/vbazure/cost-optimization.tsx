'use client'
// Open Backup UI v1.6.0
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { optimizationRows } from '@/lib/vbazure/cost-optimization'
import { hrefFor } from '@/lib/vbazure/links'
import type { AzureCostPolicy, CostFilters } from '@/lib/vbazure/costs'
import styles from './cost-optimization.module.css'

type Props = { estimates: AzureCostPolicy[]; filters: CostFilters }

export function CostOptimization({ estimates, filters }: Props) {
  const { t, locale, formatNumber } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const rows = useMemo(() => optimizationRows(estimates, filters), [estimates, filters])
  if (!rows.length) return null
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: filters.currency })
  // Retention values come from the collector in a fixed, language-neutral cadence order.
  const cadence:Record<string,string> = { Daily:t('Daily'), Weekly:t('Weekly'), Monthly:t('Monthly'), Yearly:t('Yearly') }
  function retention(label:string) {
    const match = /^(Daily|Weekly|Monthly|Yearly) · (\d+) (hour|day|week|month|year|snapshot)s?$/.exec(label)
    if (!match) return label
    const [,schedule,amount,unit] = match
    const duration = unit === 'snapshot' ? t('Snapshots') + ' · ' + formatNumber(Number(amount))
      : formatNumber(Number(amount), { style:'unit', unit, unitDisplay:'long' })
    return cadence[schedule] + ' · ' + duration
  }
  return <section className={styles.section} aria-label={t('Cost optimization')}>
    <header>
      <h2><SlidersHorizontal size={16}/>{t('Cost optimization')}<span>{t('Monthly')} · {filters.currency}</span></h2>
    </header>
    <ol>
      {(expanded ? rows : rows.slice(0, 3)).map(({ policy, share, total, partial, snapshot, archive, reviewArchive }) => {
        const rules = policy.retention
        return <li key={policy.id}>
          <div>
            <Link href={hrefFor('jobs', { policy: policy.id, tab: 'settings' })}>
              <bdi>{policy.name}</bdi><ArrowUpRight size={14} aria-hidden/>
            </Link>
            <p>{money.format(total)} · {t('{share} of forecast',{share:formatNumber(share, { style: 'percent', maximumFractionDigits: 1 })})}{partial && <> · {t('Partial')}</>}</p>
          </div>
          <div>
            <strong>{t('Snapshot retention')}{snapshot != null && <> · {money.format(snapshot)}</>}</strong>
            <p>{rules?.snapshots.map(retention).join(' / ') || (snapshot ? t('Check the policy retention settings.') : t('No priced snapshots'))}</p>
            {rules?.snapshotWarning && <p className={styles.flag}>{t('Veeam flagged snapshot retention costs.')}</p>}
          </div>
          <div>
            <strong className={reviewArchive ? styles.flag : undefined}>{reviewArchive ? t('Review archive tier') :
              rules?.archiveConfigured || archive ? t('Archive in use') : t('Archive tier')}</strong>
            <p>{reviewArchive && rules?.longTermBackup ? <>{retention(rules.longTermBackup)} · {t('Compare retrieval times and fees.')}</> :
              archive ? money.format(archive) : rules?.archiveConfigured ? t('Configured') :
              partial || rules?.archiveConfigured == null || archive === null && rules?.longTermBackup
                ? t('Check archive eligibility.') : t('No archive candidate')}</p>
          </div>
        </li>
      })}
    </ol>
    {rows.length > 3 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? t('Show less') : <>{t('Show all')} · {formatNumber(rows.length)}</>}<ChevronDown size={14}/>
    </button>}
  </section>
}
