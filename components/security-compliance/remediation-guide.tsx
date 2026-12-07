// Open Backup UI v1.4.0
import Link from 'next/link'
import { useId } from 'react'
import { ArrowDown, ArrowRight, ExternalLink } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { remediation } from '@/lib/security-compliance/guidance'
import type { SecurityCheck } from '@/lib/security-compliance/model'
import ops from '@/components/operations/operations.module.css'
import styles from './remediation-guide.module.css'

export function RemediationGuide({ check, compact = false }: { check: SecurityCheck; compact?: boolean }) {
  const { t } = useI18n()
  const guide = remediation(check)
  const inlineReference = compact && !guide.href ? guide.sources[0] : undefined
  const captionId = useId()
  const Heading = compact ? 'h3' : 'h2'
  return <div className={compact ? styles.compact : styles.guide}>
    {!compact && <section className={ops.panel + ' ' + styles.context}>
      <h2>{t(guide.known ? 'Why it matters' : 'Configuration guidance')}</h2>
      <p>{t(guide.why)}</p>
      {!guide.known && check.type && <dl className={styles.checkType}><dt>{t('Type')}</dt><dd><code>{check.type}</code></dd></dl>}
      {guide.diagram && <figure className={styles.flow} aria-labelledby={captionId}>
        <figcaption id={captionId}>{t('How it works')}</figcaption>
        <ol role="list" className={styles.nodes}>
          {guide.diagram.map((label, index) => <li key={index}>
            <span className={styles.node}>{t(label)}</span>
            {index < 2 && <span aria-hidden="true" className={styles.connector}>
              <ArrowRight className={styles.horizontal}/><ArrowDown className={styles.vertical}/>
            </span>}
          </li>)}
        </ol>
      </figure>}
    </section>}
    <div className={compact ? styles.instructions : ops.panel + ' ' + styles.instructions}>
      <section className={styles.steps}>
        <Heading>{t('Configuration steps')}</Heading>
        <ol>{guide.steps.map((step, index) => <li key={index}>{t(step)}</li>)}</ol>
        {guide.href && <Link className={styles.link} href={guide.href}>{t(guide.link || 'Inspect configuration')} <ArrowRight size={15} aria-hidden/></Link>}
        {inlineReference && <a className={styles.link} href={inlineReference.url} target="_blank" rel="noopener noreferrer">{t(inlineReference.title)} <ExternalLink size={14} aria-hidden/></a>}
      </section>
      <section className={styles.verify}>
        <Heading>{t('Verify the change')}</Heading>
        <p>{t(guide.verify)}</p>
      </section>
    </div>
    {!compact && guide.sources.length > 0 && <section className={ops.panel + ' ' + styles.sources}>
      <h2>{t('Documentation')}</h2>
      <ul>{guide.sources.map(source => <li key={source.url}><a className={styles.link} href={source.url} target="_blank" rel="noopener noreferrer">{t(source.title)}<ExternalLink size={14} aria-hidden/></a></li>)}</ul>
    </section>}
  </div>
}
