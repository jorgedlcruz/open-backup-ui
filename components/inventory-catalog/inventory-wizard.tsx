'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft, BriefcaseBusiness, Check, Database, Network, Server } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import builder from '@/components/job-builder/builder.module.css'
import styles from './inventory-wizard.module.css'

type WizardProps = {
  title: string
  parent?: 'inventory' | 'jobs' | 'proxies'
  description?: string
  sourceName?: string
  sourceDetail?: string
  cancelHref?: string
  cancelDisabled?: boolean
  steps: { label: string; hint?: string }[]
  step: number
  onStepChange?: (index: number) => void
  locked?: boolean
  summaryTitle: string
  summaryRows: { label: string; value: ReactNode }[]
  children: ReactNode
}

export function InventoryWizard({
  title, parent = 'inventory', description, sourceName, sourceDetail, cancelHref = '/vbr/inventory', cancelDisabled,
  steps, step, onStepChange, locked, summaryTitle, summaryRows, children,
}: WizardProps) {
  const { t, formatNumber } = useI18n()
  const content = useRef<HTMLDivElement>(null)
  const previousStep = useRef(step)
  const section = {
    inventory: { href: '/vbr/inventory', label: 'Inventory', icon: Database },
    jobs: { href: '/vbr/jobs', label: 'Jobs & policies', icon: BriefcaseBusiness },
    proxies: { href: '/vbr/infrastructure/proxies', label: 'Proxies & workers', icon: Network },
  }[parent]

  useEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    const panel = content.current
    if (!panel) return
    panel.focus({ preventScroll: true })
    const top = panel.getBoundingClientRect().top
    if (top < 64 || top > window.innerHeight) panel.scrollIntoView({ block: 'start' })
  }, [step])

  return (
    <div className={`${builder.page} ${styles.page} ${steps.length <= 3 ? styles.compact : ''}`}>
      <header className={builder.header}>
        <div>
          <Link className={`${builder.eyebrow} ${styles.inventoryLink}`} href={section.href}>
            <section.icon size={14} aria-hidden />
            {t(section.label)}
          </Link>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {cancelDisabled
          ? <button type="button" className={builder.button} disabled>{t('Cancel')}</button>
          : <Link className={builder.button} href={cancelHref}>{t('Cancel')}</Link>}
      </header>
      {sourceName && (
        <div className={`${builder.source} ${styles.source}`}>
          <Server size={14} aria-label={t('Backup server')} />
          <b>{sourceName}</b>
          {sourceDetail && <span>{sourceDetail}</span>}
        </div>
      )}
      <div className={styles.workspace}>
        {steps.length>1 && <nav aria-label={t('Progress')} className={styles.rail}>
          <ol>
            {steps.map(({ label, hint }, index) => {
              const complete = index < step
              return (
                <li key={label}>
                  <button type="button" className={`${builder.step} ${styles.step}`}
                    aria-label={label} aria-current={index === step ? 'step' : undefined}
                    disabled={!complete || !onStepChange || locked}
                    onClick={() => onStepChange?.(index)}>
                    <span aria-hidden="true">
                      {complete ? <Check size={14} /> : formatNumber(index + 1, { minimumIntegerDigits: 2 })}
                    </span>
                    <div><strong>{label}</strong>{hint && <small>{hint}</small>}</div>
                  </button>
                </li>
              )
            })}
          </ol>
        </nav>}
        <div ref={content} className={styles.content} role="region" tabIndex={-1} aria-label={steps[step]?.label || title}>
          {children}
        </div>
        <aside className={`${builder.plan} ${styles.summary}`} aria-label={t('Summary')}>
          <h2>{t('Summary')}</h2>
          <p className={builder.planName}>{summaryTitle}</p>
          {steps.length > 1 && <div aria-hidden="true" className={builder.progress}>
            <span style={{ width: (100 * (step + 1) / steps.length) + '%' }} />
          </div>}
          <dl>{summaryRows.map(({ label, value }) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}</dl>
        </aside>
      </div>
    </div>
  )
}

export function InventoryStepPanel({ title, description, icon, children }: {
  title: string; description?: string; icon?: ReactNode; children: ReactNode
}) {
  return (
    <section className={builder.panel}>
      <header className={builder.panelHead}>
        <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
        {icon && <span aria-hidden="true" className={styles.panelIcon}>{icon}</span>}
      </header>
      <div className={builder.panelBody}>{children}</div>
    </section>
  )
}

export function InventoryWizardActions({ backLabel, onBack, disabled, children }: {
  backLabel?: string; onBack?: () => void; disabled?: boolean; children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <footer className={`${builder.footer} ${styles.footer}`}>
      {onBack && <button type="button" className={builder.button} disabled={disabled} onClick={onBack}>
        <ArrowLeft size={14} aria-hidden="true" />{backLabel ?? t('Back')}
      </button>}
      <div className={styles.actions}>{children}</div>
    </footer>
  )
}
