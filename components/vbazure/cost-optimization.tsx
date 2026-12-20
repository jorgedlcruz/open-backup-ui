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
  const { locale, formatNumber } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const rows = useMemo(() => optimizationRows(estimates, filters), [estimates, filters])
  if (!rows.length) return null
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: filters.currency })
  return <section className={styles.section} aria-label="Cost optimization">
    <header>
      <h2><SlidersHorizontal size={16}/>Cost optimization</h2>
      <p>Ranked by monthly forecast in this selection. Open a policy to review its full settings.</p>
    </header>
    <ol>
      {(expanded ? rows : rows.slice(0, 3)).map(({ policy, share, total, partial, snapshot, archive, reviewArchive }) => {
        const rules = policy.retention
        return <li key={policy.id}>
          <div>
            <Link href={hrefFor('jobs', { policy: policy.id, tab: 'settings' })}>
              <bdi>{policy.name}</bdi><ArrowUpRight size={14} aria-hidden/>
            </Link>
            <p>{money.format(total)} · {formatNumber(share, { style: 'percent', maximumFractionDigits: 1 })} of forecast{partial && ' · Partial'}</p>
          </div>
          <div>
            <strong>Snapshot retention{snapshot != null && <> · {money.format(snapshot)}</>}</strong>
            <p>{rules?.snapshots.join(' / ') || (snapshot ? 'Check retention in policy settings.' : 'No priced snapshots reported.')}</p>
            {rules?.snapshotWarning && <p className={styles.flag}>Veeam flagged the cost impact of snapshot retention for this policy.</p>}
          </div>
          <div>
            <strong className={reviewArchive ? styles.flag : undefined}>{reviewArchive ? 'Review archive tier' :
              rules?.archiveConfigured || archive ? 'Archive in use' : 'Archive review'}</strong>
            <p>{reviewArchive ? rules?.longTermBackup + '. Compare retrieval time and fees before changing storage.' :
              archive ? money.format(archive) + ' per month' : rules?.archiveConfigured ? 'Archive schedule configured.' :
              partial || rules?.archiveConfigured == null || archive === null && rules?.longTermBackup
                ? 'Check the policy for archive eligibility.' : 'No long-term backup candidate identified.'}</p>
          </div>
        </li>
      })}
    </ol>
    {rows.length > 3 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show top three' : 'Show all ' + formatNumber(rows.length) + ' policies'}<ChevronDown size={14}/>
    </button>}
    <details>
      <summary>How reviews are selected</summary>
      <p>Compare the snapshot schedule with the recovery window and SLA you need. Veeam supplies retention warnings for the full policy.</p>
      <p>Archive reviews look for priced backups kept for at least 180 days, 26 weeks, six months or a year with archiving disabled.
        Check repository support, retrieval time and compliance requirements. Amounts show estimated costs. Savings depend on the revised policy.</p>
    </details>
  </section>
}
